// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { StoreClient } from "./client.js";

export type Kind = "agents" | "drive";
export type Source = Pick<StoreClient, "agentSnapshot" | "driveSnapshot">;
const pending = { agents: new WeakMap<Source, Promise<unknown>>(), drive: new WeakMap<Source, Promise<unknown>>() };

// Coalesce initial reads only. Explicit refreshes after a mutation must still reach the worker.
export function initialSnapshot(client: Source, kind: Kind): Promise<unknown> {
  const requests = pending[kind];
  const current = requests.get(client);
  if (current) return current;
  const request = (kind === "agents" ? client.agentSnapshot() : client.driveSnapshot()).finally(() => requests.delete(client));
  requests.set(client, request);
  return request;
}
