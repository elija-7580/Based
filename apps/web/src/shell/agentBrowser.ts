// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Browser der Agenten am eigenen Server (apps/server/src/agent-browser, docs/agent-browser.md): Schalter, Zusehen,
// Übernehmen und die Werkzeuge für Chat und Läufe in der App.
import type { ToolHost } from "@based/brain";
import { browserToolHost, type BrowserSession, type DeskAction, type DeskReply } from "@based/brain/agent-browser";
import { serverAccess } from "../mail/store.js";
import { call, failure } from "./account.js";

export interface AgentBrowserState { available: boolean; enabled: boolean; canChange: boolean; sessions: BrowserSession[] }
interface Server { url: string; token: string }

function read(data: unknown): AgentBrowserState {
  const d = (data ?? {}) as Partial<Record<keyof AgentBrowserState, unknown>>;
  return { available: d.available === true, enabled: d.enabled === true, canChange: d.canChange === true, sessions: Array.isArray(d.sessions) ? d.sessions as BrowserSession[] : [] };
}

/** `undefined`: kein Server, oder einer, der den Browser noch nicht kennt. */
export async function loadAgentBrowser(): Promise<AgentBrowserState | undefined> {
  const server = await serverAccess();
  if (!server) return undefined;
  const r = await call(server.url, "/agents/v1/browser", { token: server.token });
  if ([401, 403, 404, 405].includes(r.status)) return undefined;
  if (!r.ok) throw await failure(r, "Could not load the agent browser.");
  return read(await r.json());
}

export async function changeAgentBrowser(change: { enabled: boolean } | { forget: true }): Promise<AgentBrowserState> {
  const server = await serverAccess();
  if (!server) throw new Error("No Based server is connected.");
  const r = await call(server.url, "/agents/v1/browser", { token: server.token, body: change });
  if (!r.ok) throw await failure(r, "Could not change the agent browser.");
  return read(await r.json());
}

/** Eine Seite darf laden: länger als die 15 Sekunden der übrigen Aufrufe. */
const ACT_MS = 60_000;
async function send(server: Server, agent: string, action: DeskAction, signal?: AbortSignal): Promise<DeskReply> {
  const limit = AbortSignal.timeout(ACT_MS);
  const r = await fetch(server.url.replace(/\/+$/, "") + "/agents/v1/browser/act", {
    method: "POST", body: JSON.stringify({ agent, action }), headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" },
    signal: signal ? AbortSignal.any([signal, limit]) : limit, cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
  });
  if (!r.ok) throw new Error("The browser on your server is not answering.");
  return await r.json() as DeskReply;
}

/** Eine Handlung des Menschen; wirft mit einem Satz, den man zeigen kann. */
export async function agentBrowserAct(agent: string, action: DeskAction, signal?: AbortSignal): Promise<DeskReply> {
  const server = await serverAccess();
  if (!server) throw new Error("No Based server is connected.");
  const r = await send(server, agent, action, signal);
  if (r.error) throw new Error(r.text);
  return r;
}

/** Werkzeuge für Chat und Läufe, die in der App rechnen; nur wenn der Browser eingeschaltet ist. */
export async function agentBrowserTools(agent: string): Promise<ToolHost | undefined> {
  const server = await serverAccess();
  if (!server) return undefined;
  const r = await call(server.url, "/agents/v1/browser", { token: server.token }).catch(() => undefined);
  if (!r?.ok) return undefined;
  const state = read(await r.json().catch(() => undefined));
  if (!state.enabled || !state.available || !state.canChange) return undefined;
  return browserToolHost((id, action, signal) => send(server, id, action, signal), { agent });
}
