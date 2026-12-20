// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ProjectData } from "@based/brain";
import { serverAccess } from "../mail/store.js";
import type { ComputerServer } from "./computer.js";

export type AccessMode = "off" | "read" | "create";
export type ComputerScope = { chat: true } | { agentID: string; project?: ProjectData };
export const CHAT = "chat";
export const agentKey = (id: string) => "agent:" + id;
export const principal = (scope: ComputerScope) => "chat" in scope ? CHAT : agentKey(scope.agentID);

// Neither the credentials nor directory names are written to storage. A token or
// server switch changes the key. Disconnecting and re-adding a root changes its ID.
export async function computerBinding() {
  const server = await serverAccess();
  if (!server?.url || !server.token || !globalThis.crypto?.subtle) return;
  const bytes = new TextEncoder().encode(JSON.stringify([server.url, server.token]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return { server, key: "based.computer.access.v1." + Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("") };
}

export async function sameComputer(server: ComputerServer) {
  const active = await serverAccess();
  return active?.url === server.url && active.token === server.token;
}

export function grants(key: string, user: string): Map<string, AccessMode> {
  const out = new Map<string, AccessMode>();
  try {
    const records: unknown = JSON.parse(localStorage.getItem(key + "." + user) ?? "[]");
    if (Array.isArray(records)) for (const row of records) {
      if (Array.isArray(row) && typeof row[0] === "string" && /^[a-f0-9]{24}$/.test(row[0]) && (row[1] === "read" || row[1] === "create")) out.set(row[0], row[1]);
    }
  } catch { /* Missing or unavailable storage never enables tools. */ }
  return out;
}

export function setGrant(key: string, user: string, root: string, mode: AccessMode) {
  const entries = grants(key, user);
  if (mode === "off") entries.delete(root);
  else entries.set(root, mode);
  if (entries.size) localStorage.setItem(key + "." + user, JSON.stringify([...entries]));
  else localStorage.removeItem(key + "." + user);
}
