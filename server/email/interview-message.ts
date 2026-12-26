import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { extractCvText } from "../onboarding-cv-service";
import { parseMailbox, type applyInboundTaskEmailReply } from "./apply-inbound-task-email";
import { getOutboundFromEmail } from "./from-address";

type Attachment = {
  filename?: string | null;
  size: number;
  downloadUrl: () => Promise<string | undefined>;
};

export type Inbound = Parameters<typeof applyInboundTaskEmailReply>[0] & {
  headers?: Record<string, string> | null;
  attachments?: Attachment[];
  inboxId?: string;
};

export function interviewConfig({ warnIfDisabled = false } = {}) {
  const inbox = process.env.ONBOARDING_EMAIL_INBOX?.trim().toLowerCase() ?? "";
  const secret = process.env.ONBOARDING_EMAIL_SECRET?.trim() ?? "";
  const base = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "") ?? "";
  const cap = Number(process.env.ONBOARDING_EMAIL_MAX_TURNS);
  const problems: string[] = [];
  // Leave room for +, the thread id and its signature in a 64-byte local part.
  if (!inbox) problems.push("ONBOARDING_EMAIL_INBOX is missing");
  else if (inbox.split("@")[0].length > 11) problems.push("ONBOARDING_EMAIL_INBOX has more than 11 characters before @");
  else if (!/^[a-z0-9._-]+@/.test(inbox) || !z.string().email().safeParse(inbox).success) {
    problems.push("ONBOARDING_EMAIL_INBOX needs a valid email address without a plus tag");
  }
  if (secret.length < 32) problems.push("ONBOARDING_EMAIL_SECRET needs at least 32 characters");
  if (!/^https:\/\/[\w.-]+(:\d+)?$/.test(base)) problems.push("APP_BASE_URL needs an HTTPS origin without a path");
  if (problems.length) {
    if (warnIfDisabled && Object.keys(process.env).some(key => key.startsWith("ONBOARDING_EMAIL_"))) {
      console.warn(`[interview] Email interviews are disabled. ${problems.join(". ")}.`);
    }
    return null;
  }
  return { inbox, secret, base, cap: Number.isInteger(cap) && cap > 0 && cap <= 30 ? cap : 10 };
}

type Config = NonNullable<ReturnType<typeof interviewConfig>>;

export function replyAddress(config: Config, sender: string, id: string) {
  const tag = createHmac("sha256", config.secret).update(id + ":" + sender).digest("hex").slice(0, 32);
  return config.inbox.replace("@", "+" + id + tag + "@");
}

const mailbox = (value: string) => parseMailbox(value).toLowerCase();
const baseAddress = (value: string) => mailbox(value).replace(/\+[^@]*@/, "@");

export function interviewRoute(input: Inbound, config: Config) {
  if (/[<>]/.test(input.from) && !/^[^<>]*<[^<>]+>\s*$/.test(input.from)) return;
  const sender = mailbox(input.from);
  if (!z.string().email().safeParse(sender).success || input.recipientAddresses.length !== 1) return;
  const own = [config.inbox, input.inboxId, process.env.AGENTMAIL_INBOX_ID, process.env.EMAIL_FROM, getOutboundFromEmail()];
  if (own.some(addr => addr && baseAddress(addr) === baseAddress(sender))) return;
  if (/^(mailer-daemon|postmaster|no[-_.]?reply|do[-_.]?not[-_.]?reply)(?:[+._@-])/i.test(sender)) return;
  // Missing provider headers mean we cannot safely rule out automatic mail.
  if (!input.headers || !Object.keys(input.headers).length) return;
  for (const [name, value] of Object.entries(input.headers)) {
    const key = name.toLowerCase();
    if (key === "auto-submitted" && value.trim().toLowerCase() !== "no") return;
    if (key === "precedence" && /^(bulk|list|junk|auto_reply)\b/i.test(value.trim())) return;
    if (key === "x-auto-response-suppress" || key === "list-id" ||
        (key === "return-path" && value.trim() === "<>")) return;
  }
  const recipient = mailbox(input.recipientAddresses[0]);
  if (recipient === config.inbox) return { sender, id: null };
  const id = recipient.match(/\+([0-9a-f]{20})[0-9a-f]{32}@/)?.[1];
  if (!id) return;
  const expected = Buffer.from(replyAddress(config, sender, id));
  const actual = Buffer.from(recipient);
  if (actual.length === expected.length && timingSafeEqual(actual, expected)) return { sender, id };
}

export function newText(input: Pick<Inbound, "bodyText" | "bodyHtml">) {
  const text = input.bodyText?.trim() || (input.bodyHtml ?? "").slice(0, 100_000)
    .split(/<blockquote\b|<div[^>]+(?:gmail_quote|divRplyFwdMsg)/i)[0]
    .replace(/<br\b[^>]*>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&");
  return text.slice(0, 16000)
    .split(/^\s*(?:>|On .{1,500}(?:\r?\n.{1,500})?wrote:\s*$|-+\s*Original Message\s*-+|From: .*@|-- $)/im)[0]
    .trim().slice(0, 8000);
}

export function replyHeaders(input: Inbound) {
  const header = (name: string) => Object.entries(input.headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1];
  const parent = header("message-id") || input.messageIdForThread;
  if (!parent || /[\r\n]/.test(parent)) return;
  const id = parent.trim().replace(/^<|>$/g, "");
  if (!/^[^<>\s@]+@[^<>\s@]+$/.test(id) || id.length > 250) return;
  const refs = (header("references") || header("in-reply-to") || "").match(/<[^<>\s]{1,250}>/g) ?? [];
  return {
    "In-Reply-To": "<" + id + ">",
    References: [...refs.slice(-8), "<" + id + ">"].join(" "),
    "Auto-Submitted": "auto-replied",
    "X-Auto-Response-Suppress": "All",
  };
}

const MAX_BYTES = 4 * 1024 * 1024;

export function firstCv(files: Attachment[] = []) {
  return files.find(f => f.size > 0 && f.size <= MAX_BYTES && /\.(pdf|docx)$/i.test(f.filename ?? ""));
}

export async function cvSummary(file: Attachment) {
  if (!file.filename) return;
  try {
    const url = await file.downloadUrl();
    if (!url?.startsWith("https://")) return;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!response.ok || !response.body) return;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
    const cv = await extractCvText({
      filename: file.filename, mimeType: "", contentBase64: Buffer.concat(chunks).toString("base64"),
    });
    return cv.summary;
  } catch {
    // A missing or unreadable attachment shouldn't cost someone their reply.
    return;
  }
}
