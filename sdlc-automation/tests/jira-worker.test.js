import test from "node:test";
import assert from "node:assert/strict";
import { processJiraTicket } from "../src/workers/JiraProcessor.js";

const sampleTicket = {
  ticket: { id: "1001", key: "SA-TEST" },
  eventType: "jira:issue_updated",
  fields: {
    summary: "Test Jira Processor",
    description: `h2. Acceptance criteria
# *Behavior*
#* System processes webhook payload
#* System stores processed artifact

*Github Repo* : [https://github.com/octocat/Hello-World|https://github.com/octocat/Hello-World|smart-link]

h2. Non-goals
* Fancy UI

h2. Definition of done
* Tests passing`,
    status: { name: "Automate" },
    project: { key: "SA", name: "SDLC Automation" },
    issueLinks: [],
    attachments: [],
    labels: ["backend"],
    priority: "Medium",
    created: new Date().toISOString(),
  },
  actor: { accountId: "u1", displayName: "Tester" },
  receivedAt: new Date().toISOString(),
};

test("jira worker returns processed ticket and artifact path", async () => {
  const result = await processJiraTicket(sampleTicket);

  assert.equal(result.ok, true);
  assert.ok(result.outputPath.includes("artifacts/SA-TEST"));
  assert.ok(Array.isArray(result.processedTicket.acceptanceCriteria));
  assert.ok(result.processedTicket.acceptanceCriteria.length > 0);
  assert.ok(result.processedTicket.links.descriptionLinks.length > 0);
});

test("jira worker returns validation errors for missing required fields", async () => {
  const result = await processJiraTicket({
    ticket: { key: "SA-TEST" },
    fields: {},
  });

  assert.equal(result.ok, false);
  assert.ok(Array.isArray(result.errors));
  assert.ok(result.errors.length > 0);
});
