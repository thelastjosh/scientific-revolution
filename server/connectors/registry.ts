import type { ConnectorCatalogEntry, ConnectorId } from "@shared/connectors/types";
import { phoneAdapter } from "./adapters/phone-adapter";
import { signalAdapter } from "./adapters/signal-adapter";
import { telegramAdapter } from "./adapters/telegram-adapter";
import type { ConnectorAdapter } from "./types";

function buildPhoneCatalog(): ConnectorCatalogEntry {
  const configured = phoneAdapter.isPlatformConfigured();
  return {
    id: "phone",
    label: "Phone (SMS)",
    description: "Receive task handoffs and test messages by SMS.",
    capabilities: {
      outboundSend: configured,
      taskHandoff: configured,
      adminTest: configured,
      userTest: configured,
    },
    status: configured ? "available" : "coming_soon",
    setupHint: configured
      ? "Verify your phone number by generating a one-time code and texting it from your phone."
      : "SMS delivery is off until Twilio credentials are configured on the server.",
  };
}

function buildSignalCatalog(): ConnectorCatalogEntry {
  const configured = signalAdapter.isPlatformConfigured();
  return {
    id: "signal",
    label: "Signal",
    description: "Receive task handoffs and test messages on Signal.",
    capabilities: {
      outboundSend: configured,
      taskHandoff: configured,
      adminTest: configured,
      userTest: configured,
    },
    status: configured ? "available" : "coming_soon",
    setupHint: configured
      ? "Verify your Signal number by generating a one-time code and sending it from your Signal account."
      : "Signal delivery is off until a Signal bridge is configured on the server.",
  };
}

const TELEGRAM_CATALOG: ConnectorCatalogEntry = {
  id: "telegram",
  label: "Telegram",
  description: "Receive task handoffs and test messages in Telegram.",
  capabilities: {
    outboundSend: true,
    taskHandoff: true,
    adminTest: true,
    userTest: true,
  },
  status: "available",
  setupHint:
    "Connect in one click with your bot link, or paste your numeric Telegram chat ID.",
};

type RegistryEntry = {
  catalog: () => ConnectorCatalogEntry;
  adapter: ConnectorAdapter;
};

const REGISTRY: Record<ConnectorId, RegistryEntry> = {
  telegram: { catalog: () => TELEGRAM_CATALOG, adapter: telegramAdapter },
  phone: { catalog: buildPhoneCatalog, adapter: phoneAdapter },
  signal: { catalog: buildSignalCatalog, adapter: signalAdapter },
};

export function listCatalog(): ConnectorCatalogEntry[] {
  return Object.values(REGISTRY).map((e) => e.catalog());
}

export function getCatalogEntry(id: ConnectorId): ConnectorCatalogEntry {
  return REGISTRY[id].catalog();
}

export function getAdapter(id: ConnectorId): ConnectorAdapter | null {
  return REGISTRY[id].adapter;
}

/** Connectors that can send outbound messages today. */
export function listSendCapableConnectorIds(): ConnectorId[] {
  return (Object.keys(REGISTRY) as ConnectorId[]).filter((id) => {
    const entry = REGISTRY[id];
    const cat = entry.catalog();
    return cat.status === "available" && cat.capabilities.outboundSend;
  });
}

export function isConnectorAvailableForSetup(id: ConnectorId): boolean {
  const entry = REGISTRY[id];
  return entry.catalog().status === "available";
}
