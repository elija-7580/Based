// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Mailadresse des Hauptagenten am eigenen Server (apps/server/src/mail/agent-address.ts).
import { serverAccess } from "../mail/store.js";
import { call, failure } from "./account.js";

export interface AgentMail { address?: string; choices: string[] }

/** Lesen, oder mit `address` ändern (`null`: aus). `undefined`: kein Server, oder einer, der es noch nicht kennt. */
export async function agentMail(address?: string | null): Promise<AgentMail | undefined> {
  const server = await serverAccess();
  if (!server) return undefined;
  const r = await call(server.url, "/mail/v1/agent-address", { token: server.token, ...(address === undefined ? {} : { body: { address } }) });
  if (address === undefined && [401, 403, 404, 405].includes(r.status)) return undefined;
  if (!r.ok) throw await failure(r, "Could not change the address.");
  const d = await r.json() as { address?: unknown; choices?: unknown };
  return { ...(typeof d.address === "string" ? { address: d.address } : {}), choices: Array.isArray(d.choices) ? d.choices.filter((a): a is string => typeof a === "string") : [] };
}
