import { mkdir, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { access } from "node:fs/promises";

const fileExists = async (p) => {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
};

const safeCopyInto = async (srcAbsolute, destAbsolute) => {
  if (!(await fileExists(srcAbsolute))) return { ok: false, reason: "missing_source" };
  await mkdir(path.dirname(destAbsolute), { recursive: true });
  await copyFile(srcAbsolute, destAbsolute);
  return { ok: true };
};

/**
 * Writes `knowledge-base/<TICKET>/` inside the cloned repo: manifest + copies of key artifacts.
 */
export const runKnowledgeBaseSyncWorker = async ({
  ticketKey,
  repoPath,
  sources = {},
  implementationSummary = {},
}) => {
  if (!repoPath) {
    return {
      ok: false,
      error: "missing_repo_path",
      message: "Repository local path is required",
    };
  }

  const kbRoot = path.join(repoPath, "knowledge-base", ticketKey);
  await mkdir(kbRoot, { recursive: true });

  const copies = [];
  const projectRoot = process.cwd();

  const plan = [
    {
      key: "processed-ticket.json",
      src: sources.processedTicketPath && path.isAbsolute(sources.processedTicketPath)
        ? sources.processedTicketPath
        : sources.processedTicketPath
          ? path.join(projectRoot, sources.processedTicketPath)
          : null,
    },
    {
      key: "test-plan.json",
      src: sources.testPlanPath
        ? path.isAbsolute(sources.testPlanPath)
          ? sources.testPlanPath
          : path.join(projectRoot, sources.testPlanPath)
        : null,
    },
    {
      key: "test-cases.json",
      src: sources.testCasesPath
        ? path.isAbsolute(sources.testCasesPath)
          ? sources.testCasesPath
          : path.join(projectRoot, sources.testCasesPath)
        : null,
    },
    {
      key: "initial-code-runner-report.json",
      src: sources.initialCodeRunnerReportPath
        ? path.isAbsolute(sources.initialCodeRunnerReportPath)
          ? sources.initialCodeRunnerReportPath
          : path.join(projectRoot, sources.initialCodeRunnerReportPath)
        : null,
    },
  ];

  for (const item of plan) {
    if (!item.src) continue;
    const dest = path.join(kbRoot, item.key);
    const res = await safeCopyInto(item.src, dest);
    copies.push({ name: item.key, source: item.src, dest: path.relative(repoPath, dest), ...res });
  }

  const implPath = path.join(kbRoot, "implementation-loop.json");
  await writeFile(implPath, JSON.stringify(implementationSummary, null, 2), "utf8");
  copies.push({
    name: "implementation-loop.json",
    source: "(generated)",
    dest: path.relative(repoPath, implPath),
    ok: true,
  });

  const testsPassedFinal = Boolean(implementationSummary.finalTestsPassed);
  const manifest = {
    ticketKey,
    generatedAt: new Date().toISOString(),
    testsPassedFinal,
    stillRed: !testsPassedFinal,
    implementationIterations: implementationSummary.iterationsRun ?? 0,
    stoppedEarly: Boolean(implementationSummary.stoppedEarly),
    copies: copies.map((c) => ({ name: c.name, dest: c.dest, ok: c.ok !== false })),
  };

  const manifestPath = path.join(kbRoot, "manifest.json");
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

  const automationArtifactDir = path.join(projectRoot, "artifacts", ticketKey, "knowledge-base");
  await mkdir(automationArtifactDir, { recursive: true });
  const snapshotPath = path.join(automationArtifactDir, `${Date.now()}-kb-sync.json`);
  await writeFile(
    snapshotPath,
    JSON.stringify({ manifest, repoRelativeRoot: path.relative(repoPath, kbRoot) }, null, 2),
    "utf8",
  );

  return {
    ok: true,
    kbRootRelative: path.relative(repoPath, kbRoot),
    manifestPath: path.relative(repoPath, manifestPath),
    manifest,
    automationSnapshotPath: snapshotPath,
  };
};

export const buildKnowledgeBaseSourcesFromPipeline = ({
  processedTicketPath,
  testPlanPath,
  testCasesPath,
  codeRunnerReportPath,
}) => ({
  processedTicketPath,
  testPlanPath,
  testCasesPath,
  initialCodeRunnerReportPath: codeRunnerReportPath,
});
