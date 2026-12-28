// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Andere Programme, die auf diesem Rechner Coding-Agenten führen (28.12.2026). Je Programm ein Anschluss
// (`HostConnector`); hier steht, was für alle gilt: einschalten, die Liste frisch halten, Aufgaben starten, sich merken,
// welcher Agent an welcher Aufgabe arbeitet, und den Lauf an der Aufgabe nachführen.
import { existsSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkspaceStore } from "@based/core";
import { AgentStore, cliRefusal, CodingError, followCodingRun, HOST_NAMES, hostSession, isHostID, isRunFinished, pathWithin, type CodingSessions, type CodingWork, type HostAgent, type HostID, type HostProgram, type HostView } from "@based/brain";
import { z } from "zod";
import { workOf } from "./coding-work.js";
import { ensureRuntimeDir, type RuntimeAccounts } from "./runtime-accounts.js";
import { error, json, type Router } from "./router.js";
import type { Logger } from "./log.js";

export interface HostStart { program: string; folder: string; text: string; title: string; worktree: boolean }

export interface HostConnector {
  readonly id: HostID;
  programs(): HostProgram[];
  /** Agenten in freigegebenen Ordnern. Wirft einen `CodingError`, wenn das Programm nicht erreichbar ist. */
  list(): Promise<HostAgent[]>;
  /** Meldet Änderungen, bis die Verbindung endet. Ohne das wird regelmäßig nachgesehen. */
  watch?(changed: () => void, signal: AbortSignal): Promise<void>;
  start(o: HostStart): Promise<{ id: string; folder: string }>;
  read(id: string): Promise<string>;
  send(id: string, text: string): Promise<void>;
  /** Den Agenten im Programm nach vorn holen. */
  open?(id: string): Promise<void>;
  /** Den laufenden Zug beenden, die Sitzung bleibt offen. */
  stop?(id: string): Promise<void>;
}

/** Der echte Ordner, wenn er in einem für Coding freigegebenen liegt. */
export function allowedFolder(coding: CodingSessions, dir: string): string | undefined {
  try {
    const path = realpathSync(dir);
    return dir && coding.roots.some((r) => pathWithin(realpathSync(r), path)) ? path : undefined;
  } catch { return undefined; }
}

const text = z.string().trim().min(1).max(60_000).transform((x) => x.replaceAll("\r\n", "\n")).refine((x) => !/\p{Cc}/u.test(x.replace(/[\n\t]/g, "")));
const agent = z.string().min(1).max(200);
const request = z.discriminatedUnion("action", [
  z.object({ action: z.literal("enable"), value: z.boolean() }),
  z.object({ action: z.enum(["read", "open", "stop"]), agent }),
  z.object({ action: z.literal("send"), agent, text }),
  z.object({ action: z.literal("start"), program: z.string().max(60), folder: z.string().max(2048), text, title: z.string().max(400), worktree: z.boolean(), work: z.unknown().optional() }),
]);

/** `title`: die Aufgabe, damit der Agent in der Liste nach ihr heißt. */
interface Link extends CodingWork { folder: string; title?: string }
/** So lange schweigt ein nicht erreichbares Programm, bevor wieder nachgesehen wird. */
const RETRY_MS = 5_000;
const POLL_MS = 5_000;
/** Ohne offene App und ohne laufende Aufgabe wird nicht nachgesehen. */
const IDLE_AFTER_MS = 60_000;

interface Entry { connector: HostConnector; agents: HostAgent[]; problem?: string; loop?: AbortController; look?: () => void }

export class AgentHosts {
  private readonly entries: Entry[];
  private readonly linksFile: string;
  private links: Partial<Record<HostID, Record<string, Link>>> = {};
  private version = 1;
  private readonly waiting = new Set<() => void>();
  private askedAt = 0;
  private tracker: { agents: AgentStore } | undefined;
  private readonly seen = new Map<string, string>();
  constructor(private readonly coding: CodingSessions, private readonly profiles: RuntimeAccounts, connectors: readonly HostConnector[], private readonly log: Logger, private readonly times = { retry: RETRY_MS, poll: POLL_MS, idle: IDLE_AFTER_MS }) {
    this.entries = connectors.map((connector) => ({ connector, agents: [] }));
    this.linksFile = join(profiles.root, "host-links.json");
    try {
      const raw = JSON.parse(readFileSync(this.linksFile, "utf8")) as Record<string, Record<string, Link>>;
      for (const [id, links] of Object.entries(raw)) if (isHostID(id)) this.links[id] = links;
    } catch { /* noch keine */ }
    for (const e of this.entries) if (this.enabled(e)) this.wake(e);
  }

  private flag(id: HostID) { return join(this.profiles.root, id + "-enabled"); }
  private enabled(e: Entry) { return existsSync(this.flag(e.connector.id)); }
  private entry(id: string | undefined): Entry {
    const e = this.entries.find((x) => x.connector.id === id);
    if (!e) throw new CodingError("This server does not know that program.", 404);
    return e;
  }

  private requireAllowed(e: Entry) {
    const id = e.connector.id;
    if (!this.enabled(e)) throw new CodingError(`${HOST_NAMES[id]} is off.`, 409);
    const reason = cliRefusal({ id, name: HOST_NAMES[id], enabled: true, command: id, args: [], icon: "", env: {}, note: "" });
    if (reason) throw new CodingError(reason, 403);
  }

  view(): { version: number; hosts: HostView[]; place?: string } {
    return {
      version: this.version, ...(this.coding.workspace && { place: this.coding.workspace.place }),
      hosts: this.entries.map((e) => {
        const enabled = this.enabled(e), id = e.connector.id;
        return { id, enabled, ...(enabled && e.problem ? { problem: e.problem } : {}), ...(e.connector.stop ? {} : { cannot: ["stop" as const] }), programs: enabled && !e.problem ? e.connector.programs() : [], agents: enabled ? e.agents.map((a) => this.linked(id, a)) : [] };
      }),
    };
  }
  private linked(host: HostID, a: HostAgent): HostAgent {
    const link = this.links[host]?.[a.id];
    return link ? { ...a, ...(link.title ? { title: link.title } : {}), work: { rowID: link.rowID, runID: link.runID, tracked: this.coding.workspace?.hasTask(link.rowID) ?? false } } : a;
  }

  /** Long-Poll wie bei den Sitzungen: kommt zurück, sobald sich etwas geändert hat. */
  async changes(since: number, waitMs: number, signal?: AbortSignal) {
    this.askedAt = Date.now();
    for (const e of this.entries) if (this.enabled(e)) this.wake(e);
    if (since === this.version && waitMs > 0 && !signal?.aborted) await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); this.waiting.delete(done); signal?.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, waitMs);
      this.waiting.add(done);
      signal?.addEventListener("abort", done);
    });
    this.askedAt = Date.now();
    return this.view();
  }
  private changed() {
    this.version++;
    for (const f of [...this.waiting]) f();
  }

  private put(e: Entry, next: { agents: HostAgent[]; problem?: string }) {
    const same = JSON.stringify([e.agents, e.problem]) === JSON.stringify([next.agents, next.problem]);
    e.agents = next.agents;
    if (next.problem) e.problem = next.problem; else delete e.problem;
    if (!same) this.changed();
    this.follow(e);
  }

  private async refresh(e: Entry): Promise<boolean> {
    try {
      const agents = await e.connector.list();
      if (this.enabled(e)) this.put(e, { agents });
      return true;
    } catch (x) {
      const problem = x instanceof CodingError ? x.message : `${HOST_NAMES[e.connector.id]} did not answer as expected. Check its version.`;
      // Eine Pause der Verbindung beendet keine Aufgabe: Was dort läuft, läuft weiter.
      if (this.enabled(e)) this.put(e, { agents: [], problem });
      return false;
    }
  }

  private wanted(e: Entry) {
    return Date.now() - this.askedAt < this.times.idle || this.openLinks(e.connector.id).length > 0;
  }
  private openLinks(id: HostID): [string, Link][] {
    const t = this.tracker;
    return Object.entries(this.links[id] ?? {}).filter(([, l]) => { const run = t?.agents.run(l.runID); return run !== undefined && !isRunFinished(run.data.status); });
  }

  private wake(e: Entry) {
    if (e.loop) { e.look?.(); return; }
    const loop = e.loop = new AbortController(), { signal } = loop;
    const pause = (ms: number) => new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, ms);
      timer.unref?.();
      signal.addEventListener("abort", done);
    });
    void (async () => {
      do {
        const ok = await this.refresh(e);
        if (signal.aborted) return;
        if (ok && e.connector.watch) {
          let busy = false, again = false;
          const look = () => {
            if (busy) { again = true; return; }
            busy = true;
            void this.refresh(e).finally(() => { busy = false; if (again) { again = false; look(); } });
          };
          const started = Date.now();
          await e.connector.watch(look, signal).catch(() => undefined);
          // Endet die Verbindung sofort wieder, nicht im Kreis neu verbinden.
          await pause(Date.now() - started < 1_000 ? Math.min(1_000, this.times.retry) : 50);
        } else await pause(ok ? this.times.poll : this.times.retry);
      } while (!signal.aborted && this.wanted(e));
      if (e.loop === loop) delete e.loop;
    })();
  }

  private saveLinks() {
    ensureRuntimeDir(this.coding, this.profiles.root);
    const next = this.linksFile + ".new";
    writeFileSync(next, JSON.stringify(this.links), { mode: 0o600 });
    renameSync(next, this.linksFile);
  }
  private unlink(host: HostID, agentID: string) {
    const links = this.links[host];
    if (!links?.[agentID]) return;
    delete links[agentID];
    try { this.saveLinks(); } catch { /* steht beim nächsten Mal wieder da und wird wieder entfernt */ }
  }

  /** Den Workspace dieses Servers nutzen: Läufe an Aufgaben nachführen, auch ohne offene App. */
  track(store: WorkspaceStore): () => void {
    const agents = new AgentStore(store);
    this.tracker = { agents };
    const stop = store.observe((change) => queueMicrotask(() => {
      for (const e of this.entries) for (const [id, link] of Object.entries(this.links[e.connector.id] ?? {})) {
        if (!change.keys.includes(`block:${link.runID}`)) continue;
        // Eben in Based gestoppt: Der Agent hört auf, seine Sitzung bleibt offen.
        if (agents.run(link.runID)?.data.status === "cancelled" && e.agents.find((a) => a.id === id)?.state === "working") void e.connector.stop?.(id).catch(() => undefined);
        this.seen.delete(link.runID);
        this.follow(e);
      }
    }));
    for (const e of this.entries) if (this.enabled(e) && this.openLinks(e.connector.id).length) this.wake(e);
    return () => { stop(); this.tracker = undefined; };
  }

  private follow(e: Entry) {
    if (e.problem || !this.enabled(e)) return;
    const host = e.connector.id;
    for (const [id, link] of Object.entries(this.links[host] ?? {})) {
      const a = e.agents.find((x) => x.id === id);
      const key = JSON.stringify(a ? [a.state, a.answered === true] : "gone");
      if (this.tracker?.agents.run(link.runID) && this.seen.get(link.runID) !== key) {
        this.seen.set(link.runID, key);
        try { followCodingRun(this.tracker.agents, link.runID, a && hostSession(a)); }
        catch (x) { this.log.warning("host run not updated", { error: x instanceof Error ? x.name : "unknown" }); }
      }
      if (!a) this.unlink(host, id);
    }
  }

  async act(id: string | undefined, raw: unknown): Promise<unknown> {
    const e = this.entry(id), req = request.parse(raw), host = e.connector.id;
    if (req.action === "enable") {
      if (req.value && !this.enabled(e)) {
        ensureRuntimeDir(this.coding, this.profiles.root);
        writeFileSync(this.flag(host), "1", { flag: "wx", mode: 0o600 });
        this.askedAt = Date.now();
        this.wake(e);
      } else if (!req.value && this.enabled(e)) {
        unlinkSync(this.flag(host));
        e.loop?.abort();
        delete e.loop;
        e.agents = [];
        delete e.problem;
      }
      this.changed();
      return { enabled: this.enabled(e) };
    }
    this.requireAllowed(e);
    if (req.action === "start") {
      const folder = allowedFolder(this.coding, req.folder);
      if (!folder || !e.connector.programs().some((p) => p.id === req.program)) throw new CodingError("Choose an enabled program and allowed folder.", 403);
      const started = await e.connector.start({ program: req.program, folder, text: req.text, title: req.title, worktree: req.worktree });
      const work = workOf(req.work);
      if (work) {
        this.links[host] = { ...this.links[host], [started.id]: { ...work, folder: started.folder, title: req.title } };
        this.saveLinks();
      }
      await this.refresh(e);
      this.wake(e);
      return { id: started.id, folder: started.folder, place: this.coding.workspace?.place, tracked: !!work && (this.coding.workspace?.hasTask(work.rowID) ?? false) };
    }
    if (req.action === "read") return { text: await e.connector.read(req.agent) };
    if (req.action === "open") {
      if (!e.connector.open) throw new CodingError(`Open ${HOST_NAMES[host]} yourself: it offers no way to do that from here.`, 409);
      await e.connector.open(req.agent);
    } else if (req.action === "send") { await e.connector.send(req.agent, req.text); await this.refresh(e); }
    else {
      if (!e.connector.stop) throw new CodingError(`Stop it in ${HOST_NAMES[host]}: it offers no way to do that from here.`, 409);
      await e.connector.stop(req.agent);
    }
    return { ok: true };
  }

  dispose() { for (const e of this.entries) { e.loop?.abort(); delete e.loop; } for (const f of [...this.waiting]) f(); }
}

export function registerAgentHosts(router: Router, hosts: AgentHosts, longPollMs: number) {
  const guard = async (caller: { kind: string } | undefined, f: () => Promise<unknown>) => {
    if (caller?.kind !== "owner") return error("Owner access required", 403);
    try { return json(await f()); }
    catch (e) { return e instanceof CodingError ? error(e.message, e.status) : error("Check your selection and the program's version.", 409); }
  };
  router.add("GET", "/coding/hosts", ({ url, signal, caller }) => guard(caller, () => {
    const wait = Number(url.searchParams.get("wait") ?? 0);
    return hosts.changes(Number(url.searchParams.get("since") ?? 0), Number.isFinite(wait) && wait > 0 ? Math.min(wait, longPollMs) : 0, signal);
  }));
  router.add("POST", "/coding/hosts/:id", ({ params, body, caller }) => guard(caller, () => hosts.act(params.id, JSON.parse(body.toString()))), { bodyLimit: 300_000 });
}
