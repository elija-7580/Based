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
interface WebAccess { server?: Server; provider?: string; reason?: string }

let state: WebAccess = { reason: "Web search needs a Based server (the Mac app or your own). Connect one under Settings → Sync." };
let loading: Promise<WebAccess> | undefined;
let checkedAt = 0;
let testApi: WebApi | undefined;

/** Ob und über welchen Server der Chat ins Web kann (einmal je Minute neu geprüft). */
export function loadWebAccess(force = false): Promise<WebAccess> {
  if (testApi) return Promise.resolve({ provider: "test" });
  if (loading && !force && Date.now() - checkedAt < 60_000) return loading;
  checkedAt = Date.now();
  loading = (async () => {
    const server = await serverAccess().catch(() => undefined);
    if (!server) return (state = { reason: "Web search needs a Based server (the Mac app or your own). Connect one under Settings → Sync." });
    try {
      const res = await fetch(server.url.replace(/\/+$/, "") + "/web/v1/status", { headers: { Authorization: `Bearer ${server.token}` } });
      if (res.status === 404) return (state = { reason: "Your Based server is too old for web search. Update it and try again." });
      if (!res.ok) return (state = { reason: `Your Based server answered with HTTP ${res.status}.` });
      const { search } = (await res.json()) as { search?: string };
      return (state = { server, ...(search ? { provider: search } : {}) });
    } catch {
      return (state = { reason: "Your Based server can't be reached right now." });
    }
  })();
  return loading;
}

/** Schnittstelle zum Web, sobald geladen; sonst `undefined`. */
export function webApiNow(): WebApi | undefined {
  if (testApi) return testApi;
  return state.server ? httpWebApi(state.server) : undefined;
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
