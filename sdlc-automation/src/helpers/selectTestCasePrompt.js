import { readFile, access } from "node:fs/promises";
import path from "node:path";

const fileExists = async (p) => {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
};

const readPackageJson = async (repoPath) => {
  const pkgPath = path.join(repoPath, "package.json");
  if (!(await fileExists(pkgPath))) {
    return null;
  }
  const raw = await readFile(pkgPath, "utf8");
  return JSON.parse(raw);
};

const hasJestDep = (pkg) => {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  return Boolean(deps.jest || deps["@types/jest"]);
};

/**
 * Stack-aware test-case prompt selection. Currently only JavaScript + Jest is supported.
 * Future: detect Java/Maven, Python/pytest, etc. and return a different prompt file.
 */
export const selectTestCasePrompt = async (repoPath) => {
  let pkg = null;
  if (repoPath) {
    try {
      pkg = await readPackageJson(repoPath);
    } catch {
      pkg = null;
    }
  }

  const hints = {
    hasPackageJson: Boolean(pkg),
    type: pkg?.type === "module" ? "module" : "commonjs",
    hasJest: pkg ? hasJestDep(pkg) : false,
    testScript: typeof pkg?.scripts?.test === "string" ? pkg.scripts.test : "",
  };

  // Single supported stack for now: JavaScript + Jest
  const promptFile = "test-case.javascript.jest.prompt.md";
  const stackId = "javascript_jest";

  let reason = "only_javascript_jest_supported";
  if (pkg && hints.hasJest) {
    reason = "package_json_has_jest";
  } else if (pkg) {
    reason = "package_json_found_default_jest_prompt";
  } else {
    reason = "no_package_json_default_jest_prompt";
  }

  return {
    stackId,
    promptFile,
    hints,
    reason,
  };
};
