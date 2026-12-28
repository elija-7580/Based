// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten in anderen Programmen (Herdr, T3 Code, Orca; 28.12.2026): Stand vom Server, eine Aufgabe dort beginnen und,
// wenn der Server diesen Workspace nicht kennt, ihren Lauf von hier aus nachführen. Der Anschluss selbst steht im
// Server (apps/server/src/agent-hosts.ts), gerechnet wird im Kern wie bei Sitzungen in Based (work.ts).
import { makeRecordID } from "@based/core";
import { HOST_NAMES, hostSession, isHostID, isRunFinished, type CodingRunSession, type HostAgent, type HostID, type HostView } from "@based/brain";
import type { CircleState } from "@based/ui";
import type { StoreClient } from "../worker/client.js";
import { runtimeRequest } from "./Accounts.js";

export interface HostsState { hosts: readonly HostView[]; place?: string; version: number; loaded: boolean }
interface Target { url: string; token: string; fetch?: typeof fetch }

const WAIT_MS = 25_000, RETRY_MS = 5_000, RETRY_MAX_MS = 60_000;
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
  const timer = setTimeout(done, ms);
  signal.addEventListener("abort", done);
});

export class HostsModel {
  private state: HostsState = { hosts: [], version: 0, loaded: false };
  private readonly listeners = new Set<() => void>();
  private watchers = 0;
  private loop: AbortController | undefined;
  constructor(private readonly target: Target, private readonly retryMs = RETRY_MS) {}
  getState = () => this.state;
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };

  /** Frisch halten, solange jemand hinsieht. */
  watch(): () => void {
    this.watchers++;
    this.wake();
    let open = true;
    return () => { if (!open) return; open = false; if (--this.watchers === 0) this.stop(); };
  }
  stop() { this.loop?.abort(); this.loop = undefined; }

  async refresh(): Promise<void> { this.put(await this.get(0)); }

  async act<T = unknown>(host: HostID, body: object): Promise<T> {
    return runtimeRequest<T>(this.target, "hosts/" + host, body);
  }
  async enable(host: HostID, value: boolean): Promise<void> {
    await this.act(host, { action: "enable", value });
    await this.refresh();
    if (this.watchers) this.wake();
  }

  private async get(wait: number, signal?: AbortSignal): Promise<HostsState> {
    const go = this.target.fetch ?? fetch;
    const r = await runtimeRequest<{ version: number; place?: string; hosts: HostView[] }>(
      { ...this.target, fetch: (u, i) => go(u, { ...i, ...(signal && { signal }) }) }, `hosts?since=${wait ? this.state.version : 0}&wait=${wait}`);
    return { hosts: Array.isArray(r.hosts) ? r.hosts.filter((h) => isHostID(h.id)) : [], version: r.version, loaded: true, ...(r.place ? { place: r.place } : {}) };
  }
  private put(next: HostsState) {
    if (this.state.loaded && next.version === this.state.version && next.place === this.state.place) return;
    this.state = next;
    for (const f of [...this.listeners]) f();
  }
  private wake() {
    if (this.loop) return;
    const loop = this.loop = new AbortController(), { signal } = loop;
    void (async () => {
      let retry = this.retryMs, wait = 0;
      while (!signal.aborted) {
        try {
          const next = await this.get(wait, signal);
          if (signal.aborted) return;
          this.put(next);
          retry = this.retryMs;
          // Nichts eingeschaltet: nicht weiter fragen, das Einschalten weckt wieder.
          if (!next.hosts.some((h) => h.enabled)) break;
          wait = WAIT_MS;
        } catch {
          // Älterer Server oder keine Verbindung: der letzte Stand bleibt stehen.
          await pause(retry, signal);
          retry = Math.min(retry * 2, RETRY_MAX_MS);
          wait = 0;
        }
      }
      if (this.loop === loop) this.loop = undefined;
    })();
  }
}

let shared: { key: string; model: HostsModel } | undefined;
export function hostsModelFor(c: { url: string; token: string }): HostsModel {
  const key = `${c.url}\n${c.token}`;
  if (shared?.key !== key) {
    shared?.model.stop();
    shared = { key, model: new HostsModel({ url: c.url, token: c.token }) };
  }
  return shared.model;
}

/** In der Adresse steht das Programm vor der Kennung: `#coding/herdr:…`. */
export const hostAddress = (host: HostID, agent: string) => `${host}:${agent}`;
export function hostOfAddress(session: string | undefined): { host: HostID; agent: string } | undefined {
  const at = session?.indexOf(":") ?? -1, host = session?.slice(0, at);
  return at > 0 && isHostID(host) ? { host, agent: session!.slice(at + 1) } : undefined;
}

export const HOST_STATE: Record<HostAgent["state"], { word: string; circle: CircleState }> = {
  working: { word: "Working", circle: "running" }, needs: { word: "Needs you", circle: "needs" }, ready: { word: "Ready", circle: "open" }, unknown: { word: "Starting", circle: "open" },
};

/** In einem anderen Programm beginnen, mit oder ohne Aufgabe. Rückgabe: Adresse des neuen Agenten. */
export async function startInHost(hosts: HostsModel, host: HostID, input: { program: string; folder: string; worktree: boolean }, message: string, on?: { client: StoreClient; rowID: string; title: string }): Promise<string> {
  const start = (text: string, title: string, work?: object) => hosts.act<{ id: string; folder: string; place?: string }>(host, { action: "start", ...input, text, title, ...(work && { work }) });
  if (!on) {
    const s = await start(message, message.split("\n")[0]!.slice(0, 80));
    await hosts.refresh().catch(() => undefined);
    return hostAddress(host, s.id);
  }
  const { client, rowID } = on, runID = makeRecordID();
  const brief = await client.agents<string>({ op: "codingBrief", runID, rowID, elsewhere: true, instructions: message });
  const s = await start(brief, on.title, { rowID, runID });
  // Erst der neue Stand, dann der Lauf: Sonst sähe es kurz so aus, als sei sein Agent schon wieder weg.
  await hosts.refresh().catch(() => undefined);
  const program = hosts.getState().hosts.find((h) => h.id === host)?.programs.find((p) => p.id === input.program), name = program?.agent ?? program?.name ?? HOST_NAMES[host];
  await client.agents({ op: "startCodingRun", runID, rowID, agentName: name, coding: { session: s.id, folder: s.folder, host, ...(s.place ? { place: s.place } : {}) }, instructions: message });
  followHostWork(client, hosts);
  return hostAddress(host, s.id);
}

const followed = new WeakMap<HostsModel, StoreClient>();

/** Läufe nachführen, die der Server nicht selbst führt, bis die App schließt (wie `followCodingWork`). */
export function followHostWork(client: StoreClient, hosts: HostsModel): void {
  if (followed.get(hosts) === client) return;
  followed.set(hosts, client);
  const seen = new Map<string, string>(), open = new Set<string>(), missing = new Set<string>();
  let release: (() => void) | undefined;
  const put = (runID: string, session?: CodingRunSession) => {
    const key = JSON.stringify(session ? [session.id, session.state, session.asking, session.eventCount] : "gone");
    if (seen.get(runID) === key) return;
    seen.set(runID, key);
    client.agents({ op: "followCodingRun", runID, ...(session ? { session } : {}) }).catch(() => { seen.delete(runID); });
  };
  const look = () => {
    const s = hosts.getState(), runs = client.getState().agents?.runs;
    if (!runs || client.getState().status.state === "readonly") return;
    const here = runs.filter((r) => r.data.coding?.host && (!s.loaded || r.data.coding.place === s.place));
    if (s.loaded) for (const h of s.hosts) {
      if (!h.enabled || h.problem) continue;
      for (const run of here) {
        if (run.data.coding!.host !== h.id) continue;
        const a = h.agents.find((x) => x.work?.runID === run.id || x.id === run.data.coding!.session), tracked = a?.work?.tracked;
        if (tracked) continue;
        if (!isRunFinished(run.data.status)) open.add(run.id);
        // Eben in Based gestoppt: der Agent hört auf, seine Sitzung bleibt offen.
        else if (open.delete(run.id) && run.data.status === "cancelled" && a?.state === "working") void hosts.act(h.id, { action: "stop", agent: a.id }).catch(() => undefined);
        if (isRunFinished(run.data.status)) continue;
        if (a) { missing.delete(run.id); put(run.id, hostSession(a)); }
        else if (missing.has(run.id)) put(run.id);
        // Der Lauf kann vor dem neuen Stand da sein: erst nach einem frischen Blick gilt der Agent als weg.
        else void hosts.refresh().then(() => { missing.add(run.id); look(); }, () => undefined);
      }
    }
    if (here.some((r) => !isRunFinished(r.data.status))) release ??= hosts.watch();
    else { const f = release; release = undefined; f?.(); }
  };
  hosts.subscribe(look);
  client.subscribe(look);
  look();
}
