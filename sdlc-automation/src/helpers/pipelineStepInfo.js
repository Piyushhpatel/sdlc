/** Human-readable copy for each pipeline step (shown in the live UI). */
export const PIPELINE_STEPS_ORDER = [
  "normalizeJiraWebhook",
  "processJiraTicket",
  "runGitHubWorker",
  "runTestPlanWorker",
  "runTestCaseWorker",
  "runCodeRunnerWorker",
  "runImplementationLoopWorker",
  "runKnowledgeBaseSyncWorker",
  "finalizeGitChanges",
];

const STEP_COPY = {
  normalizeJiraWebhook: {
    title: "Understand the Jira ticket",
    caption: "We read the issue and confirm it is ready for automation.",
  },
  processJiraTicket: {
    title: "Prepare the work item",
    caption: "Structured summary and details are saved for the agent to use.",
  },
  runGitHubWorker: {
    title: "Set up GitHub",
    caption: "Repository, branch, and context for coding are prepared.",
  },
  runTestPlanWorker: {
    title: "Draft a test plan",
    caption: "High-level tests are planned before any code changes.",
  },
  runTestCaseWorker: {
    title: "Write automated tests",
    caption: "Concrete test files are generated to describe expected behavior.",
  },
  runCodeRunnerWorker: {
    title: "Run tests once",
    caption: "We run the test suite to see what fails before implementation.",
  },
  runImplementationLoopWorker: {
    title: "Implement and fix",
    caption: "Code is generated and revised until tests pass.",
  },
  runKnowledgeBaseSyncWorker: {
    title: "Update knowledge base",
    caption: "Artifacts and outcomes are recorded for future runs.",
  },
  finalizeGitChanges: {
    title: "Publish changes",
    caption: "Commit, push, and open a pull request when everything is green.",
  },
};

export function getStepMeta(stepId) {
  return STEP_COPY[stepId] || { title: stepId, caption: "" };
}
