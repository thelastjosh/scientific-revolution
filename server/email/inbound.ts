import { randomBytes } from "node:crypto";
import { mayWrite } from "../db";
import { advanceInterview } from "../onboarding-chat";
import { applyInboundTaskEmailReply, findRouteTokenInRecipients } from "./apply-inbound-task-email";
import { interviewStore } from "./interview-store";
import { cvSummary, firstCv, interviewConfig, interviewRoute, newText, replyAddress, replyHeaders, type Inbound } from "./interview-message";
import { sendAppEmail } from "./send-app-email";

const services = { task: applyInboundTaskEmailReply, store: interviewStore, advance: advanceInterview, send: sendAppEmail };
const ignored = { routed: false };

export async function routeInbound(input: Inbound, deps = services) {
  if (!mayWrite()) return ignored;
  // Task addresses own the entire delivery, even if the token expired or another inbox was copied.
  if (findRouteTokenInRecipients(input.recipientAddresses)) return deps.task(input);
  const config = interviewConfig();
  if (!config || !input.externalEmailId) return ignored;
  const route = interviewRoute(input, config);
  const headers = replyHeaders(input);
  if (!route || !headers) return ignored;
  const text = newText(input);
  const file = firstCv(input.attachments);
  if (!text && !file) return ignored;
  const content = text || "I attached my CV.";

  const turn = await deps.store.claim(route, input.provider + ":" + input.externalEmailId, content, config.cap);
  if (!turn) return ignored;
  const { id, messages, invite, eventId } = turn;
  if (file) {
    const cv = await cvSummary(file);
    messages[messages.length - 1].content += cv ? "\n\nCV excerpt:\n" + cv : "\n\n[CV unreadable]";
  }
  const atLimit = messages.filter(m => m.role === "user").length >= config.cap;
  let reply: string;
  let ready: boolean;
  try {
    ({ reply, ready } = await deps.advance(invite, messages));
  } catch {
    reply = "Thanks for writing. We saved your note, but the interviewer is unavailable just now.";
    ready = true;
  }
  const resumeToken = ready || atLimit ? randomBytes(32).toString("hex") : null;
  messages.push({ role: "assistant", content: reply });
  if (!await deps.store.finish(id, messages, resumeToken)) return ignored;

  const query = invite ? "?invite=" + encodeURIComponent(invite.token) : "";
  const link = resumeToken ? config.base + "/" + query + "#resume=" + resumeToken : null;
  const handoff = "Finish on Sourceful within seven days";
  const body = link ? reply + "\n\n" + handoff + ": " + link : reply;
  const html = reply.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
  const subject = input.subject?.replace(/[\r\n]/g, " ").trim().replace(/^(re:\s*)+/i, "") || "Sourceful";
  const result = await deps.send({
    to: route.sender, subject: "Re: " + subject.slice(0, 240), headers,
    replyTo: replyAddress(config, route.sender, id),
    text: body, html: html + (link ? '<p><a href="' + link + '">' + handoff + '</a></p>' : ""),
  }).catch(() => ({ ok: false }));
  await deps.store.sent(eventId, result.ok);
  if (!result.ok) console.warn("[interview] reply delivery failed");
  return { routed: true };
}
