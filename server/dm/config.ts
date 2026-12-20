import { createHash, timingSafeEqual } from "node:crypto";

const E164_RE = /^\+[1-9]\d{6,14}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HTTPS_ORIGIN_RE = /^https:\/\/[\w.-]+(:\d+)?$/;
const BOT_USERNAME_RE = /^[A-Za-z0-9_]{3,64}$/;
const TELEGRAM_BOT_TOKEN_RE = /^[A-Za-z0-9:_-]{10,160}$/;
const TWILIO_SID_RE = /^AC[a-zA-Z0-9]{8,64}$/;

export function isValidE164(value: string): boolean {
  return E164_RE.test(value);
}

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function isValidSignalRecipient(value: string): boolean {
  return isValidE164(value) || isValidUuid(value);
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function safeEqualString(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function isTruthyEnv(name: string): boolean {
  return process.env[name]?.trim().toLowerCase() === "true";
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
}

export function getAppBaseUrl(): string | null {
  const base = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "") ?? "";
  if (!base || !HTTPS_ORIGIN_RE.test(base)) return null;
  return base;
}

export function getDmMaxTurns(): number {
  const raw = Number(process.env.DM_ONBOARDING_MAX_TURNS);
  return Number.isInteger(raw) && raw >= 1 && raw <= 30 ? raw : 10;
}

export function normalizeSignalBridgeUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim().replace(/\/+$/, "") ?? "";
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (parsed.protocol === "https:") {
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  }
  if (!isProductionRuntime() && parsed.protocol === "http:" && parsed.hostname === "127.0.0.1") {
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  }
  return null;
}

export function getTelegramConfig() {
  const rawToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const botToken = TELEGRAM_BOT_TOKEN_RE.test(rawToken) ? rawToken : null;
  const rawUser = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") || "";
  const botUsername = BOT_USERNAME_RE.test(rawUser) ? rawUser : null;
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || null;
  const appBaseUrl = getAppBaseUrl();
  const defaultInviteToken =
    process.env.TELEGRAM_ONBOARDING_DEFAULT_INVITE_TOKEN?.trim() || null;
  const onboardingEnabled =
    isTruthyEnv("TELEGRAM_ONBOARDING_ENABLED") &&
    Boolean(botToken && webhookSecret && appBaseUrl);
  const connectEnabled = Boolean(botToken && botUsername && webhookSecret);

  return {
    botToken,
    botUsername,
    webhookSecret,
    appBaseUrl,
    defaultInviteToken,
    maxTurns: getDmMaxTurns(),
    onboardingEnabled,
    connectEnabled,
  };
}

export function getSignalConfig() {
  const bridgeUrl = normalizeSignalBridgeUrl(process.env.SIGNAL_BRIDGE_URL);
  const rawNumber = process.env.SIGNAL_ACCOUNT_NUMBER?.trim() || "";
  const accountNumber = isValidE164(rawNumber) ? rawNumber : null;
  const webhookSecret = process.env.SIGNAL_WEBHOOK_SECRET?.trim() || null;
  const appBaseUrl = getAppBaseUrl();
  const defaultInviteToken =
    process.env.SIGNAL_ONBOARDING_DEFAULT_INVITE_TOKEN?.trim() || null;
  const outboundEnabled = Boolean(bridgeUrl && accountNumber);
  const connectEnabled = Boolean(outboundEnabled && webhookSecret);
  const onboardingEnabled =
    isTruthyEnv("SIGNAL_ONBOARDING_ENABLED") &&
    Boolean(outboundEnabled && webhookSecret && appBaseUrl);

  return {
    bridgeUrl,
    accountNumber,
    webhookSecret,
    appBaseUrl,
    defaultInviteToken,
    maxTurns: getDmMaxTurns(),
    outboundEnabled,
    connectEnabled,
    onboardingEnabled,
  };
}

export function getTwilioConfig() {
  const rawSid = process.env.TWILIO_ACCOUNT_SID?.trim() || "";
  const accountSid = TWILIO_SID_RE.test(rawSid) ? rawSid : null;
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() || null;
  const rawFrom = process.env.TWILIO_FROM_NUMBER?.trim() || "";
  const fromNumber = isValidE164(rawFrom) ? rawFrom : null;
  const appBaseUrl = getAppBaseUrl();
  const defaultInviteToken =
    process.env.SMS_ONBOARDING_DEFAULT_INVITE_TOKEN?.trim() || null;
  const outboundEnabled = Boolean(accountSid && authToken && fromNumber);
  const connectEnabled = Boolean(outboundEnabled && appBaseUrl);
  const onboardingEnabled =
    isTruthyEnv("SMS_ONBOARDING_ENABLED") &&
    Boolean(outboundEnabled && appBaseUrl);

  return {
    accountSid,
    authToken,
    fromNumber,
    appBaseUrl,
    defaultInviteToken,
    maxTurns: getDmMaxTurns(),
    outboundEnabled,
    connectEnabled,
    onboardingEnabled,
  };
}

export function anyDmOnboardingEnabled(): boolean {
  return (
    getTelegramConfig().onboardingEnabled ||
    getSignalConfig().onboardingEnabled ||
    getTwilioConfig().onboardingEnabled
  );
}
