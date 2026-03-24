import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadPrompt } from "../helpers/promptLoader.js";
import { generateWithLLM } from "../helpers/llm.js";
import { parseJsonFromLLM } from "../helpers/llmJsonParse.js";
import { discoverJavaScriptRepo } from "../helpers/repoDiscovery.js";
import { isAllowedProductionPath } from "../helpers/productionPathAllowlist.js";

const FORBIDDEN_IN_CONTENT = [
  /TODO\b/i,
  /FIXME\b/i,
  /\bTBD\b/i,
  /rest is up to you/i,
  /fill in\b/i,
  /your code here/i,
  /\.todo\s*\(/i,
];

const validateProductionBundle = (data) => {
  if (!data || typeof data !== "object") return "bundle must be an object";
  if (data.stack !== "javascript") return 'stack must be "javascript"';
  if (!Array.isArray(data.files)) return "files must be an array";

  for (const file of data.files) {
    if (!file || typeof file !== "object") return "each file must be an object";
    if (typeof file.path !== "string" || !file.path.trim()) return "each file needs path";
    if (typeof file.content !== "string") return "each file needs content string";

    const p = file.path.trim().replace(/\\/g, "/");
    if (!isAllowedProductionPath(p)) {
      return `file path not allowed for production: ${p}`;
    }

    for (const pattern of FORBIDDEN_IN_CONTENT) {
      if (pattern.test(file.content)) {
        return `forbidden placeholder or pattern in ${p}`;
      }
    }
  }

  return null;
};

const isInsideRepoRoot = (repoRoot, absoluteTarget) => {
  const root = path.resolve(repoRoot);
  const target = path.resolve(absoluteTarget);
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

const writeBundleFilesToRepo = async (repoRoot, files) => {
  const written = [];

  for (const file of files) {
    const rel = file.path.trim().replace(/\\/g, "/");
    if (!isAllowedProductionPath(rel)) {
      throw new Error(`Refusing disallowed path: ${rel}`);
    }

    const absolutePath = path.resolve(repoRoot, rel);

    if (!isInsideRepoRoot(repoRoot, absolutePath)) {
      throw new Error(`Refusing to write outside repo: ${rel}`);
    }

    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, file.content, "utf8");
    written.push({ relativePath: rel, absolutePath });
    console.log("[CodeGenerator] Wrote file", { relativePath: rel });
  }

  return written;
};

const writeCodeGenArtifact = async (ticketKey, data) => {
  const dir = path.join(process.cwd(), "artifacts", ticketKey, "code-generator");
  await mkdir(dir, { recursive: true });
  const outputPath = path.join(dir, `${Date.now()}-code-gen.json`);
  await writeFile(outputPath, JSON.stringify(data, null, 2), "utf8");
  return outputPath;
};

export const runCodeGeneratorWorker = async ({
  processedTicket,
  repoPath,
  codeRunnerContext = {},
  iteration = 1,
}) => {
  const ticketKey = processedTicket?.ticket?.key || "unknown";

  if (!repoPath) {
    return {
      ok: false,
      error: "missing_repo_path",
      message: "Repository local path is required for code generation",
    };
  }

  const repoHints = await discoverJavaScriptRepo(repoPath);
  const systemPrompt = await loadPrompt("code-gen.javascript.prompt.md", {});

  const userPayload = {
    ticket: {
      summary: processedTicket?.summary || "",
      description: processedTicket?.description || "",
    },
    repoHints,
    codeRunnerContext: {
      testsPassed: Boolean(codeRunnerContext.testsPassed),
      failureSummary: codeRunnerContext.failureSummary || "",
      failedTestFiles: codeRunnerContext.failedTestFiles || [],
      artifactPaths: codeRunnerContext.artifactPaths || {},
    },
    iteration,
  };

  const userPrompt = JSON.stringify(userPayload, null, 2);

  let raw;
  try {
    raw = await generateWithLLM({ systemPrompt, userPrompt });
  } catch (error) {
    console.log("[CodeGenerator] LLM call failed", { ticketKey, iteration, message: error.message });
    return {
      ok: false,
      error: "llm_failed",
      message: error.message || "LLM request failed",
      iteration,
    };
  }

  let bundle;
  try {
    bundle = parseJsonFromLLM(raw);
  } catch (error) {
    console.log("[CodeGenerator] Invalid JSON from LLM", { ticketKey, iteration });
    return {
      ok: false,
      error: "invalid_llm_output",
      message: error.message || "LLM output is not valid JSON",
      iteration,
      rawTail: typeof raw === "string" ? raw.slice(-2000) : "",
    };
  }

  const validationError = validateProductionBundle(bundle);
  if (validationError) {
    return {
      ok: false,
      error: "invalid_bundle",
      message: validationError,
      iteration,
      bundle,
    };
  }

  let writtenFiles = [];
  try {
    writtenFiles = await writeBundleFilesToRepo(repoPath, bundle.files);
  } catch (error) {
    return {
      ok: false,
      error: "write_failed",
      message: error.message || "Failed to write generated files",
      iteration,
      bundle,
    };
  }

  const artifactPath = await writeCodeGenArtifact(ticketKey, {
    meta: { ticketKey, iteration, generatedAt: new Date().toISOString() },
    bundle,
    writtenFiles,
  });

  return {
    ok: true,
    iteration,
    bundle,
    writtenFiles,
    artifactPath,
  };
};
