import { runCommand } from "./commandRunner.js";
import { gitHttpConfigArgs } from "./gitHubGitAuth.js";
import { runGhCommand } from "./ghCli.js";

const GIT_PUSH_TIMEOUT_MS = Number(process.env.GIT_PUSH_TIMEOUT_MS || 300_000);

const gitLocal = async (repoPath, args, token) =>
  runCommand({
    command: "git",
    args: [...gitHttpConfigArgs(token, "local"), ...args],
    cwd: repoPath,
    env: { GIT_TERMINAL_PROMPT: "0" },
  });

const hasWorkingTreeChanges = async (repoPath, token) => {
  const status = await gitLocal(repoPath, ["status", "--porcelain"], token);
  return Boolean(status.stdout);
};

/**
 * Commit all working-tree changes, push branch, open PR if none exists.
 */
export const finalizeGitChanges = async ({
  repoPath,
  token = process.env.GITHUB_TOKEN || "",
  branchName,
  baseBranch,
  commitMessage,
  prTitle,
  prBody,
}) => {
  if (!repoPath || !branchName) {
    return {
      ok: false,
      error: "missing_git_params",
      message: "repoPath and branchName are required",
    };
  }

  let changed;
  try {
    changed = await hasWorkingTreeChanges(repoPath, token);
  } catch (error) {
    return {
      ok: false,
      error: "git_status_failed",
      message: error.stderr || error.message || "git status failed",
      committed: false,
    };
  }

  if (!changed) {
    return {
      ok: true,
      committed: false,
      reason: "no_changes",
      push: { pushed: false },
      pullRequest: { url: "", status: "skipped_no_changes" },
    };
  }

  let shaRes;
  try {
    await gitLocal(repoPath, ["add", "."], token);
    await gitLocal(repoPath, ["commit", "-m", commitMessage], token);
    shaRes = await gitLocal(repoPath, ["rev-parse", "HEAD"], token);

    console.log("[GitFinalize] git push", { branchName, timeoutMs: GIT_PUSH_TIMEOUT_MS });
    await runCommand({
      command: "git",
      args: [...gitHttpConfigArgs(token, "networkWrite"), "push", "-u", "origin", branchName],
      cwd: repoPath,
      env: { GIT_TERMINAL_PROMPT: "0" },
      timeout: GIT_PUSH_TIMEOUT_MS,
    });
  } catch (error) {
    const timedOut = Boolean(error.timedOut);
    return {
      ok: false,
      error: timedOut ? "git_push_timed_out" : "git_commit_or_push_failed",
      message:
        error.stderr ||
        error.message ||
        (timedOut ? `git push exceeded ${GIT_PUSH_TIMEOUT_MS}ms` : "git commit_or_push_failed"),
      committed: false,
      details: error.stdout,
      timedOut,
    };
  }

  console.log("[GitFinalize] gh pr list / create", { branchName, baseBranch });

  let prState = { created: false, url: "", status: "not_created" };
  try {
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
      prState = { created: false, url: parsed[0].url, status: "already_exists" };
    } else {
      const created = await runGhCommand({
        args: [
          "pr",
          "create",
          "--title",
          prTitle,
          "--body",
          prBody,
          "--base",
          baseBranch,
          "--head",
          branchName,
        ],
        cwd: repoPath,
        token,
      });
      prState = { created: true, url: created.stdout.trim(), status: "created" };
    }
  } catch (error) {
    console.log("[GitFinalize] gh failed (non-fatal for commit)", {
      message: error.message,
      stderr: error.stderr,
      timedOut: error.timedOut,
    });
    prState = {
      created: false,
      url: "",
      status: error.timedOut ? "gh_timed_out" : "gh_unavailable",
      details: error.stderr || error.message,
    };
  }

  return {
    ok: true,
    committed: true,
    commitSha: shaRes.stdout.trim(),
    push: { pushed: true },
    pullRequest: prState,
  };
};
