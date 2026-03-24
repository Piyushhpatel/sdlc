import { execFile } from "node:child_process";

const normalizeStdout = (value) => (value || "").trim();

const defaultMaxBuffer = 20 * 1024 * 1024;

export const runCommand = ({
  command,
  args = [],
  cwd,
  env = {},
  maxBuffer = defaultMaxBuffer,
  timeout,
}) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd,
        env: { ...process.env, ...env },
        maxBuffer,
        ...(timeout != null ? { timeout } : {}),
      },
      (error, stdout, stderr) => {
        if (error) {
          const isTimeout = error.code === "ETIMEDOUT" || error.killed === true;
          reject({
            message: isTimeout
              ? `${command} timed out after ${timeout}ms (non-interactive; check token/auth or increase timeout env)`
              : error.message,
            code: error.code,
            stdout: normalizeStdout(stdout),
            stderr: normalizeStdout(stderr),
            timedOut: Boolean(isTimeout),
          });
          return;
        }

        resolve({
          stdout: normalizeStdout(stdout),
          stderr: normalizeStdout(stderr),
        });
      },
    );
  });

/**
 * Like runCommand, but does not reject on non-zero exit — used for test runs (RED phase).
 */
export const runCommandWithExit = ({
  command,
  args = [],
  cwd,
  env = {},
  maxBuffer = defaultMaxBuffer,
  timeout,
}) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd,
        env: { ...process.env, ...env },
        maxBuffer,
        timeout,
      },
      (error, stdout, stderr) => {
        const out = normalizeStdout(stdout);
        const err = normalizeStdout(stderr);
        if (error) {
          const exitCode = typeof error.code === "number" ? error.code : 1;
          resolve({
            ok: exitCode === 0,
            exitCode,
            stdout: out,
            stderr: err,
            signal: error.signal || null,
            errorMessage: error.message,
          });
          return;
        }
        resolve({
          ok: true,
          exitCode: 0,
          stdout: out,
          stderr: err,
          signal: null,
          errorMessage: "",
        });
      },
    );
  });
