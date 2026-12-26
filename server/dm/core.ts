import { randomBytes } from "node:crypto";
import { advanceInterview } from "../onboarding-chat";
import { extractCvText } from "../onboarding-cv-service";
import { claimTurn, finishTurn, markDelivery, type InboundDm } from "./store";

type InterviewMessage = InboundDm & {
  attachment?: { filename: string; download: () => Promise<Buffer | null> };
  appBaseUrl: string;
  send: (text: string) => Promise<{ ok: boolean }>;
};

export async function processInboundDm(input: InterviewMessage) {
  const turn = await claimTurn(input);
  if (!turn) return;

  let note = "";
  if (input.attachment && !turn.cvExcerpt) {
    try {
      const buffer = await input.attachment.download();
      if (!buffer) throw new Error("Download failed");
      const { summary } = await extractCvText({
        filename: input.attachment.filename, mimeType: "", contentBase64: buffer.toString("base64"),
      });
      turn.cvExcerpt = summary;
      turn.messages[turn.messages.length - 1].content += "\n\nCV excerpt:\n" + summary;
    } catch {
      turn.messages[turn.messages.length - 1].content += "\n\n[CV unreadable]";
      note = "I couldn’t read that CV. Please send a PDF or DOCX up to 4 MiB, or share the highlights in a message.\n\n";
    }
  }

  const max = Number(process.env.DM_ONBOARDING_MAX_TURNS);
  const limit = Number.isInteger(max) && max >= 1 && max <= 30 ? max : 10;
  let reply: string;
  let handoff: boolean;
  try {
    const answer = await advanceInterview(turn.invite, turn.messages);
    reply = answer.reply;
    handoff = answer.ready || turn.turnCount >= limit;
    turn.messages.push({ role: "assistant", content: reply });
  } catch {
    // Keep the apology out of the transcript when the person picks up on the web.
    reply = "Thanks for writing. We saved your note, but the interviewer is unavailable right now.";
    handoff = true;
  }

  const token = handoff ? randomBytes(32).toString("hex") : null;
  if (!await finishTurn(turn, token)) return;
  const query = turn.invite ? "?invite=" + encodeURIComponent(turn.invite.token) : "";
  const suffix = token
    ? `\n\nFinish on Sourceful within seven days. Keep this link private.\n${input.appBaseUrl}/${query}#resume=${token}`
    : "";
  // Keep the link intact even when a long reply reaches Telegram's message limit.
  const sent = await input.send((note + reply).slice(0, 4096 - suffix.length) + suffix);
  await markDelivery(turn.eventId, sent.ok);
}
