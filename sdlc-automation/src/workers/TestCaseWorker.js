import { mkdir, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { loadPrompt } from "../helpers/promptLoader.js";
import { generateWithLLM } from "../helpers/llm.js";
import { parseJsonFromLLM } from "../helpers/llmJsonParse.js";
import { selectTestCasePrompt } from "../helpers/selectTestCasePrompt.js";

const FORBIDDEN_IN_CONTENT = [
  /TODO\b/i,
  /FIXME\b/i,
  /\bTBD\b/i,
  /rest is up to you/i,
  /fill in\b/i,
  /your code here/i,
  /\.todo\s*\(/i,
];

const validateTestCaseBundle = (data) => {
  if (!data || typeof data !== "object") return "bundle must be an object";
  if (data.stack !== "javascript_jest") return 'stack must be "javascript_jest"';
  if (!Array.isArray(data.files)) return "files must be an array";

  for (const file of data.files) {
    if (!file || typeof file !== "object") return "each file must be an object";
    if (typeof file.path !== "string" || !file.path.trim()) return "each file needs path";
    if (typeof file.content !== "string") return "each file needs content string";

    const p = file.path.trim();
    if (!/^tests\/|^__tests__\//.test(p)) {
      return `file path must start with tests/ or __tests__/: ${p}`;
    }
    if (!/\.(test|spec)\.js$/.test(p)) {
      return `file must end with .test.js or .spec.js: ${p}`;
    }

    for (const pattern of FORBIDDEN_IN_CONTENT) {
      if (pattern.test(file.content)) {
        return `forbidden placeholder or pattern in ${p}`;
      }
    }
  }

  return null;
};

const buildUserPrompt = ({
  testPlanInner,
  processedTicket,
  stackSelection,
}) => {
  return JSON.stringify(
    {
      testPlan: testPlanInner,
      ticketSummary: processedTicket?.summary || "",
      ticketDescription: processedTicket?.description || "",
      stackMetadata: {
        moduleType: stackSelection.hints.type,
        jestDetected: stackSelection.hints.hasJest,
        testScript: stackSelection.hints.testScript,
      },
      stackSelection: {
        stackId: stackSelection.stackId,
        reason: stackSelection.reason,
      },
      explicitEndpoints: [],
    },
    null,
    2,
  );
};

const writeTestCaseArtifact = async (ticketKey, data) => {
  const dir = path.join(process.cwd(), "artifacts", ticketKey, "test-cases");
  await mkdir(dir, { recursive: true });
  const outputPath = path.join(dir, `${Date.now()}-test-cases.json`);
  await writeFile(outputPath, JSON.stringify(data, null, 2), "utf8");
  return outputPath;
};

const isInsideRepoRoot = (repoRoot, absoluteTarget) => {
  const root = path.resolve(repoRoot);
  const target = path.resolve(absoluteTarget);
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/**
 * Writes generated test files into the cloned repo (like IDE apply patch, but on disk).
 * Creates parent dirs (e.g. tests/) if missing.
 */
const writeBundleFilesToRepo = async (repoRoot, files) => {
  const written = [];

  for (const file of files) {
    const rel = file.path.trim().replace(/\\/g, "/");
    const absolutePath = path.resolve(repoRoot, rel);

    if (!isInsideRepoRoot(repoRoot, absolutePath)) {
      throw new Error(`Refusing to write outside repo: ${rel}`);
    }

    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, file.content, "utf8");
    written.push({ relativePath: rel, absolutePath });
    console.log("[TestCase] Wrote file", { relativePath: rel });
  }

  return written;
};

export const runTestCaseWorker = async ({
  processedTicket,
  testPlanArtifact,
  githubContext,
}) => {
  const ticketKey = processedTicket?.ticket?.key || "unknown";
  const repoPath =
    githubContext?.repository?.localPath ||
    githubContext?.localPath ||
    "";

  console.log("[TestCase] Selecting stack prompt", { ticketKey, repoPath: repoPath || "(none)" });

  const stackSelection = await selectTestCasePrompt(repoPath || process.cwd());
  const systemPrompt = await loadPrompt(stackSelection.promptFile);

  const testPlanInner = testPlanArtifact?.plan || testPlanArtifact;
  if (!testPlanInner || typeof testPlanInner !== "object") {
    return {
      ok: false,
      error: "missing_test_plan",
      message: "testPlanArtifact.plan is required for test case generation",
    };
  }

  const userPrompt = buildUserPrompt({
    testPlanInner,
    processedTicket,
    stackSelection,
  });

  console.log("[TestCase] Generating tests", {
    ticketKey,
    stackId: stackSelection.stackId,
    promptFile: stackSelection.promptFile,
  });

  let llmRawOutput = "";
  try {
    llmRawOutput = await generateWithLLM({ systemPrompt, userPrompt });
  } catch (error) {
    return {
      ok: false,
      error: "llm_generation_failed",
      message: error.message,
    };
  }

  let bundle;
  try {
    bundle = parseJsonFromLLM(llmRawOutput);
  } catch (error) {
    try {
      console.log("[TestCase] Invalid JSON, repair pass", { ticketKey });
      const repairedRaw = await generateWithLLM({
        systemPrompt:
          "You are a strict JSON repair tool. Output valid JSON only matching schema: { stack, files: [{path, content}] }. No markdown.",
        userPrompt: `Fix into valid JSON only:\n\n${llmRawOutput}`,
      });
      bundle = parseJsonFromLLM(repairedRaw);
    } catch (repairError) {
      return {
        ok: false,
        error: "invalid_llm_output",
        message: `${error.message}. Repair failed: ${repairError.message}`,
      };
    }
  }

  const validationError = validateTestCaseBundle(bundle);
  if (validationError) {
    return {
      ok: false,
      error: "invalid_test_case_bundle",
      message: validationError,
    };
  }

  let writtenFiles = [];

  if (bundle.files.length > 0) {
    if (!repoPath) {
      return {
        ok: false,
        error: "missing_repo_path",
        message:
          "GitHub repo localPath is required to write test files on disk. Run GitHub worker first.",
      };
    }

    try {
      const st = await stat(repoPath);
      if (!st.isDirectory()) {
        return {
          ok: false,
          error: "invalid_repo_path",
          message: `repoPath is not a directory: ${repoPath}`,
        };
      }
    } catch {
      return {
        ok: false,
        error: "repo_path_not_found",
        message: `Repository path does not exist: ${repoPath}`,
      };
    }

    try {
      writtenFiles = await writeBundleFilesToRepo(repoPath, bundle.files);
    } catch (error) {
      return {
        ok: false,
        error: "repo_write_failed",
        message: error.message,
      };
    }
  }

  const artifact = {
    meta: {
      generatedAt: new Date().toISOString(),
      provider: process.env.LLM_PROVIDER || "ollama",
      model: process.env.LLM_MODEL || "",
      formatVersion: "1.0",
      stackId: stackSelection.stackId,
      promptFile: stackSelection.promptFile,
      stackReason: stackSelection.reason,
      repoPath: repoPath || null,
    },
    ticket: {
      key: ticketKey,
      summary: processedTicket?.summary || "",
    },
    files: bundle.files,
    writtenFiles,
  };

  const testCasesPath = await writeTestCaseArtifact(ticketKey, artifact);
  console.log("[TestCase] Worker completed", {
    ticketKey,
    testCasesPath,
    filesWritten: writtenFiles.length,
  });

  return {
    ok: true,
    testCasesPath,
    testCases: artifact,
    writtenFiles,
    stackSelection,
  };
};
