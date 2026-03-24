import { mkdir, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { runCommand } from "../helpers/commandRunner.js";
import { gitHttpConfigArgs } from "../helpers/gitHubGitAuth.js";
import { runGhCommand } from "../helpers/ghCli.js";

const slugify = (value = "") =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

const isGitHubUrl = (url = "") => /github\.com[:/]/i.test(url);

const parseGitHubRepo = (repoUrl) => {
  const cleaned = String(repoUrl).replace(/\.git$/, "");
  const match = cleaned.match(/github\.com[:/]([^/]+)\/([^/]+)$/i);
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
};

const fileExists = async (targetPath) => {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const getRepoUrlFromTicket = (processedTicket) => {
  const smartLinks = processedTicket?.links?.smartLinks || [];
  const descriptionLinks = processedTicket?.links?.descriptionLinks || [];
  const allLinks = [
    ...smartLinks.map((item) => item?.url).filter(Boolean),
    ...descriptionLinks,
  ];

  return allLinks.find((url) => isGitHubUrl(url)) || "";
};

const git = async (repoPath, args, token, authMode = "networkRead") =>
  runCommand({
    command: "git",
    args: [...gitHttpConfigArgs(token, authMode), ...args],
    cwd: repoPath,
  });

const ensureRepository = async ({ repoUrl, owner, repo, token }) => {
  const repoPath = path.join(process.cwd(), "repos", owner, repo);
  const parentPath = path.dirname(repoPath);
  await mkdir(parentPath, { recursive: true });

  const gitPath = path.join(repoPath, ".git");
  const hasGitRepo = await fileExists(gitPath);

  if (!hasGitRepo) {
    await runCommand({
      command: "git",
      args: [...gitHttpConfigArgs(token, "networkRead"), "clone", repoUrl, repoPath],
      cwd: process.cwd(),
    });
    return { repoPath, action: "cloned" };
  }

  await git(repoPath, ["fetch", "--all", "--prune"], token, "networkRead");
  return { repoPath, action: "fetched" };
};

const resolveDefaultBranch = async (repoPath, token) => {
  const head = await git(
    repoPath,
    ["symbolic-ref", "refs/remotes/origin/HEAD", "--short"],
    token,
    "local",
  );
  const branch = head.stdout.replace("origin/", "").trim();
  return branch || "main";
};

const ensureTicketBranch = async ({ repoPath, ticketKey, summary, baseBranch, token }) => {
  const branchName = `feature/${ticketKey}-${slugify(summary) || "task"}`;

  await git(repoPath, ["checkout", baseBranch], token, "local");
  await git(repoPath, ["pull", "--rebase", "origin", baseBranch], token, "networkRead");

  let localExists = true;
  try {
    await git(repoPath, ["rev-parse", "--verify", branchName], token, "local");
  } catch {
    localExists = false;
  }

  if (localExists) {
    await git(repoPath, ["checkout", branchName], token, "local");
    return { branchName, action: "reused_local" };
  }

  let remoteExists = true;
  try {
    const remoteCheck = await git(
      repoPath,
      ["ls-remote", "--heads", "origin", branchName],
      token,
      "networkRead",
    );
    if (!remoteCheck.stdout) remoteExists = false;
  } catch {
    remoteExists = false;
  }

  if (remoteExists) {
    await git(
      repoPath,
      ["checkout", "-b", branchName, "--track", `origin/${branchName}`],
      token,
      "local",
    );
    return { branchName, action: "tracking_remote" };
  }

  await git(repoPath, ["checkout", "-b", branchName], token, "local");
  return { branchName, action: "created" };
};

const hasWorkingTreeChanges = async (repoPath, token) => {
  const status = await git(repoPath, ["status", "--porcelain"], token, "local");
  return Boolean(status.stdout);
};

const commitChanges = async ({ repoPath, commitMessage, token }) => {
  const changed = await hasWorkingTreeChanges(repoPath, token);
  if (!changed) {
    return { committed: false, reason: "no_changes" };
  }

  await git(repoPath, ["add", "."], token, "local");
  await git(repoPath, ["commit", "-m", commitMessage], token, "local");
  const commitSha = await git(repoPath, ["rev-parse", "HEAD"], token, "local");
  return { committed: true, commitSha: commitSha.stdout };
};

const pushBranch = async ({ repoPath, branchName, token }) => {
  await git(repoPath, ["push", "-u", "origin", branchName], token, "networkWrite");
  return { pushed: true };
};

const createOrGetPullRequest = async ({ repoPath, baseBranch, branchName, title, body, token }) => {
  try {
    console.log("[GitHub] gh pr list", { branchName, baseBranch });
    const existing = await runGhCommand({
      args: [
        "pr",
        "list",
        "--head",
        branchName,
        "--base",
        baseBranch,
        "--state",
        "open",
        "--json",
        "url",
      ],
      cwd: repoPath,
      token,
    });

    const parsed = JSON.parse(existing.stdout || "[]");
    if (parsed.length > 0) {
      return { created: false, url: parsed[0].url, reason: "already_exists" };
    }

    console.log("[GitHub] gh pr create", { branchName, baseBranch });
    const created = await runGhCommand({
      args: [
        "pr",
        "create",
        "--title",
        title,
        "--body",
        body,
        "--base",
        baseBranch,
        "--head",
        branchName,
      ],
      cwd: repoPath,
      token,
    });

    return { created: true, url: created.stdout.trim() };
  } catch (error) {
    console.log("[GitHub] gh pr step failed", {
      message: error.message,
      timedOut: error.timedOut,
    });
    return {
      created: false,
      skipped: true,
      reason: error.timedOut ? "gh_timed_out" : "gh_unavailable_or_not_authenticated",
      details: error.stderr || error.message,
    };
  }
};

const writeGitHubArtifact = async (ticketKey, data) => {
  const dir = path.join(process.cwd(), "artifacts", ticketKey, "github");
  await mkdir(dir, { recursive: true });
  const outputPath = path.join(dir, `${Date.now()}-github-result.json`);
  await writeFile(outputPath, JSON.stringify(data, null, 2), "utf8");
  return outputPath;
};

const writeGitHubLLMContextArtifact = async (ticketKey, data) => {
  const dir = path.join(process.cwd(), "artifacts", ticketKey, "github");
  await mkdir(dir, { recursive: true });
  const outputPath = path.join(dir, `${Date.now()}-github-llm-context.json`);
  await writeFile(outputPath, JSON.stringify(data, null, 2), "utf8");
  return outputPath;
};

export const runGitHubWorker = async ({ processedTicket }) => {
  const ticketKey = processedTicket?.ticket?.key || "unknown";
  const summary = processedTicket?.summary || "work item";
  const repoUrl = getRepoUrlFromTicket(processedTicket);
  const token = process.env.GITHUB_TOKEN || "";

  if (!repoUrl) {
    return {
      ok: false,
      error: "missing_repo_url",
      message: "GitHub repo URL not found in ticket links",
    };
  }

  if (!isGitHubUrl(repoUrl)) {
    return {
      ok: false,
      error: "invalid_repo_url",
      message: "Only GitHub repository URLs are supported",
      repoUrl,
    };
  }

  const parsed = parseGitHubRepo(repoUrl);
  if (!parsed) {
    return {
      ok: false,
      error: "invalid_repo_url_format",
      message: "Could not parse owner/repo from URL",
      repoUrl,
    };
  }

  const gitFetchTokenOff = ["0", "false", "no", "off"].includes(
    String(process.env.GITHUB_USE_TOKEN_FOR_GIT_FETCH ?? "").toLowerCase(),
  );
  console.log("[GitHub] Preparing repository", {
    ticketKey,
    repoUrl,
    authMode: token ? "token" : "unauthenticated",
    useBearerForGitFetch: Boolean(token) && !gitFetchTokenOff,
  });
  if (!token) {
    console.log("[GitHub] No GITHUB_TOKEN found, trying unauthenticated access (public repo mode)", {
      ticketKey,
    });
  }

  let repoState;
  try {
    repoState = await ensureRepository({ repoUrl, ...parsed, token });
  } catch (error) {
    console.log("[GitHub] Repository access failed", {
      ticketKey,
      authMode: token ? "token" : "unauthenticated",
      reason: error.stderr || error.message,
    });
    return {
      ok: false,
      error: token ? "repository_access_failed" : "repository_access_failed_or_auth_required",
      message: token
        ? "Could not access repository with provided GITHUB_TOKEN"
        : "Could not access repository without token. If repo is private, set GITHUB_TOKEN.",
      details: error.stderr || error.message,
    };
  }

  const defaultBranch = await resolveDefaultBranch(repoState.repoPath, token);
  const branchState = await ensureTicketBranch({
    repoPath: repoState.repoPath,
    ticketKey,
    summary,
    baseBranch: defaultBranch,
    token,
  });

  const commitMessage = `${ticketKey}: ${summary}`;
  const commitState = await commitChanges({
    repoPath: repoState.repoPath,
    commitMessage,
    token,
  });

  let pushState = { pushed: false, reason: "no_commit" };
  let prState = { created: false, reason: "no_commit" };

  if (commitState.committed) {
    pushState = await pushBranch({
      repoPath: repoState.repoPath,
      branchName: branchState.branchName,
      token,
    });
    prState = await createOrGetPullRequest({
      repoPath: repoState.repoPath,
      baseBranch: defaultBranch,
      branchName: branchState.branchName,
      title: `${ticketKey}: ${summary}`,
      body: `Automated changes for ${ticketKey}\n\nGenerated by SDLC automation pipeline.`,
      token,
    });
  } else {
    console.log("[GitHub] No changes detected, skipping push and PR", {
      ticketKey,
      branchName: branchState.branchName,
    });
  }

  const llmContext = {
    source: "github_worker",
    generatedAt: new Date().toISOString(),
    ticket: {
      key: ticketKey,
      summary,
    },
    repository: {
      url: repoUrl,
      owner: parsed.owner,
      name: parsed.repo,
      localPath: repoState.repoPath,
      defaultBranch,
    },
    branch: {
      name: branchState.branchName,
      action: branchState.action,
    },
    changes: {
      committed: commitState.committed,
      commitSha: commitState.commitSha || "",
      pushStatus: pushState.pushed ? "pushed" : pushState.reason || "not_pushed",
    },
    pullRequest: {
      created: Boolean(prState.created),
      url: prState.url || "",
      status: prState.created ? "created" : prState.reason || "not_created",
    },
    readyForNextStep: {
      hasRepoContext: true,
      hasBranchContext: true,
      hasCommitContext: Boolean(commitState.committed),
      hasPrContext: Boolean(prState.url),
    },
  };

  const result = {
    ticketKey,
    repoUrl,
    repoPath: repoState.repoPath,
    defaultBranch,
    branch: branchState,
    commit: commitState,
    push: pushState,
    pullRequest: prState,
    llmContext,
  };

  const artifactPath = await writeGitHubArtifact(ticketKey, result);
  const llmContextPath = await writeGitHubLLMContextArtifact(ticketKey, llmContext);
  console.log("[GitHub] Worker completed", { ticketKey, artifactPath, llmContextPath });

  return {
    ok: true,
    result,
    artifactPath,
    llmContextPath,
  };
};
