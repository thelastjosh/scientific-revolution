import Anthropic, { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { ForThePerson } from "./errors";

/** Two tries have to fit in the 60 seconds a request may take on Vercel, or people get no message at all. */
type Patience = { tries: number; msPerTry: number };
const PATIENCE: Patience = { tries: 2, msPerTry: 25_000 };
const PAUSE_MS = 500;

/** A reason in our own words, so it's safe to log. */
class NoAnswer extends Error {}
class TooSlow extends NoAnswer {}

/**
 * Why the model didn't answer, for the server log. The provider's own text stays out,
 * because it can repeat what the person wrote. The request id finds the rest in their console.
 */
export function logModelFailure(where: string, e: unknown): void {
  let reason = "unexpected failure";
  if (e instanceof NoAnswer) reason = e.message;
  else if (e instanceof APIConnectionError) reason = "connection failed";
  else if (e instanceof APIError) {
    reason = [
      e.status,
      e.type,
      /credit balance/i.test(e.message) && "out of credit",
      e.requestID,
    ].filter(Boolean).join(" ");
  }
  console.error(`[${where}] no answer from the model: ${reason}`);
}

function mayPass(e: unknown): boolean {
  if (e instanceof TooSlow || e instanceof APIConnectionError) return true;
  return e instanceof APIError && (e.status === 408 || e.status === 429 || Number(e.status) >= 500);
}

/** Ask the model for its next message, as text. */
export async function askModel(params: MessageCreateParamsNonStreaming, patience = PATIENCE): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new NoAnswer("ANTHROPIC_API_KEY is not configured");
  // We retry ourselves: the client waits as long as the provider asks before a retry, with no limit.
  const client = new Anthropic({ apiKey, maxRetries: 0 });
  for (let left = patience.tries - 1; ; left--) {
    // Covers the whole try, reading the answer included.
    const signal = AbortSignal.timeout(patience.msPerTry);
    try {
      const response = await client.messages.create(params, { signal });
      const block = response.content.find((b) => b.type === "text");
      const text = block?.type === "text" ? block.text.trim() : "";
      if (!text) throw new NoAnswer("the answer had no text");
      return text;
    } catch (thrown) {
      const e = signal.aborted ? new TooSlow("it took too long") : thrown;
      if (left <= 0 || !mayPass(e)) throw e;
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
}

/** The same, for a conversation: if the model can't answer, the log gets the reason and the person gets `sorry`. */
export async function modelReply(
  where: string,
  sorry: string,
  params: MessageCreateParamsNonStreaming,
  patience?: Patience,
): Promise<string> {
  try {
    return await askModel(params, patience);
  } catch (e) {
    logModelFailure(where, e);
    throw new ForThePerson(sorry);
  }
}
