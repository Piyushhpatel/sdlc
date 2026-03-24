import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { runCommandWithExit } from "../helpers/commandRunner.js";
import { extractFailedJestFiles } from "../helpers/jestOutputParse.js";

const INSTALL_TIMEOUT_MS = Number(process.env.CODE_RUNNER_INSTALL_TIMEOUT_MS || 600_000);
const TEST_TIMEOUT_MS = Number(process.env.CODE_RUNNER_TEST_TIMEOUT_MS || 300_000);

const readPackageJson = async (repoPath) => {
  const raw = await readFile(path.join(repoPath, "package.json"), "utf8");
  return JSON.parse(raw);
};

const tail = (text, maxLines = 200) => {
  const lines = (text || "").split(/\r?\n/);
  if (lines.length <= maxLines) return text || "";
  return lines.slice(-maxLines).join("\n");
};

const writeReport = async (ticketKey, data) => {
  const dir = path.join(process.cwd(), "artifacts", ticketKey, "code-runner");
  await mkdir(dir, { recursive: true });
  const outputPath = path.join(dir, `${Date.now()}-test-run-report.json`);
  await writeFile(outputPath, JSON.stringify(data, null, 2), "utf8");
  return outputPath;
};

/**
 * @param {object} params
 * @param {string} params.ticketKey
 * @param {string} params.repoPath
 * @param {object} [params.artifactPaths]
 * @param {object} [params.options]
 * @param {boolean} [params.options.skipInstall] - skip npm install (e.g. after first run in loop)
 * @param {string[]} [params.options.jestRunTestsByPath] - if set, run only Jest on these paths (repo-relative)
 * @param {boolean} [params.options.skipReportFile] - if true, do not write artifact file (loop uses in-memory only)
 */
export const runCodeRunnerWorker = async ({
  ticketKey,
  repoPath,
  artifactPaths = {},
  options = {},
}) => {
  const skipInstall = Boolean(options.skipInstall);
  const jestRunTestsByPath = Array.isArray(options.jestRunTestsByPath)
    ? options.jestRunTestsByPath.filter(Boolean)
    : [];
  const targetedOnly = jestRunTestsByPath.length > 0;
  const skipReportFile = Boolean(options.skipReportFile);
  const implementationIteration =
    options.implementationIteration != null ? Number(options.implementationIteration) : null;

  console.log("[CodeRunner] Starting", {
    ticketKey,
    repoPath,
    skipInstall,
    targetedOnly,
    jestRunTestsByPath: targetedOnly ? jestRunTestsByPath : undefined,
  });

  if (!repoPath) {
    return {
      ok: false,
      error: "missing_repo_path",
      message: "Repository local path is required to run tests",
    };
  }

  let pkg;
  try {
    pkg = await readPackageJson(repoPath);
  } catch {
    return {
      ok: false,
      error: "missing_package_json",
      message: "package.json not found in repository root",
    };
  }

  const hasTestScript = Boolean(pkg.scripts && typeof pkg.scripts.test === "string");
  const phases = [];

  if (!skipInstall) {
    const installResult = await runCommandWithExit({
      command: "npm",
      args: ["install", "--no-audit", "--no-fund"],
      cwd: repoPath,
      timeout: INSTALL_TIMEOUT_MS,
    });

    phases.push({
      name: "npm_install",
      command: "npm install --no-audit --no-fund",
      exitCode: installResult.exitCode,
      ok: installResult.ok,
      stdoutTail: tail(installResult.stdout, 80),
      stderrTail: tail(installResult.stderr, 80),
    });

    if (!installResult.ok) {
      const report = {
        meta: {
          generatedAt: new Date().toISOString(),
          ticketKey,
          repoPath,
          stack: "javascript",
          targetedOnly,
        },
        installSucceeded: false,
        phases,
        summary: {
          testsPassed: false,
          failurePhase: "npm_install",
          failedTestFiles: [],
          message: "npm install failed; fix dependencies before running tests",
        },
        contextForCodeGenerator: {
          ticketKey,
          repoPath,
          installFailed: true,
          artifactPaths,
        },
      };

      const reportPath = skipReportFile ? null : await writeReport(ticketKey, report);
      return {
        ok: true,
        report,
        reportPath,
        testsPassed: false,
      };
    }
  } else {
    phases.push({
      name: "npm_install",
      command: "(skipped)",
      exitCode: null,
      ok: null,
      stdoutTail: "",
      stderrTail: "skipInstall=true",
    });
  }

  let npmTestResult = null;
  let jestResult = null;
  let combinedRawForParse = "";

  if (targetedOnly) {
    const args = ["jest", "--ci", "--colors=false", "--runTestsByPath", ...jestRunTestsByPath];
    jestResult = await runCommandWithExit({
      command: "npx",
      args,
      cwd: repoPath,
      timeout: TEST_TIMEOUT_MS,
    });
    phases.push({
      name: "npx_jest_targeted",
      command: `npx ${args.join(" ")}`,
      exitCode: jestResult.exitCode,
      ok: jestResult.ok,
      stdoutTail: tail(jestResult.stdout, 200),
      stderrTail: tail(jestResult.stderr, 200),
    });
    combinedRawForParse = `${jestResult.stdout}\n${jestResult.stderr}`;
  } else {
    if (hasTestScript) {
      npmTestResult = await runCommandWithExit({
        command: "npm",
        args: ["test"],
        cwd: repoPath,
        timeout: TEST_TIMEOUT_MS,
      });
      phases.push({
        name: "npm_test",
        command: "npm test",
        exitCode: npmTestResult.exitCode,
        ok: npmTestResult.ok,
        stdoutTail: tail(npmTestResult.stdout, 200),
        stderrTail: tail(npmTestResult.stderr, 200),
      });
      combinedRawForParse += `${npmTestResult.stdout}\n${npmTestResult.stderr}\n`;
    } else {
      phases.push({
        name: "npm_test",
        command: "(skipped)",
        exitCode: null,
        ok: null,
        stdoutTail: "",
        stderrTail: "No scripts.test in package.json",
      });
    }

    const shouldRunJestFallback =
      !hasTestScript || (npmTestResult && !npmTestResult.ok);

    if (shouldRunJestFallback) {
      jestResult = await runCommandWithExit({
        command: "npx",
        args: ["jest", "--ci", "--colors=false"],
        cwd: repoPath,
        timeout: TEST_TIMEOUT_MS,
      });
      phases.push({
        name: "npx_jest_fallback",
        command: "npx jest --ci --colors=false",
        exitCode: jestResult.exitCode,
        ok: jestResult.ok,
        stdoutTail: tail(jestResult.stdout, 200),
        stderrTail: tail(jestResult.stderr, 200),
      });
      combinedRawForParse += `${jestResult.stdout}\n${jestResult.stderr}\n`;
    }
  }

  let testsPassed = false;
  if (targetedOnly) {
    testsPassed = jestResult ? jestResult.ok : false;
  } else if (jestResult) {
    testsPassed = jestResult.ok;
  } else if (npmTestResult) {
    testsPassed = npmTestResult.ok;
  }

  const failedTestFiles = testsPassed
    ? []
    : extractFailedJestFiles(combinedRawForParse, repoPath);

  const failureOutput =
    (jestResult && !jestResult.ok && `${jestResult.stdout}\n${jestResult.stderr}`) ||
    (!jestResult && npmTestResult && !npmTestResult.ok && `${npmTestResult.stdout}\n${npmTestResult.stderr}`) ||
    "";

  const report = {
    meta: {
      generatedAt: new Date().toISOString(),
      ticketKey,
      repoPath,
      stack: "javascript",
      hasTestScript,
      targetedOnly,
      jestRunTestsByPath: targetedOnly ? jestRunTestsByPath : [],
      implementationIteration,
    },
    installSucceeded: skipInstall ? true : phases.find((p) => p.name === "npm_install")?.ok !== false,
    phases,
    summary: {
      testsPassed,
      npmTestOk: npmTestResult ? npmTestResult.ok : null,
      jestFallbackOk: jestResult ? jestResult.ok : null,
      failedTestFiles,
      failurePhase: testsPassed
        ? null
        : targetedOnly && jestResult && !jestResult.ok
          ? "npx_jest_targeted"
          : jestResult && !jestResult.ok
            ? "npx_jest_fallback"
            : hasTestScript && npmTestResult && !npmTestResult.ok
              ? "npm_test"
              : "unknown",
    },
    contextForCodeGenerator: {
      ticketKey,
      repoPath,
      testsPassed,
      failureSummary: testsPassed ? "" : tail(failureOutput, 250),
      failedTestFiles,
      artifactPaths,
      hint: testsPassed
        ? "All tests passed; optional refactor or stop."
        : "Tests failed. Use failure output + failedTestFiles + ticket context for minimal fixes.",
    },
  };

  const reportPath = skipReportFile ? null : await writeReport(ticketKey, report);
  console.log("[CodeRunner] Completed", {
    ticketKey,
    reportPath,
    testsPassed,
    failedTestFilesCount: failedTestFiles.length,
  });

  return {
    ok: true,
    report,
    reportPath,
    testsPassed,
  };
};
