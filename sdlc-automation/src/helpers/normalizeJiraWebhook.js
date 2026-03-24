const extractLinksFromText = (value) => {
  if (typeof value !== "string") {
    return [];
  }

  const matches = value.match(/https?:\/\/[^\s)]+/g);
  return matches ? [...new Set(matches)] : [];
};

const mapStatusBucket = (statusCategoryName = "") => {
  const value = String(statusCategoryName).toLowerCase();
  if (value.includes("done")) return "done";
  if (value.includes("progress") || value.includes("indeterminate")) return "in_progress";
  return "todo";
};

export const normalizeJiraWebhook = async (payload) => {
  const issue = payload?.issue;
  const fields = issue?.fields || {};

  if (!payload?.webhookEvent || !issue?.id || !issue?.key) {
    return {
      ok: false,
      statusCode: 400,
      error: "invalid_payload",
      message: "Expected webhookEvent, issue.id and issue.key",
    };
  }

  const workflowStatusName = fields.status?.name || "";
  if (workflowStatusName !== "Automate") {
    return {
      ok: true,
      ignored: true,
      reason: "status_not_automate",
      currentStatus: workflowStatusName,
      ticketKey: issue?.key || "",
    };
  }

  const attachments = Array.isArray(fields.attachment)
    ? fields.attachment.map((item) => ({
        id: item?.id || "",
        filename: item?.filename || "",
        mimeType: item?.mimeType || "",
        size: item?.size || 0,
        content: item?.content || "",
      }))
    : [];

  const issueLinks = Array.isArray(fields.issuelinks)
    ? fields.issuelinks.map((link) => ({
        id: link?.id || "",
        type: link?.type?.name || "",
        inwardIssueKey: link?.inwardIssue?.key || "",
        outwardIssueKey: link?.outwardIssue?.key || "",
        inwardIssueUrl: link?.inwardIssue?.self || "",
        outwardIssueUrl: link?.outwardIssue?.self || "",
      }))
    : [];

  const description = typeof fields.description === "string" ? fields.description : "";
  const statusCategoryName = fields.statusCategory?.name || fields.status?.statusCategory?.name || "";

  return {
    ok: true,
    normalizedTicket: {
      timestamp: payload?.timestamp || Date.now(),
      eventType: String(payload.webhookEvent),
      ticket: {
        id: String(issue.id),
        key: String(issue.key),
        url: issue?.self || "",
      },
      fields: {
        issueType: {
          id: fields.issuetype?.id || "",
          name: fields.issuetype?.name || "",
        },
        project: {
          id: fields.project?.id || "",
          key: fields.project?.key || "",
          name: fields.project?.name || "",
          url: fields.project?.self || "",
        },
        summary: fields.summary || "",
        description,
        statusCategory: {
          id: fields.statusCategory?.id || fields.status?.statusCategory?.id || "",
          key: fields.statusCategory?.key || fields.status?.statusCategory?.key || "",
          name: statusCategoryName,
        },
        status: {
          id: fields.status?.id || "",
          name: fields.status?.name || "",
          bucket: mapStatusBucket(statusCategoryName),
        },
        created: fields.created || "",
        priority: fields.priority?.name || "",
        labels: Array.isArray(fields.labels) ? fields.labels : [],
        progress: fields.progress || fields.aggregateprogress || {},
        subtasks: Array.isArray(fields.subtasks)
          ? fields.subtasks.map((task) => ({
              id: task?.id || "",
              key: task?.key || "",
              summary: task?.fields?.summary || "",
              status: task?.fields?.status?.name || "",
            }))
          : [],
        attachments,
        issueLinks,
        links: {
          descriptionLinks: extractLinksFromText(description),
          issueSelf: issue?.self || "",
        },
      },
      actor: {
        accountId: payload?.user?.accountId || "",
        displayName: payload?.user?.displayName || "",
      },
      receivedAt: new Date().toISOString(),
    },
  };
};
