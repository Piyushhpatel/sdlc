/**
 * GitHub HTTPS git uses http.extraheader with a Bearer token. That is correct for private
 * repos and for push, but a mis-scoped / invalid token can break *public* clone/fetch/pull
 * (anonymous read would succeed). Split modes:
 *
 * - networkRead: clone, fetch, pull, ls-remote — token optional via env (see below)
 * - networkWrite: push — always send token when set
 * - local: status, checkout, add, commit — never send token (not needed)
 *
 * Set `GITHUB_USE_TOKEN_FOR_GIT_FETCH=false` to skip the Bearer header on read operations
 * while still using `GITHUB_TOKEN` for `git push` and `gh` PR flows.
 */
const bearerArgs = (token) => [
  "-c",
  `http.https://github.com/.extraheader=Authorization: Bearer ${token}`,
];

const isGitFetchTokenDisabled = () => {
  const v = process.env.GITHUB_USE_TOKEN_FOR_GIT_FETCH;
  if (v == null || v === "") return false;
  return ["0", "false", "no", "off"].includes(String(v).toLowerCase());
};

/**
 * @param {string} token
 * @param {"networkRead" | "networkWrite" | "local"} mode
 * @returns {string[]}
 */
export const gitHttpConfigArgs = (token, mode) => {
  if (!token) return [];
  if (mode === "local") return [];
  if (mode === "networkWrite") return bearerArgs(token);
  if (mode === "networkRead") {
    if (isGitFetchTokenDisabled()) return [];
    return bearerArgs(token);
  }
  return bearerArgs(token);
};
