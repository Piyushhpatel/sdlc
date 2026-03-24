import { randomUUID } from "crypto";
import { startPipeline } from "../pipelines/pipeline.js";
import { broadcastPipelineEvent } from "../realtime/pipelineBroadcaster.js";

export const jiraWebhookController = async (req, res) => {
  const runId = randomUUID();
  const ticketKey = req.body?.issue?.key || "unknown";

  broadcastPipelineEvent({
    v: 1,
    type: "webhook:received",
    runId,
    ticketKey,
    ts: Date.now(),
    eventType: req.body?.webhookEvent || "unknown",
    message: "Jira notified the automation service about this ticket.",
  });

  console.log("[Webhook] Received Jira webhook", {
    ticketKey,
    runId,
    eventType: req.body?.webhookEvent || "unknown",
  });

  let pipelineResult;
  try {
    pipelineResult = await startPipeline(req.body, { runId });
  } catch (error) {
    console.log("[Webhook] Pipeline threw", { ticketKey, runId, message: error.message });
    broadcastPipelineEvent({
      v: 1,
      type: "pipeline:end",
      runId,
      ticketKey,
      ts: Date.now(),
      ok: false,
      error: "pipeline_exception",
      message: error.message || "Unhandled pipeline error",
    });
    return res.status(500).json({
      status: "failed",
      runId,
      error: "pipeline_exception",
      message: error.message || "Unhandled pipeline error",
    });
  }

  if (pipelineResult.ok === false) {
    console.log("[Webhook] Pipeline failed", {
      ticketKey,
      runId,
      error: pipelineResult.error,
    });
    return res.status(pipelineResult.statusCode || 500).json({
      status: "failed",
      runId,
      error: pipelineResult.error,
      message: pipelineResult.message,
      errors: pipelineResult.errors,
      stepResults: pipelineResult.stepResults,
    });
  }

  if (pipelineResult.ignored) {
    console.log("[Webhook] Ticket ignored", {
      ticketKey,
      runId,
      reason: pipelineResult.reason,
      currentStatus: pipelineResult.currentStatus,
    });
    return res.status(202).json({
      status: "ignored",
      runId,
      reason: pipelineResult.reason,
      currentStatus: pipelineResult.currentStatus,
      stepResults: pipelineResult.stepResults,
    });
  }

  console.log("[Webhook] Ticket captured", {
    ticketKey: pipelineResult.normalizedTicket.ticket.key,
    runId,
    eventType: pipelineResult.normalizedTicket.eventType,
    artifactPath: pipelineResult.processedTicketPath,
  });

  return res.status(202).json({
    status: "captured",
    runId,
    normalizedTicket: pipelineResult.normalizedTicket,
    processedTicketPath: pipelineResult.processedTicketPath,
    githubResultPath: pipelineResult.githubResultPath,
    githubLlmContextPath: pipelineResult.githubLlmContextPath,
    githubResult: pipelineResult.githubResult,
    testPlanPath: pipelineResult.testPlanPath,
    testPlan: pipelineResult.testPlan,
    testCasesPath: pipelineResult.testCasesPath,
    testCases: pipelineResult.testCases,
    testCaseWrittenFiles: pipelineResult.testCaseWrittenFiles,
    testCaseStack: pipelineResult.testCaseStack,
    codeRunnerReportPath: pipelineResult.codeRunnerReportPath,
    codeRunnerReport: pipelineResult.codeRunnerReport,
    testsPassed: pipelineResult.testsPassed,
    initialTestsPassed: pipelineResult.initialTestsPassed,
    implementationLoop: pipelineResult.implementationLoop,
    knowledgeBase: pipelineResult.knowledgeBase,
    gitFinalize: pipelineResult.gitFinalize,
    pullRequestUrl: pipelineResult.pullRequestUrl,
    stepResults: pipelineResult.stepResults,
  });
};
