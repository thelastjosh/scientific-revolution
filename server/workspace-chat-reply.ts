import { modelReply } from "./model-reply";
import { getAnthropicModel, toAnthropicMessages } from "./onboarding-chat";
import { assembleWorkspaceSystemPrompt } from "./prompts/workspace";

const MAX_HISTORY_TURNS = 48;

const WORKSPACE_SORRY =
  "Sorry, we can't reply just now. The problem is on our side, not with anything you wrote. Your message is still in the box, so please try again in a few minutes.";

type ChatTurn = { role: "user" | "assistant"; content: string };

export async function completeWorkspaceReply(
  messages: ChatTurn[],
  context: {
    userName: string;
    activeIntent?: string | null;
    taskTitles: string[];
  },
): Promise<string> {
  const recent = messages.slice(-MAX_HISTORY_TURNS);
  const anthropicMessages = toAnthropicMessages(recent);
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

  return modelReply("workspace", WORKSPACE_SORRY, {
    model: getAnthropicModel(),
    max_tokens: 800,
    system: assembleWorkspaceSystemPrompt(context),
    messages: anthropicMessages,
  });
}
