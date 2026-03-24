import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";

const toNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const readText = async (response) => {
  const text = await response.text();
  return text || "";
};

const defaultModelForProvider = (provider) => {
  if (provider === "ollama") return "qwen3.5:9b";
  if (provider === "qwen_api") return "qwen-plus";
  if (provider === "gemini") return "gemini-2.5-flash";
  return "qwen3.5:9b";
};

const callOllama = async ({ model, systemPrompt, userPrompt, temperature, maxTokens }) => {
  const baseUrl = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      options: {
        temperature,
        num_predict: maxTokens,
      },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
  });

  const bodyText = await readText(response);
  if (!response.ok) {
    throw new Error(`Ollama request failed (${response.status}): ${bodyText}`);
  }

  const parsed = JSON.parse(bodyText);
  return parsed?.message?.content || "";
};

/** DashScope (Qwen) OpenAI-compatible endpoints: https://www.alibabacloud.com/help/en/model-studio/first-api-call-to-qwen */
const defaultDashscopeBaseUrl = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";

const callQwenApi = async ({ model, systemPrompt, userPrompt, temperature, maxTokens }) => {
  const apiKey = process.env.DASHSCOPE_API_KEY || process.env.QWEN_API_KEY;

  const baseURL =
    process.env.QWEN_API_URL ||
    process.env.DASHSCOPE_BASE_URL ||
    defaultDashscopeBaseUrl;

  if (!apiKey) {
    throw new Error(
      "DASHSCOPE_API_KEY or QWEN_API_KEY is required for qwen_api (Alibaba Model Studio compatible mode)",
    );
  }

  const openai = new OpenAI({ apiKey, baseURL });

  try {
    const completion = await openai.chat.completions.create({
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature,
      max_tokens: maxTokens,
    });
    const content = completion.choices?.[0]?.message?.content;
    return content ?? "";
  } catch (error) {
    const msg =
      error?.message ||
      error?.error?.message ||
      (typeof error === "string" ? error : JSON.stringify(error));
    throw new Error(`Qwen API (DashScope) request failed: ${msg}`);
  }
};

/** Gemini Developer API: https://ai.google.dev/gemini-api/docs */
const callGemini = async ({ model, systemPrompt, userPrompt, temperature, maxTokens }) => {
  const apiKey =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY or GOOGLE_API_KEY is required for gemini provider (Google AI Studio)",
    );
  }

  const ai = new GoogleGenAI({ apiKey });

  const config = {
    temperature,
    maxOutputTokens: maxTokens,
  };
  const sys = String(systemPrompt ?? "").trim();
  if (sys) {
    config.systemInstruction = sys;
  }

  try {
    const response = await ai.models.generateContent({
      model,
      contents: userPrompt,
      config,
    });
    return response.text ?? "";
  } catch (error) {
    const msg =
      error?.message ||
      error?.error?.message ||
      (typeof error === "string" ? error : JSON.stringify(error));
    throw new Error(`Gemini API request failed: ${msg}`);
  }
};

export const generateWithLLM = async ({
  systemPrompt,
  userPrompt,
  temperature = toNumber(process.env.LLM_TEMPERATURE, 0.1),
  maxTokens = toNumber(process.env.LLM_MAX_TOKENS, 4000),
  model: modelOverride,
} = {}) => {
  const provider = process.env.LLM_PROVIDER || "ollama";
  const model =
    modelOverride ??
    (process.env.LLM_MODEL ? process.env.LLM_MODEL : defaultModelForProvider(provider));

  if (provider === "ollama") {
    return callOllama({ model, systemPrompt, userPrompt, temperature, maxTokens });
  }

  if (provider === "qwen_api") {
    return callQwenApi({ model, systemPrompt, userPrompt, temperature, maxTokens });
  }

  if (provider === "gemini") {
    return callGemini({ model, systemPrompt, userPrompt, temperature, maxTokens });
  }

  throw new Error(`Unsupported LLM_PROVIDER: ${provider}`);
};
