import { readFile } from "node:fs/promises";
import path from "node:path";

const replaceAll = (value, variables) => {
  let output = value;
  for (const [key, rawVal] of Object.entries(variables || {})) {
    const safeValue = rawVal == null ? "" : String(rawVal);
    output = output.replaceAll(`{{${key}}}`, safeValue);
  }
  return output;
};

export const loadPrompt = async (promptName, variables = {}) => {
  const promptPath = path.join(process.cwd(), "src", "prompts", promptName);
  const template = await readFile(promptPath, "utf8");
  return replaceAll(template, variables);
};
