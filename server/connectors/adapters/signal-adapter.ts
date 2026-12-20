import type {
  ConnectorCredentialPayload,
  PhoneNumberCredentialPayload,
  SendResult,
} from "@shared/connectors/types";
import type { networkTasks } from "@shared/schema";
import { getSignalConfig, isValidE164, isValidSignalRecipient } from "../../dm/config";
import type { CommTemplates, ConnectorAdapter } from "../types";

const SEND_TIMEOUT_MS = 10_000;

function parsePhonePayload(raw: string): PhoneNumberCredentialPayload | null {
  try {
    const parsed = JSON.parse(raw) as { phoneNumber?: unknown };
    if (typeof parsed.phoneNumber === "string") {
      const num = parsed.phoneNumber.trim();
      if (isValidE164(num)) return { phoneNumber: num };
    }
  } catch {
    const trimmed = raw.trim();
    if (isValidE164(trimmed)) return { phoneNumber: trimmed };
  }
  return null;
}

export function createSignalAdapter(fetchImpl: typeof fetch = fetch): ConnectorAdapter {
  return {
    id: "signal",

    parseCredentialRef(raw: string): ConnectorCredentialPayload | null {
      return parsePhonePayload(raw);
    },

    validateSetup(payload: unknown) {
      const p = payload as { phoneNumber?: unknown };
      const phoneNumber = typeof p?.phoneNumber === "string" ? p.phoneNumber.trim() : "";
      if (!isValidE164(phoneNumber)) {
        return {
          ok: false as const,
          message: "Signal recipient must be a valid E.164 phone number (e.g. +14155550101).",
        };
      }
      const normalized: PhoneNumberCredentialPayload = { phoneNumber };
      return { ok: true as const, normalized, address: phoneNumber };
    },

    isPlatformConfigured(): boolean {
      return getSignalConfig().outboundEnabled;
    },

    async sendText(input: { address: string; text: string }): Promise<SendResult> {
      const cfg = getSignalConfig();
      if (!cfg.bridgeUrl || !cfg.accountNumber) {
        return { ok: false, reason: "signal_not_configured" };
      }
      if (!isValidSignalRecipient(input.address)) {
        return { ok: false, reason: "signal_invalid_recipient" };
      }

      const url = `${cfg.bridgeUrl}/v2/send`;
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          redirect: "manual",
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          body: JSON.stringify({
            message: input.text.slice(0, 4096),
            number: cfg.accountNumber,
            recipients: [input.address],
          }),
        });
        if (res.status >= 300 && res.status < 400) {
          return { ok: false, reason: "signal_bridge_redirect_rejected" };
        }
        const data = (await res.json().catch(() => ({}))) as {
          timestamp?: number | string;
          error?: string;
        };
        if (!res.ok) {
          return { ok: false, reason: data.error ?? `signal_http_${res.status}` };
        }
        return { ok: true, externalId: String(data.timestamp ?? Date.now()) };
      } catch (e) {
        return { ok: false, reason: (e as Error).message ?? "signal_send_failed" };
      }
    },

    formatHandoffMessage(
      task: typeof networkTasks.$inferSelect,
      templates: CommTemplates,
    ): string {
      const lines = [
        `[Task] ${task.title}`,
        "",
        templates.firstContactEmail.openingLine,
        "",
        task.description.trim(),
        "",
        templates.firstContactEmail.replyExpectation,
        "",
        `Task ID: ${task.id}`,
      ];
      return lines.join("\n").slice(0, 4096);
    },

    formatTestMessage(): string {
      return "This is a test message from Sourceful. If you received this, your Signal connector is working.";
    },

    maskCredentialPreview(payload: ConnectorCredentialPayload): string {
      const phone = (payload as PhoneNumberCredentialPayload).phoneNumber ?? "";
      if (phone.length <= 4) return "signal ····";
      return `signal ····${phone.slice(-4)}`;
    },
  };
}

export const signalAdapter = createSignalAdapter();
