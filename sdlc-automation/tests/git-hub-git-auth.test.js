import test from "node:test";
import assert from "node:assert/strict";
import { gitHttpConfigArgs } from "../src/helpers/gitHubGitAuth.js";

test("networkRead omits bearer when GITHUB_USE_TOKEN_FOR_GIT_FETCH is false", async (t) => {
  t.after(() => {
    delete process.env.GITHUB_USE_TOKEN_FOR_GIT_FETCH;
  });
  process.env.GITHUB_USE_TOKEN_FOR_GIT_FETCH = "false";
  assert.deepEqual(gitHttpConfigArgs("secret", "networkRead"), []);
});

test("networkWrite always includes bearer when token set", async (t) => {
  t.after(() => {
    delete process.env.GITHUB_USE_TOKEN_FOR_GIT_FETCH;
  });
  process.env.GITHUB_USE_TOKEN_FOR_GIT_FETCH = "false";
  const args = gitHttpConfigArgs("secret", "networkWrite");
  assert.ok(args.some((a) => a.includes("Bearer secret")));
});

test("local mode never sends bearer", () => {
  assert.deepEqual(gitHttpConfigArgs("secret", "local"), []);
});
