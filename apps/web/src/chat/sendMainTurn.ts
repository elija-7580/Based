// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { pastedSecret } from "@based/brain/secrets";
import { brainSettings } from "../brain/settings.js";
import type { StoreClient } from "../worker/client.js";

type Client = Pick<StoreClient, "agents">;
type Delivery = { id: string; sending?: Promise<unknown> };
// In memory only. The key includes the exact context and recipient, including squad and model override.
const attempts = new WeakMap<Client, Map<string, Delivery>>();
function deliver(client: Client, key: string, send: (id: string) => Promise<unknown>) {
  let pending = attempts.get(client);
  if (!pending) attempts.set(client, pending = new Map());
  const entry: Delivery = pending.get(key) ?? { id: crypto.randomUUID() };
  if (entry.sending) return entry.sending;
  pending.set(key, entry);
  entry.sending = Promise.resolve().then(() => send(entry.id)).catch(async (error: unknown) => {
    // Only the reply may have been lost. Never enqueue a second run to probe for the first.
    let saved;
    try { saved = await client.agents<{ id: string } | undefined>({ op: "run", id: entry.id }); }
    catch { delete entry.sending; throw error; }
    if (saved?.id === entry.id) return saved;
    pending.delete(key);
    throw error;
  }).then(result => {
    pending.delete(key);
    return result;
  });
  return entry.sending;
}

export async function sendProjectTurn(client: Client, id: string, text: string, expected: { agentID: string; squadID?: string }, useOpenCode = false) {
  if (pastedSecret(text)) throw new Error("Remove the key first, or use the main chat to store it safely.");
  const { agentID, squadID } = expected;
  return deliver(client, JSON.stringify(["project", id, agentID, squadID, useOpenCode, text]), runID =>
    client.agents({ op: "messageProject", id, runID, text, expected, useOpenCode }));
}

/** One persistent conversation across Home, the panel and full chat. Call after checking pasted credentials. */
export function sendMainTurn(client: Pick<StoreClient, "agents">, text: string, context?: string) {
  const keep = brainSettings().getState().memories.decide !== false;
  return deliver(client, JSON.stringify(["main", context, keep, text]), id =>
    client.agents({ op: "say", text, id, ...(context ? { context } : {}), ...(keep ? { keepDecisions: true } : {}) }));
}
