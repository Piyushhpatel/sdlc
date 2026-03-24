import { runCommand } from "./commandRunner.js";

const ghTimeoutMs = () => Number(process.env.GITHUB_GH_TIMEOUT_MS || 120_000);

/**
 * GitHub CLI non-interactive env: fail fast instead of waiting for stdin / browser.
 * @param {string} [token] - sets GITHUB_TOKEN + GH_TOKEN when present
 */
export const ghCliEnv = (token) => ({
  ...(token ? { GITHUB_TOKEN: token, GH_TOKEN: token } : {}),
  GH_PROMPT_DISABLED: "1",
  CI: "true",
});

/** Run `gh` with prompt disabled and timeout (default 120s). */
export const runGhCommand = ({ args, cwd, token }) =>
  runCommand({
    command: "gh",
    args,
    cwd,
    env: ghCliEnv(token),
    timeout: ghTimeoutMs(),
  });
