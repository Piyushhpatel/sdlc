const safeJsonParse = (value) => {
  try {
    return { ok: true, data: JSON.parse(value) };
  } catch {
    return { ok: false };
  }
};

export const parseJsonFromLLM = (raw) => {
  const trimmed = typeof raw === "string" ? raw.trim() : "";

  const direct = safeJsonParse(trimmed);
  if (direct.ok) return direct.data;

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    const fenced = safeJsonParse(fencedMatch[1].trim());
    if (fenced.ok) return fenced.data;
  }

  const objectMatch = trimmed.match(/\{[\s\S]*\}/);
  if (objectMatch?.[0]) {
    const block = safeJsonParse(objectMatch[0]);
    if (block.ok) return block.data;
  }

  throw new Error("LLM output is not valid JSON");
};
