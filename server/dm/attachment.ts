export const MAX_DM_ATTACHMENT_BYTES = 4 * 1024 * 1024;
const TELEGRAM_API_ORIGIN = "https://api.telegram.org";
const TELEGRAM_FILE_PATH_RE = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;

export async function downloadTelegramDocument(
  botToken: string,
  fileId: string,
): Promise<Buffer | null> {
  if (!botToken || !fileId) return null;

  try {
    const metaUrl = `${TELEGRAM_API_ORIGIN}/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`;
    const metaRes = await fetch(metaUrl, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    if (!metaRes.ok) return null;

    const meta = (await metaRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { file_path?: string; file_size?: number };
    };
    const filePath = meta.result?.file_path?.trim() ?? "";
    if (
      !meta.ok ||
      !filePath ||
      !TELEGRAM_FILE_PATH_RE.test(filePath) ||
      filePath.split("/").some((seg) => seg === "." || seg === "..")
    ) {
      return null;
    }
    if (
      typeof meta.result?.file_size === "number" &&
      meta.result.file_size > MAX_DM_ATTACHMENT_BYTES
    ) {
      return null;
    }

    const downloadUrl = `${TELEGRAM_API_ORIGIN}/file/bot${botToken}/${filePath}`;
    const response = await fetch(downloadUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !response.body) return null;

    const declaredLength = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_DM_ATTACHMENT_BYTES) {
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
      if (bytes > MAX_DM_ATTACHMENT_BYTES) {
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
