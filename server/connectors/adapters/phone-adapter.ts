import type {
  ConnectorCredentialPayload,
  PhoneNumberCredentialPayload,
  SendResult,
} from "@shared/connectors/types";
import type { networkTasks } from "@shared/schema";
import { getTwilioConfig, isValidE164 } from "../../dm/config";
import type { CommTemplates, ConnectorAdapter } from "../types";

const SEND_TIMEOUT_MS = 10_000;
const MAX_SMS_CHARS = 1500;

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

export function createPhoneAdapter(fetchImpl: typeof fetch = fetch): ConnectorAdapter {
  return {
    id: "phone",

    parseCredentialRef(raw: string): ConnectorCredentialPayload | null {
      return parsePhonePayload(raw);
    },

    validateSetup(payload: unknown) {
      const p = payload as { phoneNumber?: unknown };
      const phoneNumber = typeof p?.phoneNumber === "string" ? p.phoneNumber.trim() : "";
      if (!isValidE164(phoneNumber)) {
        return {
          ok: false as const,
          message: "Phone number must be a valid E.164 number (e.g. +14155550101).",
        };
      }
      const normalized: PhoneNumberCredentialPayload = { phoneNumber };
      return { ok: true as const, normalized, address: phoneNumber };
    },

    isPlatformConfigured(): boolean {
      return getTwilioConfig().outboundEnabled;
    },

    async sendText(input: { address: string; text: string }): Promise<SendResult> {
      const cfg = getTwilioConfig();
      if (!cfg.accountSid || !cfg.authToken || !cfg.fromNumber) {
        return { ok: false, reason: "phone_not_configured" };
      }
      if (!isValidE164(input.address)) {
        return { ok: false, reason: "phone_invalid_recipient" };
      }

      const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages.json`;
      const auth = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`, "utf8").toString("base64");
      const form = new URLSearchParams({
        To: input.address,
        From: cfg.fromNumber,
        Body: input.text.slice(0, MAX_SMS_CHARS),
      });

      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          redirect: "manual",
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          body: form.toString(),
        });
        if (res.status >= 300 && res.status < 400) {
          return { ok: false, reason: "twilio_redirect_rejected" };
        }
        const data = (await res.json().catch(() => ({}))) as {
          sid?: string;
          message?: string;
        };
        if (!res.ok) {
          return { ok: false, reason: data.message ?? `twilio_http_${res.status}` };
        }
        if (!data.sid) {
          return { ok: false, reason: "twilio_no_sid" };
        }
        return { ok: true, externalId: data.sid };
      } catch (e) {
        return { ok: false, reason: (e as Error).message ?? "twilio_send_failed" };
      }
    },

    formatHandoffMessage(
      task: typeof networkTasks.$inferSelect,
      templates: CommTemplates,
    ): string {
      const lines = [
        `[Task] ${task.title}`,
        templates.firstContactEmail.openingLine,
        task.description.trim(),
        `Task ID: ${task.id}`,
      ];
      return lines.join("\n").slice(0, MAX_SMS_CHARS);
    },

    formatTestMessage(): string {
      return "This is a test message from Sourceful. Your SMS connector is working.";
    },

    maskCredentialPreview(payload: ConnectorCredentialPayload): string {
      const phone = (payload as PhoneNumberCredentialPayload).phoneNumber ?? "";
      if (phone.length <= 4) return "sms ····";
      return `sms ····${phone.slice(-4)}`;
    },
  };
}

export const phoneAdapter = createPhoneAdapter();
