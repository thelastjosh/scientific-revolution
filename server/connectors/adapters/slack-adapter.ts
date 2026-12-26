import { z } from "zod";
import { mayWrite } from "../../db";
import type { ConnectorAdapter } from "../types";

const channelId = z.string().trim().regex(/^D[A-Z0-9]{2,31}$/);
const userId = z.string().trim().regex(/^U[A-Z0-9]{2,31}$/);
const credential = z.union([z.object({ channelId }).strict(), z.object({ userId }).strict()]);

async function slackApi(token: string, method: "conversations.open" | "chat.postMessage", body: object) {
  const response = await fetch("https://slack.com/api/" + method, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Slack request failed");
  const data = await response.json();
  if (!data.ok) throw new Error("Slack request failed");
  return data;
}

export const slackAdapter: ConnectorAdapter = {
  id: "slack",
  parseCredentialRef(raw) {
    try {
      return credential.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  },
  validateSetup(payload) {
    const parsed = credential.safeParse(payload);
    if (!parsed.success) return { ok: false, message: "Enter one Slack member ID (U…) or direct message ID (D…)." };
    const normalized = parsed.data;
    return { ok: true, normalized, address: "userId" in normalized ? normalized.userId : normalized.channelId };
  },
  maskCredentialPreview(payload) {
    const id = "userId" in payload ? payload.userId : "channelId" in payload ? payload.channelId : "";
    return "Slack ····" + (id.length > 4 ? id.slice(-4) : "");
  },
  isPlatformConfigured() {
    return mayWrite() && Boolean(process.env.SLACK_BOT_TOKEN?.trim());
  },
  async sendText({ address, text }) {
    const token = process.env.SLACK_BOT_TOKEN?.trim();
    if (!token || !mayWrite()) return { ok: false, reason: "slack_not_configured" };
    try {
      const channel = userId.safeParse(address).success
        ? (await slackApi(token, "conversations.open", { users: address })).channel?.id
        : address;
      if (!channelId.safeParse(channel).success) return { ok: false, reason: "invalid_slack_dm" };
      const result = await slackApi(token, "chat.postMessage", {
        channel,
        text: text.slice(0, 4000).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
        mrkdwn: false, unfurl_links: false, unfurl_media: false,
      });
      if (typeof result.ts === "string") return { ok: true, externalId: result.ts };
    } catch {
      // Never expose response bodies or retry an ambiguous send.
    }
    return { ok: false, reason: "slack_send_failed" };
  },
  formatHandoffMessage(task, templates) {
    return [
      "[Task] " + task.title, templates.firstContactEmail.openingLine,
      task.description.trim().slice(0, 3000), "Please reply in your Sourceful workspace.",
      "Task ID: " + task.id,
    ].join("\n\n");
  },
  formatTestMessage() {
    return "Your Slack connection is working. Sourceful will send task handoffs here.";
  },
};
