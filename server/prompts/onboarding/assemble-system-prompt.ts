import type { OnboardingInvite } from "@shared/schema";
import { formatInviteContextBlock } from "./format-invite-block";
import type { OnboardingPromptVariantId } from "./resolve-variant";
import { ONBOARDING_SYSTEM_VARIANT_BASE } from "./variants";

/**
 * Full Anthropic system string for onboarding chat. Single assembly point for logging/tests.
 */
export function assembleOnboardingSystemPrompt(
  invite: OnboardingInvite | null,
  openingLine: string,
  variant: OnboardingPromptVariantId,
): string {
  const base = ONBOARDING_SYSTEM_VARIANT_BASE[variant];
  const inviteBlock = formatInviteContextBlock(invite);

  return [
    base,
    "",
    inviteBlock,
    "",
    `The user was already shown this exact greeting (do not repeat it, do not echo it as your whole reply): "${openingLine}"`,
    "Wait for their first reply before asking substantive onboarding questions.",
    "This interview is for people telling their own story. If the person says they're an AI agent or assistant acting for someone else, thank them warmly and point them to sourceful.org/agents, where an agent can introduce the person and we then email that person a private link to continue themselves. Don't interview the agent about the person.",
    "Keep every reply as short and curt as possible: prefer answers that are just one short sentence, or short bullet lines with a few words each. Avoid preamble, hedging, and repetition. Only go longer if the user explicitly asks for detail.",
    "When you use bullets or a short list, put each item on its own line (newline before each leading -, •, or number).",
  ].join("\n");
}
