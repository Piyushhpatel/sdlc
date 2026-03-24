import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadPrompt } from "../helpers/promptLoader.js";
import { generateWithLLM } from "../helpers/llm.js";
import { parseJsonFromLLM } from "../helpers/llmJsonParse.js";

const normalizeCoverageMatrix = (raw) => {
  if (raw == null) return [];
  if (Array.isArray(raw)) {
    return raw.filter((item) => item && typeof item === "object" && !Array.isArray(item));
  }
  if (typeof raw !== "object") return [];

  for (const key of ["rows", "entries", "items", "matrix"]) {
    if (Array.isArray(raw[key])) {
      return raw[key].filter((item) => item && typeof item === "object" && !Array.isArray(item));
    }
  }

  const entries = Object.entries(raw);
  if (entries.length === 0) return [];

  const valuesAllArrays = entries.every(([, v]) => Array.isArray(v));
  if (valuesAllArrays) {
    return entries.flatMap(([acId, rows]) =>
      rows
        .filter((row) => row && typeof row === "object" && !Array.isArray(row))
        .map((row) => ({
          ...row,
          acceptanceCriterionId: row.acceptanceCriterionId || acId,
        })),
    );
  }

  const valuesAllObjects = entries.every(
    ([, v]) => v && typeof v === "object" && !Array.isArray(v),
  );
  if (valuesAllObjects) {
    return entries.map(([acId, row]) => ({
      ...row,
      acceptanceCriterionId: row.acceptanceCriterionId || acId,
    }));
  }

  if (
    "acceptanceCriterionId" in raw ||
    ("coverageType" in raw && ("testId" in raw || "testFocus" in raw))
  ) {
    return [raw];
  }

  return [];
};

const validateTestPlan = (data) => {
  if (!data || typeof data !== "object") return "test plan must be an object";
  if (!data.featureIntent) return "featureIntent is required";
  if (!Array.isArray(data.coverageMatrix)) return "coverageMatrix must be an array";
  if (!data.testStrategy || typeof data.testStrategy !== "object") return "testStrategy is required";
  return null;
};

const buildUserPrompt = ({ processedTicket, githubContext }) => {
  return JSON.stringify(
    {
      ticket: {
        key: processedTicket?.ticket?.key || "",
        summary: processedTicket?.summary || "",
        description: processedTicket?.description || "",
        acceptanceCriteria: processedTicket?.acceptanceCriteria || [],
        nonGoals: processedTicket?.nonGoals || [],
        definitionOfDone: processedTicket?.definitionOfDone || [],
      },
      repository: {
        url: githubContext?.repository?.url || "",
        owner: githubContext?.repository?.owner || "",
        name: githubContext?.repository?.name || "",
        defaultBranch: githubContext?.repository?.defaultBranch || "",
        branchName: githubContext?.branch?.name || "",
      },
      labels: processedTicket?.labels || [],
      priority: processedTicket?.priority || "",
    },
    null,
    2,
  );
};

const writeTestPlanArtifact = async (ticketKey, data) => {
  const dir = path.join(process.cwd(), "artifacts", ticketKey);
  await mkdir(dir, { recursive: true });
  const outputPath = path.join(dir, `${Date.now()}-test-plan.json`);
  await writeFile(outputPath, JSON.stringify(data, null, 2), "utf8");
  return outputPath;
};

export const runTestPlanWorker = async ({ processedTicket, githubContext }) => {
  const ticketKey = processedTicket?.ticket?.key || "unknown";
  console.log("[TestPlan] Starting worker", { ticketKey });

  const systemPrompt = await loadPrompt("test-plan.prompt.md");
  const userPrompt = buildUserPrompt({ processedTicket, githubContext });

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

  let testPlan;
  try {
    testPlan = parseJsonFromLLM(llmRawOutput);
  } catch (error) {
    // One repair attempt: ask model to convert its own output into strict JSON only.
    try {
      console.log("[TestPlan] Invalid JSON from model, trying repair pass", { ticketKey });
      const repairedRaw = await generateWithLLM({
        systemPrompt:
          "You are a strict JSON repair tool. Convert input to valid JSON only. No markdown, no explanations.",
        userPrompt: `Convert this to valid JSON only:\n\n${llmRawOutput}`,
      });
      testPlan = parseJsonFromLLM(repairedRaw);
    } catch (repairError) {
      return {
        ok: false,
        error: "invalid_llm_output",
        message: `${error.message}. Repair attempt failed: ${repairError.message}`,
      };
    }
  }

  testPlan.coverageMatrix = normalizeCoverageMatrix(testPlan.coverageMatrix);

  const validationError = validateTestPlan(testPlan);
  if (validationError) {
    return {
      ok: false,
      error: "invalid_test_plan_schema",
      message: validationError,
    };
  }

  const artifact = {
    meta: {
      generatedAt: new Date().toISOString(),
      provider: process.env.LLM_PROVIDER || "ollama",
      model: process.env.LLM_MODEL || "qwen3.5:9b",
      formatVersion: "1.0",
    },
    ticket: {
      key: processedTicket?.ticket?.key || "",
      summary: processedTicket?.summary || "",
    },
    repository: githubContext?.repository || {},
    plan: testPlan,
  };

  const testPlanPath = await writeTestPlanArtifact(ticketKey, artifact);
  console.log("[TestPlan] Worker completed", { ticketKey, testPlanPath });

  return {
    ok: true,
    testPlanPath,
    testPlan: artifact,
  };
};
