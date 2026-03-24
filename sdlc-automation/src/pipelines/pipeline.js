import { randomUUID } from "crypto";
import { normalizeJiraWebhook } from "../helpers/normalizeJiraWebhook.js";
import { processJiraTicket } from "../workers/JiraProcessor.js";
import { runGitHubWorker } from "../workers/GitHubWorker.js";
import { runTestPlanWorker } from "../workers/TestPlanWorker.js";
import { runTestCaseWorker } from "../workers/TestCaseWorker.js";
import { runCodeRunnerWorker } from "../workers/CodeRunnerWorker.js";
import { runImplementationLoopWorker } from "../workers/ImplementationLoopWorker.js";
import {
  runKnowledgeBaseSyncWorker,
  buildKnowledgeBaseSourcesFromPipeline,
} from "../workers/KnowledgeBaseSyncWorker.js";
import { finalizeGitChanges } from "../helpers/gitFinalize.js";
import { broadcastPipelineEvent } from "../realtime/pipelineBroadcaster.js";
import { getStepMeta } from "../helpers/pipelineStepInfo.js";

/**
 * @param {object} payload - Jira webhook body
 * @param {{ runId?: string }} [options]
 */
export const startPipeline = async (payload, options = {}) => {
  const runId = options.runId ?? randomUUID();
  let ticketKey = payload?.issue?.key || "unknown";
  const stepResults = [];

  const emit = (type, data = {}) => {
    broadcastPipelineEvent({
      v: 1,
      type,
      runId,
      ticketKey,
      ts: Date.now(),
      ...data,
    });
  };

  const stepTimings = {};

  const stepStart = (stepId) => {
    const meta = getStepMeta(stepId);
    stepTimings[stepId] = Date.now();
    emit("step:start", { stepId, ...meta });
    console.log("[Pipeline] Step starting:", stepId, { ticketKey, runId });
  };

  const stepEnd = (stepId, ok, extra = {}) => {
    const started = stepTimings[stepId];
    const durationMs = typeof started === "number" ? Date.now() - started : undefined;
    emit("step:end", { stepId, ok, durationMs, ...extra });
    console.log("[Pipeline] Step completed:", stepId, { ticketKey, ok, runId, ...extra });
  };

  const artifact = (kind, label, detail) => {
    emit("artifact", { kind, label, ...detail });
  };

  emit("pipeline:start", {
    message: "Automation run started. Steps will appear below as they complete.",
  });
  console.log("[Pipeline] Starting Jira pipeline", { ticketKey, runId });

  stepStart("normalizeJiraWebhook");
  const normalizedResult = await normalizeJiraWebhook(payload);
  stepResults.push({ step: "normalizeJiraWebhook", ok: normalizedResult.ok !== false });
  if (normalizedResult.normalizedTicket?.ticket?.key) {
    ticketKey = normalizedResult.normalizedTicket.ticket.key;
  } else if (normalizedResult.ticketKey) {
    ticketKey = normalizedResult.ticketKey;
  }
  stepEnd("normalizeJiraWebhook", normalizedResult.ok !== false, {
    ignored: Boolean(normalizedResult.ignored),
    reason: normalizedResult.reason,
  });

  if (normalizedResult.ok === false) {
    console.log("[Pipeline] Failed at normalizeJiraWebhook", {
      ticketKey,
      error: normalizedResult.error,
      message: normalizedResult.message,
      runId,
    });
    emit("pipeline:end", {
      ok: false,
      error: normalizedResult.error || "invalid_payload",
      message: normalizedResult.message,
      stepResults,
    });
    return {
      ok: false,
      runId,
      statusCode: normalizedResult.statusCode || 400,
      error: normalizedResult.error || "invalid_payload",
      message: normalizedResult.message,
      stepResults,
    };
  }

  if (normalizedResult.ignored) {
    console.log("[Pipeline] Ignored ticket", {
      ticketKey,
      reason: normalizedResult.reason,
      currentStatus: normalizedResult.currentStatus,
      runId,
    });
    emit("pipeline:end", {
      ok: true,
      ignored: true,
      reason: normalizedResult.reason,
      currentStatus: normalizedResult.currentStatus,
      stepResults,
    });
    return {
      ok: true,
      runId,
      ignored: true,
      reason: normalizedResult.reason,
      currentStatus: normalizedResult.currentStatus,
      stepResults,
    };
  }

  const normalizedTicket = normalizedResult.normalizedTicket;
  ticketKey = normalizedTicket.ticket.key;
  console.log("[Pipeline] Processing normalized ticket", { ticketKey, runId });

  stepStart("processJiraTicket");
  const processedResult = await processJiraTicket(normalizedTicket);
  stepResults.push({ step: "processJiraTicket", ok: processedResult.ok !== false });
  stepEnd("processJiraTicket", processedResult.ok !== false);
  if (processedResult.ok !== false && processedResult.outputPath) {
    artifact("file", "Prepared ticket summary", { path: processedResult.outputPath });
  }

  if (processedResult.ok === false) {
    console.log("[Pipeline] Failed at processJiraTicket", {
      ticketKey,
      errors: processedResult.errors,
      runId,
    });
    emit("pipeline:end", {
      ok: false,
      error: "processor_validation_failed",
      errors: processedResult.errors,
      stepResults,
    });
    return {
      ok: false,
      runId,
      statusCode: 422,
      error: "processor_validation_failed",
      errors: processedResult.errors,
      stepResults,
    };
  }

  stepStart("runGitHubWorker");
  const githubResult = await runGitHubWorker({
    processedTicket: processedResult.processedTicket,
  });
  stepResults.push({ step: "runGitHubWorker", ok: githubResult.ok !== false });
  stepEnd("runGitHubWorker", githubResult.ok !== false, {
    branch: githubResult.result?.branch?.branchName,
    repoUrl: githubResult.result?.repoUrl,
  });
  if (githubResult.ok !== false) {
    if (githubResult.result?.repoUrl) {
      artifact("link", "Repository", {
        url: githubResult.result.repoUrl,
        branch: githubResult.result?.branch?.branchName,
      });
    }
    if (githubResult.artifactPath) {
      artifact("file", "GitHub worker output", { path: githubResult.artifactPath });
    }
  }

  if (githubResult.ok === false) {
    console.log("[Pipeline] Failed at runGitHubWorker", {
      ticketKey,
      error: githubResult.error,
      message: githubResult.message,
      runId,
    });
    emit("pipeline:end", {
      ok: false,
      error: githubResult.error || "github_worker_failed",
      message: githubResult.message,
      stepResults,
    });
    return {
      ok: false,
      runId,
      statusCode: 422,
      error: githubResult.error || "github_worker_failed",
      message: githubResult.message,
      stepResults,
    };
  }

  stepStart("runTestPlanWorker");
  const testPlanResult = await runTestPlanWorker({
    processedTicket: processedResult.processedTicket,
    githubContext: githubResult.result?.llmContext || {
      repository: {
        url: githubResult.result?.repoUrl,
        defaultBranch: githubResult.result?.defaultBranch,
      },
      branch: {
        name: githubResult.result?.branch?.branchName || "",
      },
    },
  });
  stepResults.push({ step: "runTestPlanWorker", ok: testPlanResult.ok !== false });
  stepEnd("runTestPlanWorker", testPlanResult.ok !== false);
  if (testPlanResult.ok !== false && testPlanResult.testPlanPath) {
    artifact("file", "Test plan", { path: testPlanResult.testPlanPath });
  }

  if (testPlanResult.ok === false) {
    console.log("[Pipeline] Failed at runTestPlanWorker", {
      ticketKey,
      error: testPlanResult.error,
      message: testPlanResult.message,
      runId,
    });
    emit("pipeline:end", {
      ok: false,
      error: testPlanResult.error || "test_plan_worker_failed",
      message: testPlanResult.message,
      stepResults,
    });
    return {
      ok: false,
      runId,
      statusCode: 422,
      error: testPlanResult.error || "test_plan_worker_failed",
      message: testPlanResult.message,
      stepResults,
    };
  }

  const githubContextForCases = githubResult.result?.llmContext || {
    repository: {
      url: githubResult.result?.repoUrl,
      localPath: githubResult.result?.repoPath,
      defaultBranch: githubResult.result?.defaultBranch,
    },
    branch: {
      name: githubResult.result?.branch?.branchName || "",
    },
  };

  stepStart("runTestCaseWorker");
  const testCaseResult = await runTestCaseWorker({
    processedTicket: processedResult.processedTicket,
    testPlanArtifact: testPlanResult.testPlan,
    githubContext: githubContextForCases,
  });
  stepResults.push({ step: "runTestCaseWorker", ok: testCaseResult.ok !== false });
  stepEnd("runTestCaseWorker", testCaseResult.ok !== false, {
    filesWritten: testCaseResult.writtenFiles?.length ?? 0,
  });
  if (testCaseResult.ok !== false && testCaseResult.testCasesPath) {
    artifact("file", "Test cases", { path: testCaseResult.testCasesPath });
  }
  if (testCaseResult.writtenFiles?.length) {
    artifact("list", "New or updated test files", {
      items: testCaseResult.writtenFiles.slice(0, 20),
      truncated: testCaseResult.writtenFiles.length > 20,
    });
  }

  if (testCaseResult.ok === false) {
    console.log("[Pipeline] Failed at runTestCaseWorker", {
      ticketKey,
      error: testCaseResult.error,
      message: testCaseResult.message,
      runId,
    });
    emit("pipeline:end", {
      ok: false,
      error: testCaseResult.error || "test_case_worker_failed",
      message: testCaseResult.message,
      stepResults,
    });
    return {
      ok: false,
      runId,
      statusCode: 422,
      error: testCaseResult.error || "test_case_worker_failed",
      message: testCaseResult.message,
      stepResults,
    };
  }

  stepStart("runCodeRunnerWorker");
  const codeRunnerResult = await runCodeRunnerWorker({
    ticketKey: normalizedTicket.ticket.key,
    repoPath: githubContextForCases?.repository?.localPath || githubResult.result?.repoPath,
    artifactPaths: {
      processedTicketPath: processedResult.outputPath,
      testPlanPath: testPlanResult.testPlanPath,
      testCasesPath: testCaseResult.testCasesPath,
    },
  });
  stepResults.push({ step: "runCodeRunnerWorker", ok: codeRunnerResult.ok !== false });
  stepEnd("runCodeRunnerWorker", codeRunnerResult.ok !== false, {
    testsPassed: codeRunnerResult.testsPassed,
  });
  if (codeRunnerResult.reportPath) {
    artifact("file", "Test run report", { path: codeRunnerResult.reportPath });
  }

  if (codeRunnerResult.ok === false) {
    console.log("[Pipeline] Failed at runCodeRunnerWorker", {
      ticketKey,
      error: codeRunnerResult.error,
      message: codeRunnerResult.message,
      runId,
    });
    emit("pipeline:end", {
      ok: false,
      error: codeRunnerResult.error || "code_runner_failed",
      message: codeRunnerResult.message,
      stepResults,
    });
    return {
      ok: false,
      runId,
      statusCode: 422,
      error: codeRunnerResult.error || "code_runner_failed",
      message: codeRunnerResult.message,
      stepResults,
    };
  }

  const repoPathForLoop =
    githubContextForCases?.repository?.localPath || githubResult.result?.repoPath;

  stepStart("runImplementationLoopWorker");
  const implementationLoopResult = await runImplementationLoopWorker({
    processedTicket: processedResult.processedTicket,
    ticketKey: normalizedTicket.ticket.key,
    repoPath: repoPathForLoop,
    artifactPaths: {
      processedTicketPath: processedResult.outputPath,
      testPlanPath: testPlanResult.testPlanPath,
      testCasesPath: testCaseResult.testCasesPath,
    },
    initialReport: codeRunnerResult.report,
    initialTestsPassed: codeRunnerResult.testsPassed,
  });
  stepResults.push({
    step: "runImplementationLoopWorker",
    ok: implementationLoopResult.ok !== false,
  });
  stepEnd("runImplementationLoopWorker", implementationLoopResult.ok !== false, {
    finalTestsPassed: implementationLoopResult.finalTestsPassed,
    iterationsRun: implementationLoopResult.iterationsRun,
    stoppedEarly: implementationLoopResult.stoppedEarly,
  });
  if (implementationLoopResult.iterationsRun != null) {
    emit("note", {
      message: `Implementation loop finished after ${implementationLoopResult.iterationsRun} round(s).`,
      variant: implementationLoopResult.finalTestsPassed ? "success" : "warning",
    });
  }

  const kbSources = buildKnowledgeBaseSourcesFromPipeline({
    processedTicketPath: processedResult.outputPath,
    testPlanPath: testPlanResult.testPlanPath,
    testCasesPath: testCaseResult.testCasesPath,
    codeRunnerReportPath: codeRunnerResult.reportPath,
  });

  const finalTestsPassedForKb =
    implementationLoopResult.finalTestsPassed ?? codeRunnerResult.testsPassed;
  const kbImplementationSummary = {
    finalTestsPassed: finalTestsPassedForKb,
    stillRed: !finalTestsPassedForKb,
    iterationsRun: implementationLoopResult.iterationsRun,
    stoppedEarly: implementationLoopResult.stoppedEarly,
    skipped: implementationLoopResult.skipped,
    iterations: (implementationLoopResult.iterations || []).map((it) => ({
      iteration: it.iteration,
      codegenOk: it.codegen?.ok,
      codegenError: it.codegen?.error,
      filesWritten: it.codegen?.writtenFiles?.length ?? 0,
      testsPassed: it.codeRunner?.testsPassed,
      failedTestFiles: it.codeRunner?.report?.summary?.failedTestFiles ?? [],
    })),
  };

  stepStart("runKnowledgeBaseSyncWorker");
  const knowledgeBaseResult = await runKnowledgeBaseSyncWorker({
    ticketKey: normalizedTicket.ticket.key,
    repoPath: repoPathForLoop,
    sources: kbSources,
    implementationSummary: kbImplementationSummary,
  });
  stepResults.push({
    step: "runKnowledgeBaseSyncWorker",
    ok: knowledgeBaseResult.ok !== false,
  });
  stepEnd("runKnowledgeBaseSyncWorker", knowledgeBaseResult.ok !== false);
  if (knowledgeBaseResult.ok !== false && knowledgeBaseResult.automationSnapshotPath) {
    artifact("file", "Knowledge base snapshot", {
      path: knowledgeBaseResult.automationSnapshotPath,
    });
  }

  const gr = githubResult.result;
  const ticketSummary = processedResult.processedTicket?.summary || "SDLC automation";
  stepStart("finalizeGitChanges");
  const finalizeResult = await finalizeGitChanges({
    repoPath: repoPathForLoop,
    token: process.env.GITHUB_TOKEN || "",
    branchName: gr?.branch?.branchName,
    baseBranch: gr?.defaultBranch || "main",
    commitMessage: `${normalizedTicket.ticket.key}: automated tests, implementation, and knowledge base`,
    prTitle: `${normalizedTicket.ticket.key}: ${ticketSummary}`,
    prBody: `Automated changes for ${normalizedTicket.ticket.key}.\n\nFinal tests passing: ${Boolean(implementationLoopResult.finalTestsPassed ?? codeRunnerResult.testsPassed)}\nImplementation iterations: ${implementationLoopResult.iterationsRun ?? 0}\n`,
  });
  stepResults.push({ step: "finalizeGitChanges", ok: finalizeResult.ok !== false });
  stepEnd("finalizeGitChanges", finalizeResult.ok !== false, {
    committed: finalizeResult.committed,
  });
  const pullUrl = finalizeResult.pullRequest?.url || gr?.pullRequest?.url || "";
  if (pullUrl) {
    artifact("link", "Pull request", { url: pullUrl });
  }

  const finalTestsPassed =
    implementationLoopResult.finalTestsPassed ?? codeRunnerResult.testsPassed;

  console.log("[Pipeline] Pipeline completed", {
    ticketKey,
    artifactPath: processedResult.outputPath,
    finalTestsPassed,
    runId,
  });

  emit("pipeline:end", {
    ok: true,
    ignored: false,
    testsPassed: finalTestsPassed,
    pullRequestUrl: pullUrl,
    stepResults,
    message: finalTestsPassed
      ? "All set — tests are passing and a pull request is ready for review."
      : "Run finished — some tests may still need attention. Check the pull request and logs.",
  });

  return {
    ok: true,
    runId,
    ignored: false,
    normalizedTicket,
    processedTicketPath: processedResult.outputPath,
    githubResultPath: githubResult.artifactPath,
    githubLlmContextPath: githubResult.llmContextPath,
    githubResult: githubResult.result,
    testPlanPath: testPlanResult.testPlanPath,
    testPlan: testPlanResult.testPlan,
    testCasesPath: testCaseResult.testCasesPath,
    testCases: testCaseResult.testCases,
    testCaseWrittenFiles: testCaseResult.writtenFiles,
    testCaseStack: testCaseResult.stackSelection,
    codeRunnerReportPath: codeRunnerResult.reportPath,
    codeRunnerReport: codeRunnerResult.report,
    testsPassed: finalTestsPassed,
    initialTestsPassed: codeRunnerResult.testsPassed,
    implementationLoop: implementationLoopResult,
    knowledgeBase: knowledgeBaseResult,
    gitFinalize: finalizeResult,
    pullRequestUrl: pullUrl,
    stepResults,
  };
};
