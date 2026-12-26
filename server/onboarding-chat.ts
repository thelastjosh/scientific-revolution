import { shouldShowInChatProfilePreview } from "@shared/onboarding-interview-end";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import type { OnboardingInvite } from "@shared/schema";
import {
  EDIT_PROFILE_AGENT_REPLY,
  isHomeOpeningMessageVariant,
  isUserEditProfileMessage,
  isUserSrKnowMoreMessage,
  isUserWhatIsScientificRevolutionMessage,
  PROFILE_TEXT_LINE,
  srKnowMoreReplyPlain,
} from "@shared/onboarding-opening";
import { FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";
import { modelReply } from "./model-reply";
import { openingMessageFromInvite } from "./onboarding-invite-service";
import {
  assembleOnboardingSystemPrompt,
  resolveOnboardingPromptVariant,
} from "./prompts/onboarding";

const DEFAULT_MODEL = "claude-sonnet-4-6";

export function getAnthropicModel(): string {
  return process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL;
}

const INTERVIEW_SORRY =
  "Sorry, we can't reply just now. The problem is on our side, not with anything you wrote. Your message is back in the box, so please try sending it again in a few minutes.";

export type ChatTurn = { role: "user" | "assistant"; content: string };

/**
 * Strip leading assistant-only content (deterministic opening) so Anthropic
 * messages start with a user turn as required.
 */
export function toAnthropicMessages(
  messages: ChatTurn[],
): MessageParam[] {
  let i = 0;
  while (i < messages.length && messages[i].role === "assistant") {
    i++;
  }
  const out: MessageParam[] = [];
  for (; i < messages.length; i++) {
    const m = messages[i];
    const content = m.content?.trim() ?? "";
    if (!content) continue;
    if (m.role === "user") {
      out.push({ role: "user", content });
    } else {
      out.push({ role: "assistant", content });
    }
  }
  return out;
}

/**
 * On the page, the reply that ends the interview brings the text for their profile along, so it takes no call of its
 * own. client/src/features/onboarding/about-you.ts takes it out.
 */
const WRITE_PROFILE_TEXT = [
  `Once you know what they do or can do, and what they'd like to help with, end one reply with a text about them for their profile. First write the line "${PROFILE_TEXT_LINE}", exactly like that and in English whatever language you speak. The text goes below it, and nothing after it.`,
  "The page takes the text out of your reply and puts it in a box. There they can change it, and say yes or no to it. It only goes on their profile after a yes, so never say that it's there or that you'll change it.",
  "Write it in their language and as \"I\", with their own words where you can, in at most 120 words. It can be longer than your other replies.",
  "Only put in what they said about themselves in this conversation: what they do and have done, what they can do, what they care about, and how they'd like to help. Don't add, guess or praise. Leave out health, family, other people, contact details and links, and anything that you brought up yourself.",
  "Do this once. Do it again only if they ask you for another text.",
].join("\n");

/**
 * Notes that someone else wrote about them must not end up in a text that says "I". So whoever came with notes starts
 * from their own answers instead. The fellowship's description is about the fellowship, and the same for everyone.
 */
function cameWithNotes(invite: OnboardingInvite | null): boolean {
  if (!invite || invite.token === FELLOWSHIP_INVITE.token) return false;
  return Boolean(invite.description?.trim() || invite.researchSummary?.trim());
}

export function hasUserMessage(messages: ChatTurn[]): boolean {
  return messages.some((m) => m.role === "user" && (m.content?.trim() ?? ""));
}

export async function completeOnboardingReply(
  invite: OnboardingInvite | null,
  messages: ChatTurn[],
  entryOpeningLine?: string | null,
  directInterview = false,
  /** The invite they came with, also when it has stopped working since: earlier replies can hold its notes. */
  cameWith: OnboardingInvite | null = invite,
): Promise<string> {
  if (!hasUserMessage(messages)) {
    const err = new Error("At least one user message is required");
    (err as { status?: number }).status = 400;
    throw err;
  }

  let lastUser: ChatTurn | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === "user" && (m.content?.trim() ?? "")) {
      lastUser = m;
      break;
    }
  }
  if (lastUser && isUserEditProfileMessage(lastUser.content)) {
    return EDIT_PROFILE_AGENT_REPLY;
  }
  if (lastUser && isUserWhatIsScientificRevolutionMessage(lastUser.content)) {
    return srKnowMoreReplyPlain();
  }
  if (lastUser && isUserSrKnowMoreMessage(lastUser.content)) {
    return srKnowMoreReplyPlain();
  }

  const openingLine =
    entryOpeningLine && isHomeOpeningMessageVariant(entryOpeningLine)
      ? entryOpeningLine
      : openingMessageFromInvite(invite);
  const variant = resolveOnboardingPromptVariant();
  const system = assembleOnboardingSystemPrompt(invite, openingLine, variant, directInterview ? "messages" : "page");
  const anthropicMessages = toAnthropicMessages(messages);

  if (anthropicMessages.length === 0) {
    const err = new Error("No messages to send to the model");
    (err as { status?: number }).status = 400;
    throw err;
  }

  const last = anthropicMessages[anthropicMessages.length - 1];
  if (last.role !== "user") {
    const err = new Error("Last message must be from the user");
    (err as { status?: number }).status = 400;
    throw err;
  }

  return modelReply(
    "interview",
    INTERVIEW_SORRY,
    {
      model: getAnthropicModel(),
      max_tokens: 640,
      system: directInterview
        ? system + "\nAsk one question at a time. Once you understand their story, interests and how they want to help, end with a short profile summary starting with ‘Profile summary’. The host handles sign-up and links."
        : cameWithNotes(cameWith)
          ? system
          : `${system}\n\n${WRITE_PROFILE_TEXT}`,
      messages: anthropicMessages,
    },
    directInterview ? { tries: 1, msPerTry: 18_000 } : undefined,
  );
}

/** Messaging channels supply the conversation and handle delivery and sign-up themselves. */
export async function advanceInterview(
  invite: OnboardingInvite | null,
  messages: ChatTurn[],
  complete = completeOnboardingReply,
) {
  const reply = await complete(invite, messages, null, true);
  const answers = messages.filter(m => m.role === "user").map(m => ({ text: m.content }));
  return { reply, ready: shouldShowInChatProfilePreview(reply, answers) };
}
