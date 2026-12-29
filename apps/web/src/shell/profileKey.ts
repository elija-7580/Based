// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { call } from "./account.js";
import type { SyncConfig } from "../worker/protocol.js";

/** A device owns one local workspace. On a shared server a device alone does not identify a person.
 * Keep just the view id locally, never the login, token or workspace contents. */
export async function profileKey(device: string, purpose: string, server?: SyncConfig) {
  let identity: string[] = ["local"];
  if (server) {
    const response = await call(server.url, "/members/v1/me", { token: server.token });
    if (!response.ok) return;
    const { role, login } = await response.json() as { role?: unknown; login?: unknown };
    if (role !== "owner" && role !== "admin") return;
    if (role === "admin" && (typeof login !== "string" || !login.trim())) return;
    identity = [server.url.replace(/\/+$/, ""), role, typeof login === "string" ? login : ""];
  }
  const bytes = new TextEncoder().encode(JSON.stringify([device, purpose, ...identity]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map(b => b.toString(16).padStart(2, "0")).join("");
}
