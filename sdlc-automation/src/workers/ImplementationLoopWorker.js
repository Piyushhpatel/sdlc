import { runCodeGeneratorWorker } from "./CodeGeneratorWorker.js";
import { runCodeRunnerWorker } from "./CodeRunnerWorker.js";

const MAX_ITERATIONS = 3;

/**
 * After an initial RED test run: up to 3 codegen → test cycles.
 * Iteration 1 uses full test command; iterations 2+ prefer `jest --runTestsByPath` when prior failures list test files.
 */
export const runImplementationLoopWorker = async ({
  processedTicket,
  ticketKey,
  repoPath,
  artifactPaths = {},
  initialReport,
  initialTestsPassed,
}) => {
  if (initialTestsPassed) {
    return {
      ok: true,
      skipped: true,
      reason: "tests_already_passing",
      finalTestsPassed: true,
      iterationsRun: 0,
      stoppedEarly: true,
      iterations: [],
      lastReport: initialReport,
    };
  }

  let lastReport = initialReport;
  let testsPassed = Boolean(initialTestsPassed);
  const iterations = [];

  for (let i = 1; i <= MAX_ITERATIONS && !testsPassed; i += 1) {
    const codeRunnerContext =
      lastReport?.contextForCodeGenerator || {
        ticketKey,
        repoPath,
        testsPassed: Boolean(lastReport?.summary?.testsPassed),
        failureSummary: "",
        failedTestFiles: lastReport?.summary?.failedTestFiles || [],
        artifactPaths,
      };

    const codegen = await runCodeGeneratorWorker({
      processedTicket,
      repoPath,
      codeRunnerContext,
      iteration: i,
    });

    const entry = { iteration: i, codegen };
    iterations.push(entry);

    const failedFiles = lastReport?.summary?.failedTestFiles || [];
    const useTargeted = i >= 2 && failedFiles.length > 0;

    const run = await runCodeRunnerWorker({
      ticketKey,
      repoPath,
      artifactPaths,
      options: {
        skipInstall: true,
        jestRunTestsByPath: useTargeted ? failedFiles : undefined,
        implementationIteration: i,
      },
    });

    entry.codeRunner = run;
    if (run.report) {
      lastReport = run.report;
    }
    testsPassed = run.ok !== false && Boolean(run.testsPassed);
  }

  return {
    ok: true,
    skipped: false,
    finalTestsPassed: testsPassed,
    iterationsRun: iterations.length,
    stoppedEarly: testsPassed,
    iterations,
    lastReport,
  };
};
