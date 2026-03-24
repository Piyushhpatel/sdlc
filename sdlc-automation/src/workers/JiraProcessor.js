import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const cleanJiraText = (value = "") =>
  String(value)
    .replace(/\{\{([^}]+)\}\}/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

const extractJiraSmartLinks = (value) => {
  if (typeof value !== "string") return [];

  const links = [];
  const matches = value.matchAll(/\[([^\]|]+)\|([^\]|]+)(?:\|[^\]]+)?\]/g);
  for (const match of matches) {
    const labelOrUrl = (match[1] || "").trim();
    const url = (match[2] || "").trim();
    if (url.startsWith("http")) {
      links.push({
        label: labelOrUrl,
        url,
      });
    }
  }

  return links;
};

const extractLinksFromText = (value) => {
  if (typeof value !== "string") return [];
  const matches = value.match(/https?:\/\/[^\s)\]|]+/g);
  return matches ? [...new Set(matches.map((item) => item.trim()))] : [];
};

const extractSection = (description, sectionName) => {
  if (typeof description !== "string" || !description.trim()) {
    return "";
  }

  const lines = description.split(/\r?\n/);
  const out = [];
  let inSection = false;
  const sectionNeedle = sectionName.toLowerCase();

  for (const line of lines) {
    const trimmed = line.trim();
    const lower = trimmed.toLowerCase();

    if (!inSection && (lower === sectionNeedle || lower === `${sectionNeedle}:` || lower.includes(sectionNeedle) || lower.includes(`h2. ${sectionNeedle}`))) {
      inSection = true;
      continue;
    }

    if (!inSection) continue;

    if (lower.startsWith("h2.") && !lower.includes(sectionNeedle)) {
      break;
    }

    out.push(line);
  }

  return out.join("\n").trim();
};

const extractAcceptanceCriteria = (description) => {
  const section = extractSection(description, "acceptance criteria");
  const source = section || description || "";
  const lines = source.split(/\r?\n/);

  const criteria = [];
  let currentGroup = "";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Jira wiki headings/list syntaxes:
    // # *Group*
    // #* Item
    // #** Sub-item
    if (/^#\s*\*.+\*$/.test(line)) {
      currentGroup = cleanJiraText(line.replace(/^#\s*/, ""));
      continue;
    }

    if (/^#\*+\s+/.test(line)) {
      const item = cleanJiraText(line.replace(/^#\*+\s+/, ""));
      if (!item) continue;
      criteria.push(currentGroup ? `${currentGroup}: ${item}` : item);
      continue;
    }

    if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      const item = cleanJiraText(line.replace(/^[-*]\s+|^\d+\.\s+/, ""));
      if (!item) continue;
      criteria.push(item);
    }
  }

  if (criteria.length > 0) return criteria;

  return source
    .split(/\r?\n/)
    .map((line) => cleanJiraText(line))
    .filter((line) => line.length > 20)
    .filter(Boolean);
};

const validateTicket = (normalizedTicket) => {
  const errors = [];
  if (!normalizedTicket?.ticket?.id) errors.push("ticket.id is required");
  if (!normalizedTicket?.ticket?.key) errors.push("ticket.key is required");
  if (!normalizedTicket?.eventType) errors.push("eventType is required");
  if (!normalizedTicket?.fields?.summary) errors.push("fields.summary is required");
  return errors;
};

export const processJiraTicket = async (normalizedTicket) => {
  const validationErrors = validateTicket(normalizedTicket);
  if (validationErrors.length > 0) {
    return {
      ok: false,
      errors: validationErrors,
    };
  }

  const description = normalizedTicket.fields?.description || "";
  const criteria = extractAcceptanceCriteria(description);
  const smartLinks = extractJiraSmartLinks(description);
  const plainLinks = extractLinksFromText(description);
  const mergedDescriptionLinks = [...new Set([
    ...plainLinks,
    ...smartLinks.map((link) => link.url),
  ])];
  const attachmentLinks = (normalizedTicket.fields?.attachments || [])
    .map((attachment) => attachment?.content)
    .filter(Boolean);
  const nonGoals = extractSection(description, "non-goals")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[-*]\s+/.test(line))
    .map((line) => cleanJiraText(line.replace(/^[-*]\s+/, "")));
  const definitionOfDone = extractSection(description, "definition of done")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[-*]\s+/.test(line))
    .map((line) => cleanJiraText(line.replace(/^[-*]\s+/, "")));

  const processedTicket = {
    meta: {
      processedAt: new Date().toISOString(),
      formatVersion: "2.0",
    },
    ticket: normalizedTicket.ticket,
    eventType: normalizedTicket.eventType,
    status: normalizedTicket.fields?.status || {},
    project: normalizedTicket.fields?.project || {},
    summary: normalizedTicket.fields?.summary || "",
    description,
    acceptanceCriteria: criteria,
    definitionOfDone,
    nonGoals,
    links: {
      descriptionLinks: mergedDescriptionLinks,
      smartLinks,
      issueLinks: normalizedTicket.fields?.issueLinks || [],
      attachmentLinks,
    },
    attachments: normalizedTicket.fields?.attachments || [],
    labels: normalizedTicket.fields?.labels || [],
    priority: normalizedTicket.fields?.priority || "",
    actor: normalizedTicket.actor || {},
    createdAt: normalizedTicket.fields?.created || "",
    receivedAt: normalizedTicket.receivedAt || "",
  };

  const ticketDir = path.join(process.cwd(), "artifacts", normalizedTicket.ticket.key);
  await mkdir(ticketDir, { recursive: true });

  const fileName = `${Date.now()}-processed-ticket.json`;
  const outputPath = path.join(ticketDir, fileName);
  await writeFile(outputPath, JSON.stringify(processedTicket, null, 2), "utf8");

  return {
    ok: true,
    outputPath,
    processedTicket,
  };
};
