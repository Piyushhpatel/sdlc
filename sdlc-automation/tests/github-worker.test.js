import test from "node:test";
import assert from "node:assert/strict";
import { runGitHubWorker } from "../src/workers/GitHubWorker.js";

test("github worker fails when repo URL is missing", async () => {
  const result = await runGitHubWorker({
    processedTicket: {
      ticket: { key: "SA-1" },
      summary: "Missing repo",
      links: { smartLinks: [], descriptionLinks: [] },
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "missing_repo_url");
});

test("github worker ignores non-github links and fails with missing repo", async () => {
  const result = await runGitHubWorker({
    processedTicket: {
      ticket: { key: "SA-2" },
      summary: "Invalid repo",
      links: {
        smartLinks: [{ label: "repo", url: "https://gitlab.com/foo/bar" }],
        descriptionLinks: [],
      },
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "missing_repo_url");
});
