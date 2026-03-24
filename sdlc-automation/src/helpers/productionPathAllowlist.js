/**
 * Production source paths the code generator may write (repo-relative, POSIX slashes).
 */
export const isAllowedProductionPath = (relPath) => {
  const n = String(relPath || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "");
  if (!n || n.includes("..")) return false;
  if (/^(tests\/|__tests__\/|test\/|node_modules\/|\.git\/|knowledge-base\/)/.test(n)) return false;
  if (/\.(test|spec)\.(js|mjs|cjs|jsx|ts|tsx)$/i.test(n)) return false;

  if (
    /^(src|lib|server|api|routes|controllers|services|middleware|utils|helpers|config)\//.test(n)
  ) {
    return true;
  }

  if (/^(app|server|index|main)\.(js|mjs|cjs)$/.test(n)) return true;

  return false;
};
