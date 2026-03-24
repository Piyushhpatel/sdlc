import path from "node:path";

/**
 * Extract failing test file paths from Jest/npm combined output.
 * Returns paths normalized relative to repo root when possible.
 */
export const extractFailedJestFiles = (raw, repoPath) => {
  if (!raw || typeof raw !== "string") return [];

  const root = path.resolve(repoPath);
  const set = new Set();

  const failLine = /^FAIL\s+(.+)$/gm;
  let m;
  while ((m = failLine.exec(raw)) !== null) {
    let p = m[1].trim().replace(/^\.\//, "");
    if (!p) continue;

    const abs = path.isAbsolute(p) ? p : path.join(root, p);
    try {
      const rel = path.relative(root, path.resolve(abs));
      if (!rel.startsWith("..") && !path.isAbsolute(rel) && rel) {
        set.add(rel.split(path.sep).join("/"));
      }
    } catch {
      set.add(p.split(path.sep).join("/"));
    }
  }

  const specRe = /\.(test|spec)\.(js|mjs|cjs|jsx|ts|tsx)$/i;
  return [...set].filter((f) => specRe.test(f));
};
