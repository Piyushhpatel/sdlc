import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { extractFailedJestFiles } from "../src/helpers/jestOutputParse.js";

test("extractFailedJestFiles collects FAIL lines as repo-relative paths", () => {
  const repo = path.join(process.cwd(), "fixtures", "repo");
  const raw = `
FAIL tests/api/foo.test.js
  ● suite

FAIL ./tests/other.spec.js
`;
  const files = extractFailedJestFiles(raw, repo);
  assert.ok(files.includes("tests/api/foo.test.js"));
  assert.ok(files.includes("tests/other.spec.js"));
});

test("extractFailedJestFiles ignores non-spec paths", () => {
  const repo = process.cwd();
  const raw = "FAIL readme.md\n";
  const files = extractFailedJestFiles(raw, repo);
  assert.equal(files.length, 0);
});
