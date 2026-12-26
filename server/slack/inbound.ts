import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Express } from "express";
import { z } from "zod";
import { slackAdapter } from "../connectors/adapters/slack-adapter";
import { mayWrite } from "../db";
import { advanceInterview } from "../onboarding-chat";
import { extractCvText } from "../onboarding-cv-service";
import { resumeSlackInterview, slackStore } from "./interview-store";

function slackConfig() {
  const secret = process.env.SLACK_SIGNING_SECRET?.trim();
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  const base = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  const cap = Number(process.env.SLACK_ONBOARDING_MAX_TURNS);
  if (process.env.SLACK_ONBOARDING_ENABLED !== "true" || !secret || !token ||
      !base || !/^https:\/\/[\w.-]+(:\d+)?$/.test(base) || !URL.canParse(base)) return;
  return { secret, token, base, cap: Number.isInteger(cap) && cap >= 1 && cap <= 30 ? cap : 10 };
}

export function resumeSlack(token: string, inviteToken: string | null) {
  if (slackConfig()) return resumeSlackInterview(token, inviteToken);
}

function verified(raw: unknown, timestamp: string, signature: string, secret: string) {
  if (!Buffer.isBuffer(raw) || !/^\d+$/.test(timestamp) || !/^v0=[a-f0-9]{64}$/.test(signature) ||
      Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update("v0:" + timestamp + ":").update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(3), "hex"));
}

const fileSchema = z.object({
  name: z.string().optional(), size: z.number().optional(),
  url_private_download: z.string().optional(), url_private: z.string().optional(),
});
const dm = z.object({
  type: z.literal("event_callback"),
  team_id: z.string().regex(/^T[A-Z0-9]+$/),
  event_id: z.string().min(1),
  event: z.object({
    type: z.literal("message"), channel_type: z.literal("im"),
    channel: z.string().regex(/^D[A-Z0-9]+$/), user: z.string().regex(/^[UW][A-Z0-9]+$/),
    bot_id: z.never().optional(), app_id: z.never().optional(), bot_profile: z.never().optional(),
    subtype: z.literal("file_share").optional(), text: z.string().optional(),
    files: z.array(fileSchema).optional(),
  }),
});

const maxBytes = 4 * 1024 * 1024;

export async function downloadCv(file: z.infer<typeof fileSchema>, token: string) {
  if (!file.name || !/\.(pdf|docx)$/i.test(file.name) || (file.size ?? 0) > maxBytes) return;
  try {
    const url = new URL(file.url_private_download || file.url_private || "");
    if (url.protocol !== "https:" || url.host !== "files.slack.com" || url.username || url.password) return;
    const response = await fetch(url, {
      redirect: "manual", signal: AbortSignal.timeout(5000), headers: { Authorization: "Bearer " + token },
    });
    if (!response.ok || !response.body) return;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
    const cv = await extractCvText({
      filename: file.name, mimeType: "", contentBase64: Buffer.concat(chunks).toString("base64"),
    });
    return cv.summary;
  } catch {
    return;
  }
}

const services = { store: slackStore, advance: advanceInterview, send: slackAdapter.sendText };

function plainText(text: string) {
  // Unwrap links first so literal angle brackets from the writer stay literal.
  return text
    .replace(/<((?:https?:\/\/|mailto:)[^<>|\s]+)(?:\|([^<>\n]*))?>/gi, (_, link: string, label?: string) => {
      const target = link.replace(/^mailto:/i, "");
      if (!label || label === target) return target;
      if (label === target.replace(/^https?:\/\//i, "")) return label;
      return label + " (" + target + ")";
    })
    .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

async function interview(input: z.infer<typeof dm>, config: NonNullable<ReturnType<typeof slackConfig>>, deps: typeof services) {
  const { event, event_id: eventId, team_id: team } = input;
  const text = plainText(event.text ?? "").trim().slice(0, 8000);
  const file = event.files?.find(f => /\.(pdf|docx)$/i.test(f.name ?? ""));
  if (!text && !file) return;

  // The same event_id can arrive while the first request is still running.
  // A retry without a committed claim is safe to handle, regardless of retry number.
  const turn = await deps.store.claim(eventId, team + ":" + event.user, text || "I attached my CV.", config.cap);
  if (!turn) return;
  const { id, messages, invite } = turn;
  if (file) {
    const cv = await downloadCv(file, config.token);
    messages[messages.length - 1].content += cv ? "\n\nCV excerpt:\n" + cv : "\n\n[CV unreadable]";
  }

  const atLimit = messages.filter(m => m.role === "user").length >= config.cap;
  const { reply, ready } = await deps.advance(invite, messages).catch(() => ({
    reply: "Thanks for writing. We saved your message, but the interviewer is unavailable right now.", ready: true,
  }));
  const token = ready || atLimit ? "slack-" + randomBytes(32).toString("hex") : null;
  messages.push({ role: "assistant", content: reply });
  if (!await deps.store.finish(id, messages, token)) return;

  const query = invite ? "?invite=" + encodeURIComponent(invite.token) : "";
  const link = token ? "\n\nFinish signing up within seven days. Keep this link private.\n" +
    config.base + "/" + query + "#resume=" + token : "";
  const result = await deps.send({ address: event.channel, text: reply.slice(0, 4000 - link.length) + link });
  await deps.store.sent(eventId, result.ok);
  if (!result.ok) console.warn("[slack] reply delivery failed");
}

export function registerSlackWebhook(app: Express, deps = services) {
  app.post(["/api/webhooks/slack/events", "/internal/webhooks/slack/events"], async (req, res) => {
    const config = slackConfig();
    if (!config || !mayWrite()) return res.sendStatus(404);
    if (!verified(req.rawBody, req.get("X-Slack-Request-Timestamp") ?? "", req.get("X-Slack-Signature") ?? "", config.secret)) {
      return res.sendStatus(401);
    }
    if (req.body?.type === "url_verification" && typeof req.body.challenge === "string") {
      return res.json({ challenge: req.body.challenge });
    }
    const parsed = dm.safeParse(req.body);
    if (parsed.success) await interview(parsed.data, config, deps);
    res.sendStatus(200);
  });
}
