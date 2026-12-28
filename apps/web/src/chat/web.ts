// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Websuche und Seiten lesen im Chat (14. 12. 2026, nach Odysseus). Das Netz erreicht der Based-Server
// (`/web/v1`, apps/server/src/web-research.ts); die App kennt nur, ob er es kann. Ohne Server oder mit einem alten
// Server gibt es die Werkzeuge nicht, und /research sagt, warum.
import { httpWebApi, webToolHost, type WebApi } from "@based/brain/research";
import type { ToolHost } from "@based/brain";
import { serverAccess } from "../mail/store.js";

type Server = { url: string; token: string };
interface WebAccess { server?: Server; provider?: string; reason?: string; /** Nur gerade nicht erreichbar. */ again?: boolean }

const NO_SERVER = "Web search needs a Based server (the Mac app or your own). Connect one under Settings → Sync.";
const STATUS_MS = 6000;
let state: WebAccess = { reason: NO_SERVER };
let loading: Promise<WebAccess> | undefined;
let checkedAt = 0;
/** Für welchen Server `state` und `loading` gelten. */
let checkedFor = "";
let asked = 0;
let testApi: WebApi | undefined;

const activeServer = () => serverAccess().catch(() => undefined);
const keyOf = (s: Server | undefined) => (s ? `${s.url}\n${s.token}` : "");

/** Ob und über welchen Server der Chat ins Web kann (einmal je Minute neu geprüft, nach einem Serverwechsel sofort). */
export async function loadWebAccess(force = false): Promise<WebAccess> {
  if (testApi) return { provider: "test" };
  const server = await activeServer();
  const key = keyOf(server);
  if (loading && !force && key === checkedFor && Date.now() - checkedAt < 60_000) return loading;
  if (key !== checkedFor) state = { reason: server ? "Based is still checking your server. Try again in a moment." : NO_SERVER };
  checkedFor = key;
  checkedAt = Date.now();
  const mine = ++asked;
  loading = check(server).then((next) => {
    if (mine === asked) {
      state = next;
      // Ein Aussetzer gilt nicht eine Minute lang: Der nächste Versuch fragt neu (Astra, E4-015).
      if (next.again) checkedAt = 0;
    }
    return next;
  });
  return loading;
}

async function check(server: Server | undefined): Promise<WebAccess> {
  if (!server) return { reason: NO_SERVER };
  try {
    const res = await fetch(server.url.replace(/\/+$/, "") + "/web/v1/status", { headers: { Authorization: `Bearer ${server.token}` }, signal: AbortSignal.timeout(STATUS_MS) });
    if (res.status === 404) return { reason: "Your Based server is too old for web search. Update it and try again." };
    if (!res.ok) return { reason: `Your Based server answered with HTTP ${res.status}.`, again: true };
    const { search } = (await res.json()) as { search?: string };
    return { server, ...(search ? { provider: search } : {}) };
  } catch {
    return { reason: "Your Based server can't be reached right now.", again: true };
  }
}

/** Gilt nur, solange dieser Server verbunden ist: ein laufender Turn fragt nach einem Wechsel nicht mehr den alten. */
function boundApi(server: Server): WebApi {
  const api = httpWebApi(server);
  const still = async () => {
    if (keyOf(await activeServer()) !== keyOf(server)) throw new Error("Your Based server changed. Send the message again.");
  };
  return {
    search: async (query, limit, signal) => { await still(); return api.search(query, limit, signal); },
    fetch: async (url, signal) => { await still(); return api.fetch(url, signal); },
  };
}

/** Schnittstelle zum Web, sobald geladen; sonst `undefined`. */
export function webApiNow(): WebApi | undefined {
  if (testApi) return testApi;
  return state.server ? boundApi(state.server) : undefined;
}

/** Warum es kein Web gibt (für /research). */
export const webUnavailable = (): string | undefined => (webApiNow() ? undefined : state.reason);

/** `web_search` und `web_fetch` für den Chat, wenn der Server sie kann. */
export function webTools(): ToolHost | undefined {
  const api = webApiNow();
  return api ? webToolHost(api) : undefined;
}

/** Nur Tests und E2E: ein Web ohne Netz einsetzen (`undefined` = wieder der Server). */
export function setTestWebApi(api: WebApi | undefined) {
  testApi = api;
}
