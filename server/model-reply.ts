import Anthropic, { APIError, type ClientOptions } from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";

/** Two tries have to fit in the 60 seconds a request may take on Vercel, or people get no message at all. */
const WITHIN_ONE_REQUEST: ClientOptions = { timeout: 25_000, maxRetries: 1 };

/** Why the model didn't answer, for the server log. Leaves out what the person wrote. */
export function logModelFailure(where: string, e: unknown): void {
  const reason = e instanceof Error ? e.message : String(e);
  const requestId = e instanceof APIError && e.requestID ? ` (${e.requestID})` : "";
  console.error(`[${where}] no answer from the model: ${reason}${requestId}`);
}

/**
 * Ask the model for its next message. If it can't answer, for any reason, the log gets the
 * detail and the person gets `sorry`, because routes show an error's message as it is.
 */
export async function modelReply(
  where: string,
  sorry: string,
  params: MessageCreateParamsNonStreaming,
  options: ClientOptions = {},
): Promise<string> {
  try {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not configured");
    const client = new Anthropic({ apiKey, ...WITHIN_ONE_REQUEST, ...options });
    const response = await client.messages.create(params);
    const block = response.content.find((b) => b.type === "text");
    const text = block?.type === "text" ? block.text.trim() : "";
    if (!text) throw new Error("the answer had no text");
    return text;
  } catch (e) {
    logModelFailure(where, e);
    throw Object.assign(new Error(sorry), { status: 503 });
  }
}
