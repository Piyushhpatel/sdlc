import dotenv from "dotenv";
import { generateWithLLM } from "../src/helpers/llm.js";

dotenv.config();

const prompt = process.argv.slice(2).join(" ").trim();

if (!prompt) {
  console.error("Usage: npm run test:llm:live -- \"your prompt here\"");
  process.exit(1);
}

const systemPrompt = "You are a helpful technical assistant. Keep answers concise and clear.";

try {
  console.log("[LLM Live] Sending prompt...");
  console.log(`Prompt: ${prompt}`);

  const output = await generateWithLLM({
    systemPrompt,
    userPrompt: prompt,
  });

  console.log("\n[LLM Live] Response:");
  console.log(output);
} catch (error) {
  console.error("[LLM Live] Failed:", error.message);
  process.exit(1);
}
