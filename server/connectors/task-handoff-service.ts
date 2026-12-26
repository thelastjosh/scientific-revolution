import type { ConnectorId } from "@shared/connectors/types";
import type { networkTasks } from "@shared/schema";
import { logFailure } from "../errors";
import { appendCommunicationEvent } from "../network-communication-service";
import { getCommTemplatesForOrg, ownerMessageWithoutOrganization } from "../network-templates-service";
import {
  noteHandoff,
  taskHandoffAlreadySent,
  warnUnrecordedHandoff,
  withMissedHandoffs,
} from "../task-organization";
import { findUserConnector } from "./connector-service";
import { getAdapter, listSendCapableConnectorIds } from "./registry";

function handoffHistoryKind(provider: ConnectorId): string {
  return `handoff_${provider}_sent`;
}

export async function sendConnectorHandoffsIfNeeded(input: {
  task: typeof networkTasks.$inferSelect;
  previousStatus: string;
}): Promise<void> {
  const { task, previousStatus } = input;
  if (task.status !== "open") return;
  if (previousStatus === "open") return;

  const orgId = task.organizationId;
  const templates = orgId ? await getCommTemplatesForOrg(orgId) : { firstContactEmail: ownerMessageWithoutOrganization };

  for (const provider of listSendCapableConnectorIds()) {
    if (taskHandoffAlreadySent(task, provider)) continue;

    const conn = await findUserConnector(task.ownerUserId, provider);
    if (!conn) continue;

    const adapter = getAdapter(provider);
    if (!adapter || !adapter.isPlatformConfigured()) continue;

    if (taskHandoffAlreadySent(await withMissedHandoffs(task), provider)) continue;

    const text = adapter.formatHandoffMessage(task, templates);
    const sent = await conn.adapter.sendText({ address: conn.address, text });
    if (!sent.ok) continue;

    // It went out, whatever fails from here on. The task's own note comes first: reopening relies on it.
    let noted = false;
    try {
      const saved = await noteHandoff(
        task.id,
        {
          kind: handoffHistoryKind(provider),
          at: new Date().toISOString(),
          to: conn.address,
          externalId: sent.externalId,
        },
        { system: provider, id: `handoff:${sent.externalId}` },
      );
      if (saved) Object.assign(task, saved);
      noted = !!saved;
    } catch (e) {
      logFailure(`task-handoff/${provider}-note`, e);
    }
    // The message log belongs to an organization, so without one the task's note has to do.
    if (orgId) {
      try {
        await appendCommunicationEvent({
          organizationId: orgId,
          traceId: `handoff-${task.id}-${provider}-${Date.now()}`,
          // Message numbers can repeat between chats, so the task is in the key too.
          dedupeKey: `${provider}:handoff:${task.id}:${sent.externalId}`,
          direction: "outbound",
          channel: provider,
          threadKey: `${provider}:${conn.address}:${sent.externalId}`,
          taskId: task.id,
          actorExternalHandle: conn.address,
          body: `Handoff: ${task.title}`,
          payload: { externalId: sent.externalId, provider },
          ownHandoff: true,
        });
        noted = true;
      } catch (e) {
        logFailure(`task-handoff/${provider}-log`, e);
      }
    }
    if (!noted) warnUnrecordedHandoff(task.id, provider);
  }
}
