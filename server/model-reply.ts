import Anthropic, { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { ForThePerson } from "./errors";

/** Two tries have to fit in the 60 seconds a request may take on Vercel, or people get no message at all. */
type Patience = { tries: number; msPerTry: number; deadline?: number };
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

function timeLeft(msPerTry: number, deadline = Infinity): number {
  const ms = Math.min(msPerTry, Math.floor(deadline - performance.now()));
  if (ms <= 0) throw new TooSlow("it took too long");
  return ms;
}

/** Ask the model for its next message, as text. */
export async function askModel(params: MessageCreateParamsNonStreaming, patience = PATIENCE): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new NoAnswer("ANTHROPIC_API_KEY is not configured");
  // We retry ourselves: the client waits as long as the provider asks before a retry, with no limit.
  const client = new Anthropic({ apiKey, maxRetries: 0 });
  for (let left = patience.tries - 1; ; left--) {
    // Covers the whole try, reading the answer included.
    const signal = AbortSignal.timeout(timeLeft(patience.msPerTry, patience.deadline));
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

function chatBackup() {
  const endpoint = process.env.FALLBACK_MODEL_API_URL?.trim();
  const key = process.env.FALLBACK_MODEL_API_KEY?.trim();
  const model = process.env.FALLBACK_MODEL_NAME?.trim();
  if (!endpoint || !key || !model || !URL.canParse(endpoint)) return;
  const url = new URL(endpoint);
  if (url.username || url.password) return;
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "https:" || local) return { url, key, model };
}

export function warnAboutModelBackups(primary: string) {
  const problems: string[] = [];
  const alternate = process.env.ANTHROPIC_FALLBACK_MODEL?.trim();
  if (alternate !== undefined && (!alternate || alternate === primary || !process.env.ANTHROPIC_API_KEY?.trim())) {
    problems.push("ANTHROPIC_FALLBACK_MODEL needs a different model and an ANTHROPIC_API_KEY");
  }
  const settings = ["FALLBACK_MODEL_API_URL", "FALLBACK_MODEL_API_KEY", "FALLBACK_MODEL_NAME"];
  if (settings.some(name => process.env[name] !== undefined) && !chatBackup()) {
    const missing = settings.filter(name => !process.env[name]?.trim());
    problems.push(missing.length
      ? `The second provider needs ${missing.join(", ")}`
      : "FALLBACK_MODEL_API_URL needs an HTTPS endpoint without embedded credentials");
  }
  if (problems.length) console.warn(`[interview] Check the backup settings. ${problems.join(". ")}.`);
}

async function askChatCompletions(
  params: MessageCreateParamsNonStreaming,
  { url, key, model }: NonNullable<ReturnType<typeof chatBackup>>,
  ms: number,
): Promise<string> {
  const signal = AbortSignal.timeout(ms);
  try {
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model, max_tokens: params.max_tokens,
        messages: params.system ? [{ role: "system", content: params.system }, ...params.messages] : params.messages,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new NoAnswer(`fallback returned HTTP ${response.status}`);
    }
    const text = (await response.json())?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new NoAnswer("the fallback answer had no text");
    return text.trim();
  } catch (e) {
    if (signal.aborted) throw new TooSlow("the fallback took too long");
    if (e instanceof NoAnswer) throw e;
    throw new NoAnswer("couldn't read the fallback reply");
  }
}

/** Only interviews may go to a second provider. Keep the same total time for web and email as before. */
async function askInterviewer(params: MessageCreateParamsNonStreaming, patience = PATIENCE): Promise<string> {
  const alternate = process.env.ANTHROPIC_FALLBACK_MODEL?.trim();
  const useAlternate = !!alternate && alternate !== params.model && !!process.env.ANTHROPIC_API_KEY?.trim();
  const backup = chatBackup();
  if (!useAlternate && !backup) return askModel(params, patience);

  // Reserve a few seconds for each backup if a call stalls. A quick failure leaves
  // all its unused time for the next model, up to the usual per-try limit.
  const { tries, msPerTry } = patience;
  const deadline = performance.now() + tries * msPerTry + (tries - 1) * PAUSE_MS;
  const reserve = Math.min(3_000, msPerTry / 3);
  const anthropicDeadline = deadline - (backup ? reserve : 0);
  try {
    return await askModel(params, { tries, msPerTry, deadline: anthropicDeadline - (useAlternate ? reserve : 0) });
  } catch (e) {
    // A second model on the same account can't help with billing or credentials.
    const accountProblem = e instanceof APIError && (
      [401, 402, 403].includes(Number(e.status)) || /credit balance|out of credits?|insufficient credits?/i.test(e.message)
    );
    if (useAlternate && !accountProblem) {
      logModelFailure("interview", e);
      try {
        return await askModel({ ...params, model: alternate }, { tries: 1, msPerTry, deadline: anthropicDeadline });
      } catch (other) {
        e = other;
      }
    }
    if (!backup) throw e;
    logModelFailure("interview", e);
    return askChatCompletions(params, backup, timeLeft(msPerTry, deadline));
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
    const ask = where === "interview" ? askInterviewer : askModel;
    return await ask(params, patience);
  } catch (e) {
    logModelFailure(where, e);
    throw new ForThePerson(sorry);
  }
}
