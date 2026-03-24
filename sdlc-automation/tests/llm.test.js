import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { generateWithLLM } from "../src/helpers/llm.js";

test("llm helper throws for unsupported provider", async () => {
  process.env.LLM_PROVIDER = "unknown_provider";

  await assert.rejects(
    () =>
      generateWithLLM({
        systemPrompt: "s",
        userPrompt: "u",
      }),
    /Unsupported LLM_PROVIDER/,
  );
});

test("gemini requires an API key", async (t) => {
  t.after(() => {
    delete process.env.LLM_PROVIDER;
  });
  process.env.LLM_PROVIDER = "gemini";
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  await assert.rejects(
    () =>
      generateWithLLM({
        systemPrompt: "s",
        userPrompt: "u",
      }),
    /GEMINI_API_KEY or GOOGLE_API_KEY/,
  );
});

test("qwen_api requires an API key", async (t) => {
  t.after(() => {
    delete process.env.LLM_PROVIDER;
  });
  process.env.LLM_PROVIDER = "qwen_api";
  delete process.env.DASHSCOPE_API_KEY;
  delete process.env.QWEN_API_KEY;

  await assert.rejects(
    () =>
      generateWithLLM({
        systemPrompt: "s",
        userPrompt: "u",
      }),
    /DASHSCOPE_API_KEY or QWEN_API_KEY/,
  );
});

test("llm helper works with mocked qwen_api (OpenAI-compatible)", async (t) => {
  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url?.endsWith("/chat/completions")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "{\"ok\":true,\"provider\":\"qwen_mock\"}" } }],
        }),
      );
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  t.after(() => {
    delete process.env.LLM_PROVIDER;
    delete process.env.QWEN_API_URL;
    delete process.env.QWEN_API_KEY;
    return new Promise((resolve) => server.close(resolve));
  });

  process.env.LLM_PROVIDER = "qwen_api";
  process.env.QWEN_API_URL = `http://127.0.0.1:${port}/v1`;
  process.env.QWEN_API_KEY = "sk-test-mock";

  const output = await generateWithLLM({
    systemPrompt: "Return strict JSON.",
    userPrompt: "Return {\"ok\":true}",
    model: "qwen-plus",
  });

  assert.ok(output.includes("\"ok\":true"));
});

test("llm helper works with mocked ollama endpoint", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/api/chat" && req.method === "POST") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: { content: "{\"ok\":true}" } }));
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  process.env.LLM_PROVIDER = "ollama";
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.LLM_MODEL = "qwen3.5:9b";

  const output = await generateWithLLM({
    systemPrompt: "Return strict JSON.",
    userPrompt: "Return {\"ok\":true}",
  });

  assert.ok(output.includes("\"ok\":true"));
  await new Promise((resolve) => server.close(resolve));
});
