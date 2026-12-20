export const MAX_DM_ATTACHMENT_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 5000;

export function isSupportedCvFilename(filename: string | undefined | null): boolean {
  return Boolean(filename && /\.(pdf|docx)$/i.test(filename.trim()));
}

/**
 * Safely stream an external attachment with strict HTTPS origin allowlist,
 * disabled redirects, timeout, and hard streamed byte cap.
 */
export async function downloadSafeAttachment(
  input: {
    url: string;
    allowedOrigins: readonly string[];
    maxBytes?: number;
    timeoutMs?: number;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer | null> {
  const maxBytes = input.maxBytes ?? MAX_DM_ATTACHMENT_BYTES;
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (!input.allowedOrigins.includes(parsed.origin)) return null;

  try {
    const response = await fetchImpl(parsed.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    // Reject redirects and non-2xx responses.
    if (response.status >= 300 && response.status < 400) return null;
    if (!response.ok || !response.body) return null;

    const declaredLength = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body.cancel().catch(() => {});
      return null;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    if (bytes === 0) return null;
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}
