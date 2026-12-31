// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Plan „Based benutzbar machen“, Etappe 2b (12.12.2026): eine KI-Laufzeit. Mac-Test: Connections zeigte Claude,
// ChatGPT und Gemini als verbunden (auf dem Server), Routinen und Agenten scheiterten trotzdem mit „No model is set up“,
// weil die App sie selbst ausführte, mit ihrer eigenen, leeren Modellwahl, und nur solange sie offen war. Regel jetzt:
// Führt der verbundene Server Läufe aus (`executes`) und ist dort ein Anbieter bereit, gehören Hintergrund-Läufe
// (Unteragenten, Zeitpläne, Routinen) dem Server. Die App legt sie nur an und zeigt sie; sie beansprucht keine.
// Ohne Server bleibt alles wie bisher in der App.
import type { ServerProvider } from "../connections/serverAgents.js";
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
type ServerModel = { checking?: boolean; ref?: string; source?: "plan" | "server"; fix?: string };
type Providers = { calendarTriggers?: boolean; executes?: boolean; model?: ServerModel & { ready?: boolean }; providers?: Partial<ServerProvider>[] };

function loginHint(body: Providers) {
  return body.providers?.some(p => p?.id === "chatgpt") ?
    "On the server, run docker compose exec based codex login --device-auth to sign in." :
    "On the server, run docker compose exec based claude and enter /login.";
}

function resolveResponse(body?: Providers): ServerModel {
  if (!body) return { fix: "Can't reach the server. Check the connection in Sync & server." };
  const m = body.model;
  if (m?.ready === false) return { fix: typeof m.fix === "string" && m.fix || loginHint(body) };
  if (m?.ready === true && typeof m.ref === "string" && /^[-\w]+\/.+/.test(m.ref)) {
    if (m.source === "server" || (m.source === "plan" && /^(claude|chatgpt)\//.test(m.ref))) return { ref: m.ref, source: m.source };
  }
  // Der Server hat gewählt, aber etwas, das diese Fassung nicht kennt: nie still ein anderes Abo nehmen.
  if (m?.ready === true) return { fix: "This version of Based can't use the model chosen on your server. Update Based, or choose another model on the server." };
  // Ältere Server liefern nur die Liste. Ohne explizite Modellroute niemals einen Schlüssel voraussetzen.
  const plans = body.providers?.filter(p => p?.ready === true && (p.id === "claude" || p.id === "chatgpt"));
  const pinned = body.providers?.find(p => p?.isDefault);
  const plan = pinned ? plans?.find(p => p.id === pinned.id) : plans?.[0];
  return plan ? { ref: plan.id + "/auto", source: "plan" } : { fix: loginHint(body) };
}

/** Hintergrund-Läufe gehören dem Server, wenn er sie ausführt und dort ein Anbieter bereit ist. */
export const runsOnServer = (s: ServerRuntimeState): boolean => s.executes && s.ready;

export class ServerRuntime {
  private state: ServerRuntimeState = { executes: false, ready: false, reachable: false };
  private readonly listeners = new Set<() => void>();
  private asked = 0;
  private checked: Server | undefined;
  private providers: ServerProvider[] = [];

  providerList() {
    const model = this.serverModel();
    return !model || model.checking ? [] : this.providers;
  }
  private model: ServerModel | undefined;

  serverModel(): ServerModel | undefined {
    const current = this.o.server();
    if (!current) return undefined;
    return this.checked?.url === current.url && this.checked.token === current.token ? this.model : { checking: true };
  }
  private pending: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private again: ReturnType<typeof setTimeout> | undefined;
  private misses = 0;

  constructor(private readonly o: { server: () => Server | undefined; fetch?: typeof fetch; now?: () => number }) {}

  getState = (): ServerRuntimeState => this.state;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  /** Gehören Hintergrund-Läufe gerade dem Server? */
  owns = (): boolean => {
    const model = this.serverModel();
    return !!model && !model.checking && runsOnServer(this.state);
  };

  /** Only a known, non-executing server releases work to the device. A failed probe or the answer of a previous server cannot transfer ownership. */
  reservesQueue = (): boolean => !!this.o.server() && (!!this.serverModel()?.checking || !this.state.reachable || this.state.executes);

  /** Antwort von `GET /agents/v1/providers` übernehmen (auch aus Connections, die dieselbe Liste holt). */
  note(body: Providers | undefined, source?: Server) {
    // The Mac CLI can live on a different server from the workspace. Only a sync peer sees its queue.
    if (source) {
      const target = this.o.server();
      if (!target || source.url !== target.url || source.token !== target.token) return;
    }
    // Older servers omit executes. Invalid JSON shapes must not hand the queue to this device.
    if (!Array.isArray(body?.providers) || (body?.executes !== undefined && typeof body.executes !== "boolean")) body = undefined;
    const model = resolveResponse(body);
    const previous = this.serverModel();
    this.checked = this.o.server();
    const old = this.providers;
    this.providers = (body?.providers ?? []).filter((p): p is ServerProvider =>
      typeof p?.id === "string" && typeof p.ready === "boolean" && "summary" in p && typeof p.summary === "string");
    this.model = model;
    const next: ServerRuntimeState = { calendarTriggers: body?.calendarTriggers === true, executes: body?.executes === true, ready: (body?.providers ?? []).some((p) => p?.ready === true), reachable: body !== undefined, checkedAt: (this.o.now ?? Date.now)() };
    const same = JSON.stringify(old) === JSON.stringify(this.providers) && previous?.ref === model.ref && previous?.fix === model.fix && previous?.source === model.source && !previous?.checking && next.calendarTriggers === this.state.calendarTriggers && next.executes === this.state.executes && next.ready === this.state.ready && next.reachable === this.state.reachable && this.state.checkedAt !== undefined;
    this.state = next;
    if (same) return;
    for (const fn of this.listeners) fn();
  }

  disconnect() {
    this.asked++;
    this.note(undefined);
  }

  /** Den verbundenen Server fragen. Bei Netzfehlern bleibt die Warteschlange reserviert. */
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
    } catch { /* Keep the queue reserved until the sync server answers. */ }
    if (mine !== this.asked) return;
    this.note(body, s);
    // A JSON error page can still arrive with HTTP 200. Retry on the validated state.
    this.watch(this.state.reachable);
  }

  /**
   * Ist der Server weg (Neustart, Update), bald wieder fragen statt erst nach fünf Minuten: sonst steht am Chat
   * „Server offline“, während die Synchronisierung längst wieder läuft.
   */
  private watch(reached: boolean) {
    clearTimeout(this.again);
    this.misses = reached ? 0 : this.misses + 1;
    if (!reached && this.timer) this.again = setTimeout(() => void this.refresh(), Math.min(30_000, 2500 * 2 ** (this.misses - 1)));
  }

  /** Alle fünf Minuten nachfragen (eine Anmeldung auf dem Server kann sich ändern). */
  start(everyMs = 5 * 60_000) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.refresh(), everyMs);
    if (!this.pending || !this.serverModel()?.checking) void this.refresh();
  }
}

let shared: ServerRuntime | undefined;
/** Für Hintergrundläufe zählt der Sync-Server des Workspaces. Die lokale CLI bleibt für den Chat verfügbar. */
export function serverRuntime(): ServerRuntime {
  if (shared) return shared;
  const rt = new ServerRuntime({ server: syncConfig.get });
  syncConfig.subscribe(() => { void rt.refresh(); });
  globalThis.addEventListener?.("online", () => void rt.refresh());
  globalThis.addEventListener?.("offline", () => { rt.disconnect(); });
  globalThis.addEventListener?.("focus", () => { if (syncConfig.get()) void rt.refresh(); });
  shared = rt;
  return rt;
}
