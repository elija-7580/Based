// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Verbindungen des Servers (shared-accounts.ts) als Werkzeuge für Agenten und Abo-Chats. Namen wie in der App
// (`mcp__<verbindung>__<werkzeug>`), damit Regeln überall gleich greifen. Wer was darf, wird bei jedem Aufruf neu
// geprüft: Schalter „Let agents use it“, Liste des Agenten, Liste des Projekts.
import { addressOf, answerOnly, AgentStore, companyCall, connectionsFor, defaultMainAgent, listConnections, MAIN_AGENT_ID, pagePathCandidates, Permissions, readsForeign, returnsForeign, startsForeign, touchedPages, type AgentData, type Connection, type ProjectData, type ToolHost, type ToolResult, isCheckIn } from "@based/brain";
import { httpTransport, McpConnection, McpToolHost } from "@based/brain/mcp";
import { trashedPages, type JSONValue, type WorkspaceStore } from "@based/core";
import { drivePermits, driveReads } from "./google-drive.js";
import type { SharedAccounts } from "./shared-accounts.js";
import type { ToolRead } from "./tool-reads.js";

/** `{}` = der Mensch selbst im Chat: alle eingeschalteten Verbindungen. `undefined` = keine. */
export type ConnectionScope = { agent?: AgentData; project?: ProjectData };
type ScopeNow = () => ConnectionScope | undefined;

const WAIT_MS = 8000;
const IDLE_MS = 10 * 60_000;
const RETRY_MS = 30_000;

interface Live { lifetime: AbortSignal; url: string; name: string; conn: McpConnection; ready: Promise<unknown>; used: number; waited: boolean }

/** Was der laufende Lauf gerade darf; endet er oder verschwindet sein Agent, nichts mehr. */
export function runScope(store: WorkspaceStore, runID: string): (ConnectionScope & { agent: AgentData; foreign?: boolean }) | undefined {
  const agents = new AgentStore(store);
  const run = agents.run(runID)?.data;
  if (run?.status !== "running") return undefined;
  const main = agents.main() ?? defaultMainAgent();
  const own = run.agentID && run.agentID !== MAIN_AGENT_ID ? agents.agents().find((a) => a.id === run.agentID)?.data : undefined;
  if (run.agentID && run.agentID !== MAIN_AGENT_ID && !own) return undefined;
  const { connections: _main, ...base } = main;
  const agent = own ? { ...base, permissions: own.permissions ?? main.permissions, ...(own.connections ? { connections: own.connections } : {}) } : main;
  // Mit fremdem Text gestartet (Auslöser): Dauerhafte Freigaben zählen dann nicht.
  const foreign = startsForeign(run) ? { foreign: true } : {};
  if (!run.projectID) return { agent, ...foreign };
  const project = agents.projects().find((p) => p.id === run.projectID)?.data;
  return project?.status === "active" ? { agent, project, ...foreign } : undefined;
}

/**
 * Verbote aus den Regeln von Agent und Projekt eines Laufs, mit den Angaben und Seiten des Aufrufs; die des Hauptagenten
 * prüft `mcpRuleRefusal`. `asks`: der Aufruf wird ohnehin zur Rückfrage im Eingang. Sonst kann niemand antworten, und eine
 * ask-Regel heißt nein.
 */
function rulesRefusal(store: WorkspaceStore, layers: readonly (string | undefined)[], tool: string, asks: boolean, input: unknown): string | undefined {
  const rules = layers.filter((r) => r?.trim());
  if (!rules.length) return undefined;
  const ids = tool === "empty_trash" ? trashedPages(store).map((b) => b.id) : touchedPages(input);
  const call = companyCall(tool, input, ids.flatMap((id) => pagePathCandidates(store, id)));
  for (const text of rules) {
    const effect = Permissions.from(text!).ownRules(call)?.effect;
    if (effect === "deny") return "Not allowed by the permission rules in Based.";
    if (effect === "ask" && !asks) return "Not allowed: a permission rule in Based says to ask first, and this run cannot ask. Tell the user that this step needs their approval.";
  }
  return undefined;
}

export function scopeRefusal(store: WorkspaceStore, scope: ConnectionScope | undefined, tool: string, asks: boolean, input: unknown): string | undefined {
  if (!scope) return "This run has ended.";
  return rulesRefusal(store, [scope.agent?.permissions?.rules, scope.project?.permissions], tool, asks, input);
}

/**
 * Läufe über ein Abo rufen die Werkzeuge des Workspaces über `/mcp?run=`: auch dort gelten die Regeln ihres Agenten und
 * Projekts, und wer fremden Text gelesen hat, legt keine Routine ohne Rückfrage an (wie im AgentRunner).
 */
export class RunRules {
  constructor(private readonly store: WorkspaceStore, private readonly readsOthers: (read: ToolRead) => boolean = () => false) {}

  /** Der Hauptagent sieht von selbst nach (checkIn.ts): Ein solcher Lauf ändert nichts und fragt niemanden. */
  lookOnly(runID: string, writes: boolean): string | undefined {
    const run = writes ? new AgentStore(this.store).run(runID)?.data : undefined;
    return run && (isCheckIn(run) || answerOnly(run)) ? "Not allowed: this run only looks around and changes nothing." : undefined;
  }

  /** Die Regeln des letzten Laufs, bis sich im Workspace etwas ändert: eine Seitenliste fragt sie für jede Seite. */
  private last: { runID: string; revision: number; layers: readonly (string | undefined)[] } | undefined;

  refusal(runID: string, tool: string, asks: boolean, input: unknown): string | undefined {
    if (tool === "delegate_task" || tool === "start_background_task") {
      const blocked = this.lookOnly(runID, true);
      if (blocked) return blocked;
    }
    const { revision } = this.store;
    if (this.last?.runID !== runID || this.last.revision !== revision) this.last = { runID, revision, layers: this.layers(runID) };
    return rulesRefusal(this.store, this.last.layers, tool, asks, input);
  }

  private layers(runID: string): readonly (string | undefined)[] {
    const agents = new AgentStore(this.store), run = agents.run(runID)?.data;
    if (!run) return [];
    const own = run.agentID && run.agentID !== MAIN_AGENT_ID ? agents.agents().find((a) => a.id === run.agentID)?.data : undefined;
    const project = run.projectID ? agents.projects().find((p) => p.id === run.projectID)?.data : undefined;
    return [own?.permissions?.rules, project?.permissions];
  }

  /** Steht am Lauf, nicht im Speicher: es gilt auch nach einem Neustart und für die Läufe, die er weitergibt. */
  note(runID: string, tool: string, output: string, input: unknown) {
    const agents = new AgentStore(this.store), run = agents.run(runID)?.data;
    if (!run) return;
    if (!run.foreign && (readsForeign(tool) || returnsForeign(tool, output) || this.readsOthers({ input, output }))) agents.updateRun(runID, { foreign: true });
  }

  /** In derselben Transaktion wie das Werkzeug, das Läufe oder Pläne anlegt. */
  pass(runID: string, tool: string, output: string) {
    new AgentStore(this.store).passForeign(runID, tool, output);
  }

  askRoutine(runID: string): boolean {
    const run = new AgentStore(this.store).run(runID)?.data;
    return !run || run.agentID !== MAIN_AGENT_ID || !!run.projectID || startsForeign(run);
  }
}

export class SharedConnectionTools {
  private readonly live = new Map<string, Live>();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private readonly store: WorkspaceStore, private readonly shared: SharedAccounts, private readonly now: () => number = Date.now) {
    this.timer = setInterval(() => this.sweep(), 60_000);
    this.timer.unref?.();
  }

  /** Alle Verbindungen, deren Anmeldung hier liegt, in fester Reihenfolge (davon hängen die Namen ab). */
  private records(): Connection[] {
    return listConnections(this.store).filter((c) => (c.data.transport === "http" || c.data.service === "program") && this.shared.has(c));
  }
  private allowed(scope: ScopeNow, id: string): boolean {
    const now = scope();
    return !!now && connectionsFor(this.records(), now).some((c) => c.id === id);
  }
  private drop(id: string) {
    const l = this.live.get(id);
    this.live.delete(id);
    void l?.conn.close();
  }
  private sweep() {
    const known = new Map(this.records().map((c) => [c.id, c]));
    for (const [id, l] of this.live) if (this.now() - l.used > IDLE_MS || !known.has(id)) this.drop(id);
  }

  private open(c: Connection): Live {
    const cur = this.live.get(c.id);
    const stale = cur && (cur.lifetime.aborted || cur.url !== addressOf(c) || cur.name !== c.name || this.now() - cur.used > IDLE_MS || (cur.conn.status === "failed" && this.now() - cur.used > RETRY_MS));
    if (cur && !stale) { if (cur.conn.status !== "failed") cur.used = this.now(); return cur; }
    if (cur) this.drop(c.id);
    const fetch = this.shared.fetchFor(c.id);
    const conn = new McpConnection(c.name, () => httpTransport(addressOf(c)!, { fetch }), { timeoutMs: 60_000 });
    const next: Live = { lifetime: this.shared.toolLifetime(c.id), url: addressOf(c)!, name: c.name, conn, ready: conn.connect().catch(() => undefined), used: this.now(), waited: false };
    this.live.set(c.id, next);
    return next;
  }

  /**
   * Werkzeuge für `scope`. Eine langsame Gegenseite hält den Lauf höchstens acht Sekunden auf, ihre Werkzeuge
   * fehlen dann. Nicht erlaubte Verbindungen werden gar nicht erst geöffnet, belegen aber ihren Namen.
   */
  async host(scope: ScopeNow, waitMs = WAIT_MS): Promise<ToolHost | undefined> {
    const records = this.records();
    const now = scope();
    if (!now) return undefined;
    const use = new Map(connectionsFor(records, now).map((c) => [c.id, this.open(c)]));
    if (!use.size) return undefined;
    // Auf jeden Verbindungsaufbau wird nur einmal so lange gewartet: eine CLI stellt mehrere Anfragen hintereinander.
    const open = [...use.values()].filter((l) => !l.waited && l.conn.status !== "ready");
    if (open.length) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>((r) => { timer = setTimeout(() => { for (const l of open) l.waited = true; r(); }, waitMs); });
      await Promise.race([Promise.all(open.map((l) => l.ready)), late]);
      clearTimeout(timer);
    }
    const conns = records.map((c) => ({ id: c.id, conn: use.get(c.id)?.conn ?? new McpConnection(c.name, () => { throw new Error("Not allowed."); }) }));
    const tools = new McpToolHost(conns.map((c) => c.conn));
    const idOf = (name: string) => conns.find((c) => tools.belongsTo(name, c.conn))?.id;
    const gone: ToolResult = { text: "Connection access changed.", isError: true };
    // Google Drive: was KI dort darf, steht am Server und gilt für jeden Aufruf neu. Änderungen fragen in jedem Modus.
    const isDrive = (name: string) => { const id = idOf(name); return id !== undefined && this.shared.driveAccess(id) !== undefined; };
    const toolOf = (name: string) => tools.origin(name)?.tool ?? name;
    const permitted = (name: string) => {
      const id = idOf(name), access = id === undefined ? undefined : this.shared.driveAccess(id);
      return access === undefined || drivePermits(access, toolOf(name), !tools.isWrite(name));
    };
    // Eigene Dienste kennt Based nicht: was dort etwas ändert, fragt auch, wenn der Agent sonst frei arbeitet.
    const isOwn = (name: string) => { const id = idOf(name); return records.some((c) => c.id === id && c.data.service !== undefined); };
    const isWrite = (name: string) => tools.isWrite(name) && !(isDrive(name) && driveReads(toolOf(name), false));
    const latest = scope();
    if (!latest) return undefined;
    const allowed = new Set(connectionsFor(this.records(), latest).map(c => c.id));
    const specs = tools.specs.filter((s) => {
      const id = idOf(s.name);
      return id && allowed.has(id) && use.get(id)?.lifetime.aborted === false && permitted(s.name);
    });
    if (!specs.length) return undefined;
    return {
      specs,
      isWrite,
      asks: (name) => (isDrive(name) || isOwn(name)) && isWrite(name),
      call: async (name: string, input: JSONValue, signal?: AbortSignal) => {
        const id = idOf(name);
        if (!id) return { text: `Unknown tool ${name}`, isError: true };
        if (!permitted(name)) return { text: "Google Drive access in Based does not allow this.", isError: true };
        const l = this.live.get(id);
        if (!l || l.lifetime.aborted || l !== use.get(id) || !this.allowed(scope, id)) return gone;
        l.used = this.now();
        const result = await tools.call(name, input, signal ? AbortSignal.any([signal, l.lifetime]) : l.lifetime);
        return !l.lifetime.aborted && permitted(name) && this.allowed(scope, id) ? result : gone;
      },
    };
  }

  /** Kennung der Verbindung hinter einem Werkzeugnamen: eine Freigabe gilt nur für genau diese. */
  connectionOf(name: string): string | undefined {
    const records = this.records();
    // Derselbe Weg wie oben, mit einem Platzhalter-Werkzeug je Verbindung: nur das Kürzel zählt.
    const conns = records.map((c) => {
      const conn = new McpConnection(c.name, () => { throw new Error("unused"); });
      conn.tools = [{ name: "x", description: "", inputSchema: {}, readOnly: true }];
      return { id: c.id, conn };
    });
    const tools = new McpToolHost(conns.map((c) => c.conn));
    for (const c of conns) {
      const spec = tools.specs.find((s) => tools.belongsTo(s.name, c.conn));
      if (spec && name.startsWith(spec.name.slice(0, -1))) return c.id;
    }
    return undefined;
  }

  close() {
    clearInterval(this.timer);
    for (const id of [...this.live.keys()]) this.drop(id);
  }
}
