// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// A configured server must explicitly release background work to this client.
// An outage, pending probe or expired provider login cannot grant execution rights.
import { aiConfig } from "./aiConfig.js";

export interface ServerRuntimeState {
  /** Der Server führt wartende Läufe selbst aus (Scheduler mit Engine). */
  executes: boolean;
  /** Mindestens ein Anbieter dort kann jetzt Läufe ausführen. */
  ready: boolean;
  /** Ein Server hat geantwortet (sonst: keiner verbunden, zu alt oder nicht erreichbar). */
  reachable: boolean;
  /** Zuletzt gefragt (ms); fehlt, solange keine Antwort da ist. */
  checkedAt?: number;
}

type Server = { url: string; token: string };
type Providers = { executes?: boolean; providers?: { ready?: boolean }[] };

/** Hintergrund-Läufe gehören dem Server, wenn er sie ausführt und dort ein Anbieter bereit ist. */
export const runsOnServer = (s: ServerRuntimeState): boolean => s.executes && s.ready;

export class ServerRuntime {
  private state: ServerRuntimeState = { executes: false, ready: false, reachable: false };
  private readonly listeners = new Set<() => void>();
  private asked = 0;
  private localFor: Server | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly o: { server: () => Server | undefined; fetch?: typeof fetch; now?: () => number }) {}

  getState = (): ServerRuntimeState => this.state;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  /** Gehören Hintergrund-Läufe gerade dem Server? */
  owns = (): boolean => {
    const server = this.o.server();
    return !!server && (this.localFor?.url !== server.url || this.localFor.token !== server.token);
  };

  /** Antwort von `GET /agents/v1/providers` übernehmen (auch aus Connections, die dieselbe Liste holt). */
  note(body: Providers | undefined) {
    const previous = this.owns();
    this.localFor = body?.executes === false ? this.o.server() : undefined;
    const next: ServerRuntimeState = { executes: body?.executes === true, ready: (body?.providers ?? []).some((p) => p.ready === true), reachable: body !== undefined, checkedAt: (this.o.now ?? Date.now)() };
    const same = previous === this.owns() && next.executes === this.state.executes && next.ready === this.state.ready && next.reachable === this.state.reachable && this.state.checkedAt !== undefined;
    this.state = next;
    if (same) return;
    for (const fn of this.listeners) fn();
  }

  /** Probe execution ownership independently of provider readiness. */
  async refresh(): Promise<void> {
    const s = this.o.server();
    const mine = ++this.asked;
    if (!s) { this.note(undefined); return; }
    const body = await (this.o.fetch ?? fetch)(`${s.url.replace(/\/+$/, "")}/agents/v1/providers`, { headers: { Authorization: `Bearer ${s.token}` } })
      .then(async (r) => (r.ok ? ((await r.json()) as Providers) : undefined))
      .catch(() => undefined);
    const current = this.o.server();
    if (mine === this.asked && s.url === current?.url && s.token === current.token) this.note(body);
  }

  /** Alle fünf Minuten nachfragen (eine Anmeldung auf dem Server kann sich ändern). */
  start(everyMs = 5 * 60_000) {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), everyMs);
  }
}

let shared: ServerRuntime | undefined;
/** Die eine Instanz der App: Server aus den KI-Einstellungen (Sync-Server, sonst der lokale der Mac-App). */
export function serverRuntime(): ServerRuntime {
  if (shared) return shared;
  const config = aiConfig();
  const rt = new ServerRuntime({ server: () => config.codingClient()?.opts });
  let last = "";
  config.subscribe(() => {
    const s = config.codingClient()?.opts;
    const key = s ? `${s.url}\n${s.token}` : "";
    if (key !== last) { last = key; void rt.refresh(); }
  });
  shared = rt;
  return rt;
}
