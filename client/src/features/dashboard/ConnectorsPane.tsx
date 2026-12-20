import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConnectorCatalogEntry, ConnectorId, UserConnectorDto } from "@shared/connectors/types";
import {
  deleteMyConnector,
  fetchConnectorCatalog,
  fetchMyConnectors,
  patchMyConnector,
  requestSlackCode,
  testMyConnector,
  upsertMyConnector,
} from "@/lib/connectors-api";
import { toast } from "@/hooks/use-toast";

type ConnectorsPaneProps = {
  actionButtonClass: string;
};

function findMine(connectors: UserConnectorDto[], id: ConnectorId) {
  return connectors.find((c) => c.provider === id);
}

function ConnectorSetupCard({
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
  const slack = catalog.id === "slack";
  const [label, setLabel] = useState(mine?.accountLabel ?? "My " + catalog.label);
  const [chatId, setChatId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLabel(mine?.accountLabel ?? "My " + catalog.label);
  }, [mine?.accountLabel, mine?.id, catalog.label]);

  const save = async () => {
    if (!chatId.trim() && !mine) {
      toast({
        title: "ID required",
        description: catalog.setupHint,
        variant: "destructive",
      });
      return;
    }
    setBusy(true);
    try {
      const id = chatId.trim();
      if (!id && mine) {
        await patchMyConnector(catalog.id, { accountLabel: label, status: "active" });
      } else {
        const credential = slack
          ? id.startsWith("D") ? { channelId: id } : { userId: id }
          : { chatId: id };
        if (slack && !code.trim()) {
          await requestSlackCode(credential);
          toast({ title: "Check your Slack DMs", description: "Enter the code below within ten minutes." });
          return;
        }
        await upsertMyConnector(catalog.id, { accountLabel: label, credential, code: code || undefined });
        setCode("");
      }
      setChatId("");
      toast({ title: catalog.label + " connector saved" });
      onSaved();
    } catch (e) {
      toast({
        title: "Could not save",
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
      const out = await testMyConnector(catalog.id);
      toast({ title: "Test sent", description: "Check " + catalog.label + "." });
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
      await patchMyConnector(catalog.id, { status: "disabled" });
      toast({ title: catalog.label + " connector disabled" });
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
      await deleteMyConnector(catalog.id);
      toast({ title: catalog.label + " connector removed" });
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
      {mine ? (
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Status: <span className="text-foreground">{mine.status}</span>
          {" · "}
          {mine.credentialRefPreview}
        </p>
      ) : null}
      <label className="block space-y-1">
        <span className="text-[10px] uppercase tracking-widest text-muted-foreground">Label</span>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="w-full border border-border bg-transparent px-2 py-2 text-xs"
        />
      </label>
      <label className="block space-y-1">
        <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
          {slack ? "Member or DM ID" : "Chat ID"} {mine ? "(leave blank to keep current)" : ""}
        </span>
        <input
          value={chatId}
          onChange={(e) => setChatId(e.target.value)}
          placeholder={slack ? "U0123456789" : "e.g. 123456789"}
          className="w-full border border-border bg-transparent px-2 py-2 text-xs font-mono"
        />
      </label>
      {slack && chatId.trim() && (
        <label className="block space-y-1">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground">Code from Slack</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Request a code, then paste it here"
            autoComplete="one-time-code"
            className="w-full border border-border bg-transparent px-2 py-2 text-xs font-mono"
          />
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className={actionButtonClass}
        >
          {busy ? "Saving…" : slack && chatId.trim() && !code.trim() ? "Send code" : mine ? "Update" : "Connect"}
        </button>
        {mine?.status === "active" ? (
          <button type="button" disabled={busy} onClick={() => void test()} className={actionButtonClass}>
            Send test
          </button>
        ) : null}
        {mine ? (
          <>
            <button type="button" disabled={busy} onClick={() => void disable()} className={actionButtonClass}>
              Disable
            </button>
            <button type="button" disabled={busy} onClick={() => void remove()} className={actionButtonClass}>
              Remove
            </button>
          </>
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

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["connectors-mine"] });
  };

  const catalog = catalogQuery.data ?? [];
  const mine = mineQuery.data ?? [];

  return (
    <div className="p-4 space-y-4 min-h-0 overflow-y-auto">
      <div className="space-y-1">
        <p className="text-xs uppercase tracking-widest text-muted-foreground">Connectors</p>
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          Link outbound channels for task handoffs. When you open a task, Sail notifies your active
          connectors (email via notify address, Slack or Telegram here).
        </p>
      </div>

      {catalogQuery.isLoading || mineQuery.isLoading ? (
        <p className="text-xs text-muted-foreground uppercase tracking-widest">Loading…</p>
      ) : null}

      {catalog.map((entry) => {
        if (entry.status === "available") {
          return (
            <ConnectorSetupCard
              key={entry.id}
              catalog={entry}
              mine={findMine(mine, entry.id)}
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
