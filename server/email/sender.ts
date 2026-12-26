const LONGEST_FROM = 2000;

/** The one address a From line names, in lower case. Undefined when it names none, more than one, or goes on and on. */
export function senderAddress(from: string): string | undefined {
  if (from.length > LONGEST_FROM) return;
  const found = from.toLowerCase().match(/[^\s<>()\[\],;:"@]+@[^\s<>()\[\],;:"@]+/g) ?? [];
  // An @ we can't place could be another address, written in a way we don't read.
  if (found.length !== from.split("@").length - 1) return;
  return new Set(found).size === 1 ? found[0] : undefined;
}

/**
 * Resend gives `from` as a bare address, and the whole From line under `headers`.
 * True when that line names the same one address.
 */
export function fromLineMatches(from: string, headers: Record<string, unknown> | null | undefined): boolean {
  const address = senderAddress(from);
  const lines = Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() === "from");
  return Boolean(address) && lines.length > 0 &&
    lines.every(([, line]) => typeof line === "string" && senderAddress(line) === address);
}

type Results = Record<string, unknown> | null | undefined;

/**
 * Resend's own checks (`authentication` on a received email). Its SPF result is about the envelope,
 * which can name another domain than the From line, so that one alone doesn't count.
 * https://resend.com/docs/api-reference/emails/retrieve-received-email
 */
export function resendConfirms(results: Results): boolean {
  return results?.dkim === "pass" || results?.dmarc === "pass";
}

/**
 * AgentMail's own checks (`authentication_results` on a message). It leaves out an SPF result for
 * another domain than the sender's, and says which domain signed the message.
 * https://docs.agentmail.to/knowledge-base/inbound-emails-missing
 */
export function agentMailConfirms(results: Results, from: string): boolean {
  if (results?.spf === "pass" || results?.dmarc === "pass") return true;
  const domain = senderAddress(from)?.split("@")[1];
  const signer = String(results?.dkim_domain ?? "").toLowerCase();
  if (results?.dkim !== "pass" || !domain || !signer) return false;
  return signer === domain || signer.endsWith(`.${domain}`) || domain.endsWith(`.${signer}`);
}
