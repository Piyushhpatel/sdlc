import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const safeStat = async (p) => {
  try {
    return await stat(p);
  } catch {
    return null;
  }
};

const listTopLevelDirs = async (repoPath, names) => {
  const found = [];
  for (const name of names) {
    const full = path.join(repoPath, name);
    const st = await safeStat(full);
    if (st?.isDirectory()) found.push(name + "/");
  }
  return found;
};

const rootFiles = ["app.js", "server.js", "index.js", "main.js"];

/**
 * Lightweight repo hints for LLM (JavaScript). Avoid dumping whole tree.
 */
export const discoverJavaScriptRepo = async (repoPath) => {
  const hints = {
    hasPackageJson: false,
    type: "commonjs",
    main: "",
    suggestedSourceDirs: [],
    rootEntryFiles: [],
    testRoots: [],
  };

  const pkgPath = path.join(repoPath, "package.json");
  const pkgStat = await safeStat(pkgPath);
  if (!pkgStat?.isFile()) {
    hints.suggestedSourceDirs = await listTopLevelDirs(repoPath, ["src", "lib", "server", "api"]);
    return hints;
  }

  hints.hasPackageJson = true;
  try {
    const pkg = JSON.parse(await readFile(pkgPath, "utf8"));
    hints.type = pkg.type === "module" ? "module" : "commonjs";
    hints.main = typeof pkg.main === "string" ? pkg.main : "";
  } catch {
    /* ignore */
  }

  hints.suggestedSourceDirs = await listTopLevelDirs(repoPath, ["src", "lib", "server", "api", "routes", "controllers", "services"]);

  for (const f of rootFiles) {
    const st = await safeStat(path.join(repoPath, f));
    if (st?.isFile()) hints.rootEntryFiles.push(f);
  }

  for (const t of ["tests", "__tests__", "test"]) {
    const st = await safeStat(path.join(repoPath, t));
    if (st?.isDirectory()) hints.testRoots.push(t + "/");
  }

  try {
    const entries = await readdir(repoPath, { withFileTypes: true });
    const sample = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
      .slice(0, 12)
      .map((e) => e.name + "/");
    hints.topLevelDirsSample = sample;
  } catch {
    hints.topLevelDirsSample = [];
  }

  return hints;
};
