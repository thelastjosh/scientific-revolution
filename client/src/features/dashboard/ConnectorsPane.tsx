import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConnectorCatalogEntry, ConnectorId, UserConnectorDto } from "@shared/connectors/types";
import {
  createTelegramConnectLink,
  deleteMyConnector,
  fetchConnectorCatalog,
  fetchMyConnectors,
  patchMyConnector,
  testMyConnector,
} from "@/lib/connectors-api";
import { toast } from "@/hooks/use-toast";

type ConnectorsPaneProps = {
  actionButtonClass: string;
};

function findMine(connectors: UserConnectorDto[], id: ConnectorId) {
  return connectors.find((c) => c.provider === id);
}

function TelegramSetupCard({
  catalog,
  mine,
  actionButtonClass,
  onSaved,
}: {
  catalog: ConnectorCatalogEntry;
  mine: UserConnectorDto | undefined;
  actionButtonClass: string;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{
    url: string;
    expiresAt: string;
    previous?: string;
  } | null>(null);
  const connected = mine?.status === "active";

  useEffect(() => {
    if (!pending) return;
    if (connected && mine?.updatedAt !== pending.previous) {
      setPending(null);
      return;
    }
    const poll = window.setInterval(onSaved, 3000);
    const expire = window.setTimeout(() => {
      setPending(null);
      toast({ title: "Telegram link expired", description: "You can get a fresh link here." });
    }, Date.parse(pending.expiresAt) - Date.now());
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(expire);
    };
  }, [pending, connected, mine?.updatedAt, onSaved]);

  const connect = async () => {
    // Open during the click so the browser can keep the dashboard open while we fetch the link.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setBusy(true);
    try {
      const link = await createTelegramConnectLink();
      setPending({ ...link, previous: mine?.updatedAt });
      if (tab) tab.location.replace(link.url);
    } catch (e) {
      tab?.close();
      toast({
        title: "Couldn’t open Telegram",
        description: (e as Error).message,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const out = await testMyConnector("telegram");
      toast({ title: "Test sent", description: out.detail ?? "Check Telegram." });
    } catch (e) {
      toast({
        title: "Test failed",
        description: (e as Error).message,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      await patchMyConnector("telegram", { status: "disabled" });
      setPending(null);
      toast({ title: "Telegram connector disabled" });
      onSaved();
    } catch (e) {
      toast({
        title: "Could not disable",
        description: (e as Error).message,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await deleteMyConnector("telegram");
      setPending(null);
      toast({ title: "Telegram connector removed" });
      onSaved();
    } catch (e) {
      toast({
        title: "Could not remove",
        description: (e as Error).message,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border border-border p-3 space-y-3">
      <div>
        <p className="text-xs uppercase tracking-widest text-muted-foreground">{catalog.label}</p>
        <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{catalog.setupHint}</p>
      </div>
      <div role="status" className="space-y-1 text-xs">
        {pending ? (
          <>
            <p>Waiting for Telegram…</p>
            <p>
              <a href={pending.url} target="_blank" rel="noopener noreferrer" className="underline">
                Open Telegram
              </a>{" "}
              and tap Start within 10 minutes.
            </p>
          </>
        ) : mine ? (
          <p>{connected ? "Connected" : "Disabled"} · {mine.accountLabel} · {mine.credentialRefPreview}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void connect()} className={actionButtonClass}>
          {pending ? "Get a fresh link" : mine ? "Reconnect Telegram" : "Connect Telegram"}
        </button>
        {connected ? (
          <button type="button" disabled={busy} onClick={() => void test()} className={actionButtonClass}>
            Send test
          </button>
        ) : null}
        {connected ? (
          <button type="button" disabled={busy} onClick={() => void disable()} className={actionButtonClass}>
            Disable
          </button>
        ) : null}
        {mine ? (
          <button type="button" disabled={busy} onClick={() => void remove()} className={actionButtonClass}>
            Disconnect
          </button>
        ) : null}
      </div>
    </div>
  );
}

function ComingSoonCard({ catalog }: { catalog: ConnectorCatalogEntry }) {
  return (
    <div className="border border-dashed border-border p-3 space-y-1 opacity-70">
      <p className="text-xs uppercase tracking-widest text-muted-foreground">{catalog.label}</p>
      <p className="text-[11px] text-muted-foreground">{catalog.description}</p>
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Coming soon</p>
    </div>
  );
}

export function ConnectorsPane({ actionButtonClass }: ConnectorsPaneProps) {
  const queryClient = useQueryClient();

  const catalogQuery = useQuery({
    queryKey: ["connector-catalog"],
    queryFn: fetchConnectorCatalog,
  });

  const mineQuery = useQuery({
    queryKey: ["connectors-mine"],
    queryFn: fetchMyConnectors,
  });

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["connectors-mine"] });
  }, [queryClient]);

  const catalog = catalogQuery.data ?? [];
  const mine = mineQuery.data ?? [];

  return (
    <div className="p-4 space-y-4 min-h-0 overflow-y-auto">
      <div className="space-y-1">
        <p className="text-xs uppercase tracking-widest text-muted-foreground">Connectors</p>
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          Choose where Sourceful sends task handoffs when you open a task.
        </p>
      </div>

      {catalogQuery.isLoading || mineQuery.isLoading ? (
        <p className="text-xs text-muted-foreground uppercase tracking-widest">Loading…</p>
      ) : null}

      {catalog.map((entry) => {
        if (entry.id === "telegram" && entry.status === "available") {
          return (
            <TelegramSetupCard
              key={entry.id}
              catalog={entry}
              mine={findMine(mine, "telegram")}
              actionButtonClass={actionButtonClass}
              onSaved={invalidate}
            />
          );
        }
        if (entry.status === "coming_soon") {
          return <ComingSoonCard key={entry.id} catalog={entry} />;
        }
        return null;
      })}
    </div>
  );
}
