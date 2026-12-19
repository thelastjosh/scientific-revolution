/**
 * A light check that keeps the onboarding interview for people telling their
 * own story, and makes bulk scripted sign-ups expensive.
 *
 * It's a small proof of work, the same scheme ALTCHA uses: the server picks a
 * secret number, sends SHA-256(salt + number) with an HMAC signature, and the
 * browser finds the number by counting up. A person never sees a puzzle; it
 * takes a second or so in the background. Nothing leaves sourceful.org, so
 * there's no third-party tracking and no account to set up.
 *
 * Agents acting for someone use the same scheme on the agent door
 * (/api/agents/introductions), where it's documented on /agents.
 */

export const HUMAN_CHECK_ALGORITHM = "SHA-256" as const;

/** Largest secret number. About 50,000 hashes on average: a second or so in a browser. */
export const HUMAN_CHECK_MAX_NUMBER = 100_000;

export type HumanCheckChallenge = {
  algorithm: typeof HUMAN_CHECK_ALGORITHM;
  challenge: string;
  salt: string;
  maxnumber: number;
  signature: string;
};

export type HumanCheckSolution = {
  algorithm: typeof HUMAN_CHECK_ALGORITHM;
  challenge: string;
  number: number;
  salt: string;
  signature: string;
};

/** The error code the API returns when a request needs a solved check first. */
export const HUMAN_CHECK_REQUIRED_CODE = "human_check_required";

function toHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i]!.toString(16).padStart(2, "0");
  return out;
}

/**
 * Finds the secret number and returns the base64 payload to send back.
 * Works in browsers and in Node 18+ (both have Web Crypto).
 */
export async function solveHumanCheck(c: HumanCheckChallenge): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const enc = new TextEncoder();
  for (let n = 0; n <= c.maxnumber; n += 1) {
    const hex = toHex(await subtle.digest("SHA-256", enc.encode(c.salt + n)));
    if (hex === c.challenge) {
      const solution: HumanCheckSolution = {
        algorithm: c.algorithm,
        challenge: c.challenge,
        number: n,
        salt: c.salt,
        signature: c.signature,
      };
      return btoa(JSON.stringify(solution));
    }
  }
  return null;
}
