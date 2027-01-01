// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Regeln für alle Agenten am eigenen Server (apps/server/src/agent-policy.ts, docs/server.md „Regeln für alle Agenten“).
import type { CompanyPolicy } from "@based/brain";
import type { SyncConfig } from "../worker/protocol.js";
import { call, failure } from "./account.js";

export interface AgentPolicyState { updatedAt: number | null; policy: CompanyPolicy; canChange: boolean; hasAccount: boolean }

function read(data: unknown): AgentPolicyState {
  const d = (data ?? {}) as { updatedAt?: unknown; policy?: unknown; canChange?: unknown; hasAccount?: unknown };
  if (!d.policy || typeof d.policy !== "object") throw new Error("Invalid response from the server.");
  return { updatedAt: typeof d.updatedAt === "number" ? d.updatedAt : null, policy: d.policy as CompanyPolicy, canChange: d.canChange === true, hasAccount: d.hasAccount === true };
}

/** `undefined`: der Server kennt solche Regeln nicht (ältere Version) oder dieses Gerät darf sie nicht sehen. */
export async function loadAgentPolicy(server: SyncConfig): Promise<AgentPolicyState | undefined> {
  const r = await call(server.url, "/agents/v1/policy", { token: server.token });
  if (r.status === 404 || r.status === 405 || r.status === 403) return undefined;
  if (!r.ok) throw await failure(r, "Could not load the rules.");
  return read(await r.json());
}

export async function saveAgentPolicy(server: SyncConfig, policy: CompanyPolicy, password: string, expectedUpdatedAt: number | null, secondFactor?: string): Promise<AgentPolicyState> {
  const r = await call(server.url, "/agents/v1/policy", { token: server.token, body: { policy, expectedUpdatedAt, current: password, secondFactor } });
  if (!r.ok) throw await failure(r, "Could not save the rules.");
  return read(await r.json());
}
