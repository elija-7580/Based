// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Plan „Based benutzbar machen“, Etappe 2b (12.12.2026): eine KI-Laufzeit. Mac-Test: Connections zeigte Claude,
// ChatGPT und Gemini als verbunden (auf dem Server), Routinen und Agenten scheiterten trotzdem mit „No model is set up“,
// weil die App sie selbst ausführte, mit ihrer eigenen, leeren Modellwahl, und nur solange sie offen war. Regel jetzt:
// Führt der verbundene Server Läufe aus (`executes`) und ist dort ein Anbieter bereit, gehören Hintergrund-Läufe
// (Unteragenten, Zeitpläne, Routinen) dem Server. Die App legt sie nur an und zeigt sie; sie beansprucht keine.
// Ohne Server bleibt alles wie bisher in der App.
import { syncConfig } from "../shell/storage.js";

export interface ServerRuntimeState {
  /** Der Server führt wartende Läufe selbst aus (Scheduler mit Engine). */
  executes: boolean;
  /** Mindestens ein Anbieter dort kann jetzt Läufe ausführen. */
  ready: boolean;
  /** Ein Server hat geantwortet (sonst: keiner verbunden, zu alt oder nicht erreichbar). */
  reachable: boolean;
  calendarTriggers?: boolean;
  /** Zuletzt gefragt (ms); fehlt, solange keine Antwort da ist. */
  checkedAt?: number;
}

type Server = { url: string; token: string };
type Providers = { calendarTriggers?: boolean; executes?: boolean; providers?: { ready?: boolean }[] };

/** Hintergrund-Läufe gehören dem Server, wenn er sie ausführt und dort ein Anbieter bereit ist. */
export const runsOnServer = (s: ServerRuntimeState): boolean => s.executes && s.ready;

export class ServerRuntime {
  private state: ServerRuntimeState = { executes: false, ready: false, reachable: false };
  private readonly listeners = new Set<() => void>();
  private asked = 0;
  private pending: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly o: { server: () => Server | undefined; fetch?: typeof fetch; now?: () => number }) {}

  getState = (): ServerRuntimeState => this.state;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  /** Gehören Hintergrund-Läufe gerade dem Server? */
  owns = (): boolean => runsOnServer(this.state);

  /** Only a known, non-executing server releases work to the device. A failed probe cannot transfer ownership. */
  reservesQueue = (): boolean => !!this.o.server() && (!this.state.reachable || this.state.executes);

  /** Antwort von `GET /agents/v1/providers` übernehmen (auch aus Connections, die dieselbe Liste holt). */
  note(body: Providers | undefined, source?: Server) {
    // The Mac CLI can live on a different server from the workspace. Only a sync peer sees its queue.
    if (source) {
      const target = this.o.server();
      if (!target || source.url !== target.url || source.token !== target.token) return;
    }
    if (body && !Array.isArray(body.providers)) body = undefined;
    const next: ServerRuntimeState = { calendarTriggers: body?.calendarTriggers === true, executes: body?.executes === true, ready: (body?.providers ?? []).some((p) => p?.ready === true), reachable: body !== undefined, checkedAt: (this.o.now ?? Date.now)() };
    const same = next.calendarTriggers === this.state.calendarTriggers && next.executes === this.state.executes && next.ready === this.state.ready && next.reachable === this.state.reachable && this.state.checkedAt !== undefined;
    this.state = next;
    if (same) return;
    for (const fn of this.listeners) fn();
  }

  /** Den verbundenen Server fragen. Ohne Server, bei altem Server oder Netzfehler: die App führt aus. */
  refresh(): Promise<void> {
    const check = this.check();
    this.pending = check;
    return check;
  }

  /** Wait for the initial probe before claiming jobs, including a switch of sync servers mid-request. */
  async ownsAfterCheck(): Promise<boolean> {
    let check: Promise<void> | undefined;
    do {
      check = this.pending;
      await check;
    } while (check !== this.pending);
    return this.owns();
  }

  private async check(): Promise<void> {
    const s = this.o.server();
    const mine = ++this.asked;
    if (!s) { this.note(undefined); return; }
    let body: Providers | undefined;
    try {
      const reply = await (this.o.fetch ?? fetch)(`${s.url.replace(/\/+$/, "")}/agents/v1/providers`, {
        headers: { Authorization: `Bearer ${s.token}` }, signal: AbortSignal.timeout(10_000),
      });
      if (reply.ok) body = await reply.json() as Providers;
    } catch { /* Unreachable or invalid response. Keep the local runtime available. */ }
    if (mine === this.asked) this.note(body, s);
  }

  /** Alle fünf Minuten nachfragen (eine Anmeldung auf dem Server kann sich ändern). */
  start(everyMs = 5 * 60_000) {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), everyMs);
  }
}

let shared: ServerRuntime | undefined;
/** Für Hintergrundläufe zählt der Sync-Server des Workspaces. Die lokale CLI bleibt für den Chat verfügbar. */
export function serverRuntime(): ServerRuntime {
  if (shared) return shared;
  const rt = new ServerRuntime({ server: syncConfig.get });
  syncConfig.subscribe(() => { void rt.refresh(); });
  shared = rt;
  return rt;
}
