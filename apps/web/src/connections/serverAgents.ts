// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbindungen: womit der verbundene based-server Agenten im Hintergrund ausführt (Abo-Anmeldung einer CLI oder
// API-Key). Der Server meldet es unter `GET /agents/v1/providers`; hier steht nur die Abbildung auf Zeilen.
// Eingerichtet wird auf dem Server (anmelden bzw. Key setzen), deshalb gibt es kein Formular: eine Zeile, die noch
// nicht geht, nennt den Befehl und kopiert ihn.
import { aiConfig } from "../chat/aiConfig.js";
import { registerConnectionSource, type ConnectionItem, type ConnectionSource } from "./sources.js";

/** Ein Anbieter, wie ihn der Server meldet (nie ein Schlüssel). */
export interface ServerProvider {
  id: string;
  name: string;
  kind: "plan" | "key";
  ready: boolean;
  summary: string;
  fix?: string | undefined;
  isDefault: boolean;
  /** Der Schlüssel kam aus der App (./shared.ts); `models` stehen dann auf jedem Gerät im Chat. */
  shared?: boolean | undefined;
  models?: readonly string[] | undefined;
  /** The program's own account report names a subscription. Absent: no proof, also with an older server. False: it may be billed elsewhere. */
  subscription?: boolean | undefined;
  /** Ollama on the server's own computer. Absent: a remote address, or nobody knows how it is billed. */
  local?: boolean | undefined;
}

/**
 * Zeilen für die Liste: was läuft, immer; von dem, was nicht läuft, nur die beiden Abos (Claude, ChatGPT), wenn der
 * Server Agenten-Sitzungen kann. Die übrigen fehlenden Anbieter wären nur Lärm.
 */
export function serverAgentItems(providers: readonly ServerProvider[], copy: (text: string) => void): ConnectionItem[] {
  const sessionsOff = (p: ServerProvider) => p.summary.startsWith("Agent sessions are off");
  return providers
    // Ein Schlüssel aus der App steht schon unter seinem Anbieter (builtin.tsx, modelSource).
    .filter((p) => !p.shared)
    .filter((p) => p.ready || ((p.id === "claude" || p.id === "chatgpt") && !sessionsOff(p)))
    .map((p): ConnectionItem => ({
      id: `server-agent:${p.id}`, group: "models", name: p.name, icon: "model",
      detail: p.kind === "plan" ? "Your plan, on your server" : "API key, on your server",
      state: p.ready ? "connected" : "reconnect",
      stateText: p.ready ? `Runs agents in the background${p.isDefault ? " · default" : ""}` : p.summary,
      actions: !p.ready && p.fix ? [{ id: "reconnect", label: `Copy “${p.fix}”`, run: () => copy(p.fix!) }] : [],
    }));
}

/** Quelle „Agenten auf dem Server“: fragt den verbundenen Server; ohne Server oder bei altem Server (404) leer. */
export function serverAgentSource(o: { server?: () => { url: string; token: string } | undefined; fetch?: typeof fetch; copy?: (text: string) => void } = {}): ConnectionSource {
  const config = o.server ? undefined : aiConfig();
  const server = o.server ?? (() => config?.codingClient()?.opts);
  const copy = o.copy ?? ((text: string) => { void navigator.clipboard?.writeText(text); });
  const listeners = new Set<() => void>();
  let version = 0, providers: ServerProvider[] = [], asked = 0;
  const set = (next: ServerProvider[]) => {
    providers = next;
    version++;
    for (const fn of listeners) fn();
  };
  const refresh = () => {
    const s = server();
    const mine = ++asked;
    if (!s) { if (providers.length > 0) set([]); return; }
    // Eine Sequenz für Connections und die Laufzeit. Nur isolierte Quellen haben einen eigenen Transport.
    const request = config ? config.refreshProviders() :
      (o.fetch ?? fetch)(`${s.url.replace(/\/+$/, "")}/agents/v1/providers`, { headers: { Authorization: `Bearer ${s.token}` } })
        .then(async (r) => r.ok ? (await r.json() as { providers?: ServerProvider[] }).providers : undefined);
    void request.catch(() => undefined).then((list) => {
      const current = server();
      if (mine !== asked || current?.url !== s.url || current.token !== s.token) return;
      set(Array.isArray(list) ? list : []);
    });
  };
  return {
    id: "server-agents",
    subscribe: (fn) => {
      listeners.add(fn);
      // Server verbunden oder getrennt: neu fragen.
      const off = config?.subscribe(() => { if (config.providers() !== providers) set(config.providers()); });
      return () => { listeners.delete(fn); off?.(); };
    },
    getVersion: () => version,
    items: () => serverAgentItems(providers, copy),
    offers: () => [],
    refresh,
  };
}

let registered = false;
/** Einmal je App anmelden. */
export function registerServerAgentConnections(): void {
  if (registered) return;
  registered = true;
  registerConnectionSource(serverAgentSource());
}
