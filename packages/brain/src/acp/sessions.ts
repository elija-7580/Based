// BSD-223 Teil 2: mehrere Coding-Agent-Sitzungen auf einem Rechner (Server oder Desktop-Sidecar). Plattformneutral:
// den Prozessstart liefert die Hülle (`connect`). Jede Sitzung hat ein Ereignis-Log (ChatEvents mit laufender
// Nummer), auf das beliebig viele Geräte per `events(since)` warten können (Long-Poll); die Freigabe-Inbox ist
// gemeinsam, jede Änderung zählt `inboxVersion` hoch. Agentenwechsel = neue Sitzung mit `handoffFrom`: der Verlauf
// der alten Sitzung geht als Transkript an den neuen Agenten.
import type { ChatEvent, StoredChatEvent } from "../events.js";
import { validChatImages, type ChatImage } from "../messages.js";
import { runTurn } from "../engine.js";

import { historyFromEvents } from "../history.js";
import { companyPolicyKey } from "../agents/companyPolicy.js";
import { Permissions, parseMode } from "../agents/permissions.js";
import type { PermissionMode } from "../engine.js";
import { pathWithin, normalizePath, type AcpMcpServer, type AgentDefinition } from "./agents.js";
import type { AcpClient, AcpCommand } from "./client.js";
import { adapterRefusal, askingModes, cliRefusal, companyAgent, companySessionMeta, CONTAINED_RULES, containedRefusal, containedPrompt, containedSessionMeta, impersonalSessionMeta, modelRefusal, modelsListed, sessionModelRef } from "./company.js";
import { AcpEngine } from "./engine.js";
import { withCodexEffort } from "./chatgpt.js";
import type { ComputeLevel } from "../routing.js";
import { PermissionInbox, type InboxItem } from "./inbox.js";
import type { PlanEffort, PlanModel, PlanModels } from "./plan-models.js";
import { placeholdersIn } from "../redact/session.js";
import { cliPromptTitle } from "./history.js";

export type CodingSessionState = "starting" | "idle" | "running" | "failed" | "closed";

/** Verbindungen einer Chat-Sitzung: „chat“ = der Mensch selbst, sonst das, was der Lauf dieses Agenten darf. */
export type ChatConnections = "chat" | { run: string };

/**
 * Der Lauf, für den eine App diese Sitzung öffnet. `personal: false`: ohne persönliche Verbindungen, `computes: false`:
 * auch ohne Dateien und Befehle, beides auch wenn dieser Server nichts davon weiß. `elsewhere`: Der Lauf gehört einem
 * anderen Server, und der hat der App diese Rechte genannt.
 */
export interface SessionRun { id: string; personal: boolean; computes?: boolean; elsewhere?: true }

export interface PlanLimit { message:string; reset?:number }
export function planLimit(message:string):PlanLimit|undefined {
  if(!/(?:usage|rate|plan|weekly|daily|session)[ _-]*limit|quota (?:exceeded|exhausted)|out of credits/i.test(message))return;
  const raw=/(?:resets?|retry)[^\d]{0,20}(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)|\d{10,13}\b)/i.exec(message)?.[1];
  const reset=raw && (/^\d+$/.test(raw)?Number(raw)*(raw.length===10?1000:1):Date.parse(raw));
  return {message:message.slice(0,350),...(reset && Number.isFinite(reset)?{reset}:{})};
}

export interface CodingSessionView {
  limit?: PlanLimit | undefined;
  id: string;
  /** Lauf, an den die Sitzung gebunden ist: dieser Server bestimmt ihre Werkzeuge. */
  run?: string;
  /** Ohne Dateien, Befehle und eigene Verbindungen der CLI. Ältere Server kennen das nicht und nennen es nicht. */
  contained?: true;
  agentId: string;
  account?: string;
  agentName: string;
  /** Erste Nachricht der Sitzung in einer Zeile; fehlt, solange nichts gesagt wurde. */
  title?: string;
  cwd: string;
  state: CodingSessionState;
  /** Sitzungs-ID beim Agenten (zum Fortsetzen). */
  acpSessionId: string | undefined;
  mode: PermissionMode;
  /** Modi des Agenten (ACP `availableModes`, z. B. Default/Plan bei Claude Code); ⇧Tab schaltet durch (BSD-313). */
  modes: { id: string; name: string }[];
  /** Aktueller Modus des Agenten. */
  agentMode: string | undefined;
  /** BSD-313: Slash-Befehle, die der Agent gemeldet hat. */
  commands: AcpCommand[];
  createdAt: number;
  /** Anzahl Ereignisse (nächstes `since`). */
  eventCount: number;
  error: string | undefined;
  handoffFrom: string | undefined;
  /** BSD-411: läuft in einer Sandbox (Shell-Befehle „sandboxed“). */
  sandboxed: boolean;
  /**
   * Aufgabe, an der die Sitzung arbeitet (agents/codingRuns.ts). `tracked`: dieser Server führt den Lauf an der Aufgabe
   * selbst; sonst tut es die App. `tools`: der Agent hat die Werkzeuge des Workspaces.
   */
  work?: CodingWork & { place?: string; tracked: boolean; tools: boolean };
  /** Modell und Denkstufe, mit denen die Sitzung läuft, wie der Agent sie meldet. */
  model?: string;
  thinking?: string;
}

/** Zeile des Trackers und der Lauf, der für die Sitzung an ihr steht. */
export interface CodingWork { rowID: string; runID: string }

/** Was der Server über den Workspace weiß (apps/server/src/coding-work.ts). */
export interface CodingWorkspace { place: string; hasTask(rowID: string): boolean; hasRun(runID: string): boolean }

export interface ConnectedAgent {
  client: AcpClient;
  stop(): void;
  /**
   * BSD-411: Der Agent läuft in einer Sandbox (Container). Seine Shell-Befehle gelten dann als „sandboxed“ –
   * „Work freely“ erlaubt sie ohne Rückfrage (deny-Regeln greifen weiter); ohne Sandbox fragt es (BSD-403).
   */
  sandboxed?: boolean;
}

export interface CodingSessionsOptions {
  agents: () => readonly AgentDefinition[];
  /** Prozess starten und `initialize` machen (Hülle). `roots`: Ordner, in denen der Agent Dateien lesen/schreiben darf. */
  connect: (agent: AgentDefinition, cwd: string, roots: readonly string[], permissions: () => Permissions) => Promise<ConnectedAgent>;
  /** Nur in diesen Ordnern dürfen Sitzungen laufen. */
  roots: readonly string[];
  mcpServers?: () => readonly AcpMcpServer[];
  /** BSD-257: MCP-Server für Chat-Sitzungen (z. B. die Werkzeuge des Workspaces über /mcp). */
  chatMcpServers?: (connections?: ChatConnections, sessionID?: string) => readonly AcpMcpServer[];
  /** Globale Regeln (Text wie in den Einstellungen). */
  rules?: () => string | undefined;
  now?: () => number;
  /** Höchstens so viele offene Sitzungen (Standard 8). */
  maxSessions?: number;
  /** So lange gilt eine gelesene Modellliste (Standard 30 min). */
  modelsTtlMs?: number;
  /** So lange darf eine CLI für ihre Sitzung brauchen, sonst gilt der Start als gescheitert (Standard 3 min). */
  startMs?: number;
  /**
   * Nach einer Antwort bleibt so lange eine CLI ohne Sitzung bereit: der nächste Chat oder Lauf mit demselben Agenten
   * spart ihren Start. Ohne Angabe oder 0: keine. Eine nach der anderen, nie mehrere (rund 100–200 MB).
   */
  spareMs?: number;
  /** Ändert sich mit der Anmeldung der CLI; `undefined` = nicht erkennbar, dann bleibt keine bereit. */
  loginKey?: (agentId: string) => Promise<string | undefined>;
  /** So viele beendete Sitzungen bleiben mit ihrem Verlauf lesbar (Standard 20); ältere gibt der Server frei. */
  keepEnded?: number;
}

/** Nach so vielen Modellen fragt die Abfrage nicht mehr je Modell nach den Denkstufen. */
const MODEL_PROBE_LIMIT = 16;
const MODEL_PROBE_MS = 30_000;
/** Abstand zwischen dem Ende einer Antwort und dem Start der nächsten bereiten CLI. */
const SPARE_DELAY_MS = 1000;

/** Eine gestartete CLI ohne Sitzung. Bis eine Sitzung sie übernimmt, darf sie nichts (Plan-Modus). */
interface Spare { key: string; proc: Promise<ConnectedAgent | undefined>; permissions: () => Permissions; timer: ReturnType<typeof setTimeout> | undefined }

/** `p`, höchstens `ms` lang. */
function within<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new CodingError(message, 504)), ms); })]).finally(() => clearTimeout(timer));
}

export class CodingError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

interface Waiter { resolve: () => void }

class Session {
  readonly events: StoredChatEvent[] = [];
  // Legacy HTTP clients stop reading a turn at the first result and expect only new events.
  inherited: StoredChatEvent[] = [];
  state: CodingSessionState = "starting";
  error: string | undefined;
  engine: AcpEngine | undefined;
  agentProcess: ConnectedAgent | undefined;
  turn: AbortController | undefined;
  /** Platzhalter aus geschwärzten Nachrichten dieser Sitzung (redact/session.ts). */
  readonly placeholders = new Set<string>();
  waiters: Waiter[] = [];
  /** Reihenfolge des Beendens. */
  ended = 0;
  /** Verlauf früherer Agenten (Agentenwechsel), geht beim ersten Prompt als Transkript mit. */
  limit: PlanLimit | undefined;
  chat = false;
  /** Anbieter und Modell, mit denen die Sitzung begann; jeder Turn prüft sie gegen die Regeln für alle. */
  modelRef = "";
  work: CodingWork | undefined;
  tools = false;
  run: SessionRun | undefined;
  contained = false;
  constructor(
    readonly id: string,
    readonly agent: AgentDefinition,
    readonly cwd: string,
    public mode: PermissionMode,
    readonly createdAt: number,
    readonly handoffFrom: string | undefined,
    readonly account?: string,
    private readonly changed: () => void = () => undefined,
  ) {}
  wake() {
    this.changed();
    const w = this.waiters;
    this.waiters = [];
    for (const x of w) x.resolve();
  }
}

export class CodingSessions {
  profile?: (agent: AgentDefinition, id?: string) => AgentDefinition;
  readonly inbox: PermissionInbox;
  /** BSD-314: wird mit der ID gerufen, wenn eine Sitzung endet (z. B. ihr Terminal schließen). */
  readonly onClosed = new Set<(id: string) => void>();
  /** Stand einer Sitzung oder ihrer Fragen hat sich vielleicht geändert (kommt auch je Textstück). */
  readonly onChanged = new Set<(id: string) => void>();
  /** Ohne: der Server kennt keinen Workspace, Aufgaben führt die App. */
  workspace?: CodingWorkspace;
  private readonly sessions = new Map<string, Session>();
  private counter = 0;
  private endings = 0;
  /** Je Prozess anders: nach einem Neustart darf eine alte Kennung nie die Sitzung eines anderen Chats treffen. */
  private readonly boot = Math.random().toString(36).slice(2, 8);
  private inboxVer = 0;
  private inboxWaiters: Waiter[] = [];
  /** Zählt `closeAll`: danach startet keine alte Antwort mehr eine bereite CLI. */
  private round = 0;
  private spare: Spare | undefined;
  private spareSoon: ReturnType<typeof setTimeout> | undefined;
  private readonly modelLists = new Map<string, { at: number; list: Promise<PlanModels> }>();

  constructor(private readonly o: CodingSessionsOptions) {
    this.inbox = new PermissionInbox(o.now);
    this.inbox.subscribe(() => {
      this.inboxVer++;
      const w = this.inboxWaiters;
      this.inboxWaiters = [];
      for (const x of w) x.resolve();
    });
  }

  get inboxVersion(): number { return this.inboxVer; }

  /** Erlaubte Ordner (der erste dient Chat-Sitzungen als Arbeitsordner, BSD-257). */
  get roots(): readonly string[] { return this.o.roots; }

  additional?:()=>AgentDefinition[];
  agents(): AgentDefinition[] {
    return [...this.o.agents(),...this.additional?.()??[]].filter((a) => a.enabled);
  }

  list(): CodingSessionView[] {
    return [...this.sessions.values()].map((s) => this.view(s));
  }

  get(id: string): CodingSessionView | undefined {
    const s = this.sessions.get(id);
    return s ? this.view(s) : undefined;
  }

  /** Sitzung anlegen und Agenten starten. `handoffFrom`: Verlauf dieser Sitzung geht an den neuen Agenten. */
  async create(input: { carryTranscript?: boolean; recovery?: StoredChatEvent[]; account?: string | undefined; agentId: string; cwd: string; mode?: string | undefined; resume?: string | undefined; handoffFrom?: string | undefined; effort?: ComputeLevel | undefined; model?: string | undefined; thinking?: string | undefined; purpose?: "chat" | "coding" | undefined; connections?: ChatConnections | undefined; work?: CodingWork | undefined; run?: SessionRun | undefined; contained?: boolean | undefined }): Promise<CodingSessionView> {
    const found = this.agents().find((a) => a.id === input.agentId);
    // BSD-257: Denkstufe (Low/Auto/High) als Codex-Konfig-Override; andere Agenten bleiben gleich.
    // Eine ausdrückliche Wahl (Modell oder Stufe) setzt die Sitzung selbst; der Override gilt nur für die alte Form.
    const base = found ? withCodexEffort(found, input.model || input.thinking ? undefined : input.effort) : undefined;
    if (!base) throw new CodingError(`unknown or disabled agent: ${input.agentId}`, 400);
    if (input.account && !this.profile) throw new CodingError("Account selection is unavailable.", 409);
    const agent = companyAgent(this.profile?.(base, input.account) ?? base);
    const modelRef = sessionModelRef(agent.id, input);
    const refused = cliRefusal(agent) ?? modelRefusal(modelRef) ?? (input.contained ? containedRefusal(agent) : undefined);
    if (refused) throw new CodingError(refused, 403);
    if (!input.cwd.startsWith("/")) throw new CodingError("cwd must be an absolute path", 400);
    const cwd = normalizePath(input.cwd);
    if (!this.o.roots.some((r) => pathWithin(r, cwd))) throw new CodingError("cwd is outside the allowed folders", 403);
    const open = [...this.sessions.values()].filter((s) => s.state !== "closed" && s.state !== "failed").length;
    if (open >= (this.o.maxSessions ?? 8)) throw new CodingError("too many open sessions", 429);
    const from = input.handoffFrom !== undefined ? this.sessions.get(input.handoffFrom) : undefined;
    if (input.handoffFrom !== undefined && !from) throw new CodingError("handoff session not found", 404);
    if (from && (from.state === "running" || from.state === "starting" || input.resume || from.chat || input.purpose==="chat" || from.cwd!==cwd)) throw new CodingError("Wait until this session is idle and use its current folder.",409);
    // A POST is always a new session. Only an in-process continuation without an
    // explicit transfer or new settings can keep an idle native subscription.
    if (input.carryTranscript === undefined && from?.state === "idle" && from.agent.id === input.agentId &&
        (input.agentId === "codex" || input.agentId === "claude") && !from.account && !input.account &&
        !input.mode && !input.model && !input.thinking && !input.effort && !from.limit && (!input.contained || from.contained)) return this.view(from);
    const mode = (input.mode !== undefined ? parseMode(input.mode) : undefined) ?? from?.mode ?? "askEdits";
    const s = new Session(`cs-${this.boot}-${++this.counter}`, agent, cwd, mode, (this.o.now ?? Date.now)(), from?.id, input.account, () => { for (const fn of this.onChanged) fn(s.id); });
    // Nach einem Agentenwechsel arbeitet die neue Sitzung an der Aufgabe weiter, die alte nicht mehr.
    s.work = input.work ?? from?.work;
    s.tools = !!s.work && this.workspace?.hasTask(s.work.rowID) === true && !!this.o.chatMcpServers;
    s.run = input.run;
    s.contained = input.contained === true;
    this.release();
    this.sessions.set(s.id, s);
    const permissions = () => input.contained ? this.permissionsFor(s).layered(CONTAINED_RULES) : this.permissionsFor(s);
    // Ändern sich die Regeln oder wird die Sitzung beendet, während der Agent startet, liefe er mit alten Vorgaben an.
    const rules = companyPolicyKey();
    const stillValid = () => {
      if (s.state === "closed") throw new Error("The session was closed while it was starting.");
      if (companyPolicyKey() !== rules) throw new Error("The rules for all agents changed while this session was starting. Start it again.");
    };
    s.modelRef = modelRef;
    s.chat=input.purpose==="chat";
    if (from && input.carryTranscript === false) {
      s.inherited = [...from.inherited, ...from.events];
    } else if (from || input.recovery) {
      for (const event of from ? [...from.inherited, ...from.events] : input.recovery ?? []) s.events.push(event);
      s.events.push({type:"notice",text:"Started a new "+agent.name+" session with the Based transcript."});
    }
    try {
      const proc = await this.takeSpare(agent, cwd, permissions) ?? await this.o.connect(agent, cwd, [cwd], permissions);
      s.agentProcess = proc;
      stillValid();
      const unfit = input.contained ? adapterRefusal(agent.name, proc.client.agentInfo) : undefined;
      if (unfit) throw new Error(unfit);
      // BSD-313: Befehle und Modus kommen auch außerhalb eines Turns; wartende Geräte (Long-Poll) erfahren davon.
      proc.client.onStateChange = () => {
        s.wake();
        // Wechselt die CLI von selbst in einen Modus, der nicht fragt: zurück, sonst endet die Sitzung.
        if (s.state !== "starting") void this.requireAsking(s, proc.client).catch(() => { if (s.state !== "closed") this.close(s.id); });
      };
      const impersonal = input.run?.personal === false;
      s.engine = new AcpEngine({
        agent,
        connect: async () => proc.client,
        cwd,
        mcpServers: [...(impersonal || input.contained ? [] : this.o.mcpServers?.() ?? []), ...(input.purpose === "chat" || s.tools ? this.o.chatMcpServers?.(input.connections, s.id) ?? [] : [])],
        resumeSessionId: input.resume,
        sessionMeta: input.contained ? containedSessionMeta(agent.id) : impersonal ? impersonalSessionMeta(agent.id) : companySessionMeta(agent.id),
        inbox: this.inbox,
        permissions,
        handoffFrom: from?.agent.name,
        sandboxed: proc.sandboxed === true,
      });
      const engine = s.engine;
      await within((async () => {
        await engine.ensureSession();
        await this.requireAsking(s, proc.client);
        await this.choose(s, proc.client, input.model, input.thinking);
      })(), this.o.startMs ?? 180_000, `${agent.name} did not start a session in time.`);
      stillValid();
      s.state = "idle";
      if (from) from.work = undefined;
    } catch (e) {
      if (s.state !== "closed") s.state = "failed";
      s.error = e instanceof Error ? e.message : String(e);
      s.agentProcess?.stop();
    }
    s.wake();
    return this.view(s);
  }

  /** Start, Umgebung, Ordner, Regeln für alle und Anmeldung müssen gleich sein, sonst taugt die bereite CLI nicht. */
  private async spareKey(agent: AgentDefinition, cwd: string): Promise<string | undefined> {
    const login = await this.o.loginKey?.(agent.id).catch(() => undefined);
    return login === undefined ? undefined : JSON.stringify([agent.id, agent.command, agent.args, agent.env, cwd, companyPolicyKey(), login]);
  }

  /** Die bereite CLI übernehmen, wenn sie genau so starten würde; sonst (oder wenn sie weg ist) `undefined`. */
  private async takeSpare(agent: AgentDefinition, cwd: string, permissions: () => Permissions): Promise<ConnectedAgent | undefined> {
    if (!this.spare) return undefined;
    const key = await this.spareKey(agent, cwd);
    const spare = this.spare;
    if (!spare || spare.key !== key) return undefined;
    this.spare = undefined;
    clearTimeout(spare.timer);
    spare.permissions = permissions;
    const proc = await spare.proc;
    return proc && !proc.client.peer.closed ? proc : undefined;
  }

  private dropSpare(): void {
    clearTimeout(this.spareSoon);
    this.spareSoon = undefined;
    const spare = this.spare;
    this.spare = undefined;
    if (!spare) return;
    clearTimeout(spare.timer);
    void spare.proc.then((p) => p?.stop());
  }

  /** Nach einer Antwort: dieselbe CLI noch einmal starten und kurz bereithalten. */
  private keepSpare(agent: AgentDefinition, cwd: string): void {
    const ms = this.o.spareMs ?? 0;
    if (agent.isolated || ms <= 0 || !this.o.loginKey) return;
    clearTimeout(this.spareSoon);
    const soon = this.spareSoon = setTimeout(() => void (async () => {
      const key = await this.spareKey(agent, cwd);
      if (this.spareSoon !== soon || key === undefined) return;
      if (this.spare?.key !== key) {
        this.dropSpare();
        const spare: Spare = { key, permissions: () => Permissions.from("", "plan"), proc: Promise.resolve(undefined), timer: undefined };
        spare.proc = this.o.connect(agent, cwd, [cwd], () => spare.permissions()).catch(() => undefined);
        this.spare = spare;
      }
      const spare = this.spare!;
      clearTimeout(spare.timer);
      spare.timer = setTimeout(() => { if (this.spare === spare) this.dropSpare(); }, ms);
      (spare.timer as { unref?: () => void }).unref?.();
    })(), SPARE_DELAY_MS);
    (soon as { unref?: () => void }).unref?.();
  }

  /** Neue Anmeldung einer CLI: ihre Modellliste und eine bereite CLI gelten nicht mehr. */
  forgetLogin(_agentId: string): void {
    this.modelLists.clear();
    this.dropSpare();
  }

  /** Betreffen Regeln für alle diese CLI, muss sie in einem Modus laufen, in dem sie vor Änderungen fragt. */
  private async requireAsking(s: Session, client: AcpClient): Promise<void> {
    const modes = askingModes(s.agent.id);
    if (!modes || (client.currentMode !== undefined && modes.includes(client.currentMode))) return;
    // Meldet ein (älterer) Adapter keine Modi, ist nicht sicher, dass er fragt: dann läuft er nicht.
    const mode = modes.find((m) => client.availableModes.some((a) => a.id === m));
    if (!mode) throw new Error(`${s.agent.name} has no mode that asks before changes, which the rules for all agents on this server require.`);
    await client.setMode(mode);
  }

  /**
   * Gewähltes Modell und Denkstufe in der Sitzung setzen. Nimmt die CLI die Wahl nicht (Modell entfallen, Stufe passt
   * nicht zum Modell), läuft die Sitzung mit ihrem Standard weiter und sagt das im Verlauf, statt zu scheitern.
   */
  private async choose(s: Session, client: AcpClient, model: string | undefined, thinking: string | undefined): Promise<void> {
    const note = (text: string) => { s.events.push({ type: "notice", text }); };
    const set = async (category: string, value: string, what: string) => {
      const ok = await client.setConfigOption(category, value).catch(() => false);
      if (!ok && modelsListed()) throw new Error(`${s.agent.name} does not offer the ${what} “${value}” with this sign-in, and the workspace rules don't allow its default.`);
      if (!ok) note(`${s.agent.name} does not offer the ${what} “${value}” with this sign-in. Using its default.`);
      return ok;
    };
    if (model) await set("model", model, "model");
    if (thinking) await set("thought_level", thinking, "thinking level");
    if (model || thinking) this.remember(s.account ?? s.agent.id, client);
  }

  /** Denkstufen des gerade gesetzten Modells in die gelesene Liste übernehmen. */
  private remember(agentId: string, client: AcpClient): void {
    const model = client.configOption("model")?.current;
    const efforts = effortsOf(client);
    const cached = this.modelLists.get(agentId);
    if (!model || !efforts || !cached) return;
    cached.list = cached.list.then((list) => ({ ...list, models: list.models.map((m) => (m.id === model ? { ...m, ...efforts } : m)) }));
  }

  /**
   * Modelle und Denkstufen, die der Agent mit der Anmeldung dieses Rechners anbietet. Dafür startet eine kurze Sitzung
   * ohne Prompt (kostet nichts vom Abo), liest die Auswahl und fragt je Modell die Denkstufen ab; die Wahl gilt nur in
   * dieser Sitzung und endet mit ihr. Das Ergebnis gilt eine halbe Stunde. Meldet der Agent nichts: leere Liste.
   */
  models(provider: string, refresh = false, account?: string): Promise<PlanModels> {
    const agentId = account ?? provider;
    const now = (this.o.now ?? Date.now)();
    const cached = this.modelLists.get(agentId);
    if (cached && !refresh && now - cached.at < (this.o.modelsTtlMs ?? 30 * 60_000)) return cached.list;
    const list = this.probeModels(provider, now, account);
    const entry = { at: now, list };
    this.modelLists.set(agentId, entry);
    // Eine gescheiterte oder leere Abfrage nicht behalten: der nächste Aufruf versucht es neu.
    const drop = () => { if (this.modelLists.get(agentId) === entry) this.modelLists.delete(agentId); };
    list.then((l) => { if (l.models.length === 0) drop(); }, drop);
    return list;
  }

  private async probeModels(agentId: string, at: number, account?: string): Promise<PlanModels> {
    const agent = this.agents().find((a) => a.id === agentId);
    const cwd = this.o.roots[0];
    if (!agent) throw new CodingError(`unknown or disabled agent: ${agentId}`, 400);
    if (!cwd) throw new CodingError("no folder for agent sessions", 409);
    const refused = cliRefusal(agent);
    if (refused) throw new CodingError(refused, 403);
    const proc = await this.o.connect(companyAgent(this.profile?.(agent, account) ?? agent), cwd, [cwd], () => Permissions.from(this.o.rules?.() ?? "", "ask"));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const read = async (): Promise<PlanModels> => {
        const client = proc.client;
        await client.newSession(cwd, []);
        const option = client.configOption("model");
        if (!option) return { agent: agentId, models: [], current: undefined, at };
        const current = option.current || undefined;
        const models: PlanModel[] = option.options.map((o) => ({ id: o.value, name: o.name, ...(o.description ? { description: o.description } : {}) }));
        const fill = (id: string | undefined) => {
          const m = models.find((x) => x.id === id);
          const efforts = effortsOf(client);
          if (m && efforts) Object.assign(m, efforts);
        };
        fill(current);
        // Denkstufen hängen am Modell: der Reihe nach umschalten und ablesen, zuletzt zurück auf den Standard.
        for (const m of models.slice(0, MODEL_PROBE_LIMIT)) {
          if (m.id === current || proc.client.peer.closed) continue;
          if (await client.setConfigOption("model", m.id).catch(() => false)) fill(m.id);
        }
        return { agent: agentId, models, current, at };
      };
      return await Promise.race([read(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new CodingError(`${agent.name} did not answer in time`, 504)), MODEL_PROBE_MS); })]);
    } finally {
      clearTimeout(timer);
      proc.stop();
    }
  }

  setMode(id: string, mode: string): CodingSessionView {
    const s = this.require(id);
    const m = parseMode(mode);
    if (!m) throw new CodingError("mode must be ask, askEdits, free or plan", 400);
    s.mode = m;
    return this.view(s);
  }

  /** BSD-313: Modus des Agenten setzen (ACP `session/set_mode`), z. B. per ⇧Tab. */
  async setAgentMode(id: string, modeId: string): Promise<CodingSessionView> {
    const s = this.require(id);
    const client = s.agentProcess?.client;
    if (!client || s.state === "closed" || s.state === "failed") throw new CodingError(`session is ${s.state}`, 409);
    if (!client.availableModes.some((m) => m.id === modeId)) throw new CodingError(`unknown mode: ${modeId}`, 400);
    if (askingModes(s.agent.id)?.includes(modeId) === false) throw new CodingError("The rules for all agents on this server don't allow this mode: it would skip the questions before changes.", 403);
    await client.setMode(modeId);
    return this.view(s);
  }

  /**
   * BSD-313: @Dateien → `file://`-Verweise. Nur relative Pfade unterhalb des Arbeitsordners (kein `..`, nichts
   * Absolutes): was nicht passt, lehnt die Anfrage ab, statt still etwas anderes zu schicken.
   */
  private fileLinks(cwd: string, files: readonly string[]): { uri: string; name: string }[] {
    return files.map((f) => {
      const rel = f.replace(/^\.\/+/, "");
      const abs = normalizePath(cwd + "/" + rel);
      if (rel === "" || rel.startsWith("/") || !pathWithin(cwd, abs) || abs === cwd) throw new CodingError(`file is outside the session folder: ${f}`, 403);
      return { uri: "file://" + abs.split("/").map(encodeURIComponent).join("/"), name: rel };
    });
  }

  /** Turn starten; Ereignisse kommen über `events`. Läuft schon einer: 409. `files`: @Dateien relativ zum Arbeitsordner. */
  prompt(id: string, text: string, files: readonly string[] = [], images?: readonly ChatImage[]): void {
    const s = this.require(id);
    const links = this.fileLinks(s.cwd, files);
    if (s.state === "running") throw new CodingError("a turn is already running", 409);
    if (s.state !== "idle" || !s.engine) throw new CodingError(`session is ${s.state}`, 409);
    const refused = modelRefusal(s.modelRef);
    if (refused) throw new CodingError(refused, 403);
    const engine = s.engine;
    if (images && (!engine.imageInput || !validChatImages(images))) throw new CodingError("This session cannot accept these pictures.", 400);
    const history = historyFromEvents(s.inherited.length ? [...s.inherited, ...s.events] : s.events);
    s.limit=undefined;
    const ctl = new AbortController();
    const round = this.round, closedAll = () => this.round !== round;
    s.turn = ctl;
    for (const p of placeholdersIn(text)) s.placeholders.add(p);
    s.state = "running";
    const push = (e: StoredChatEvent) => {
      if(e.type==="failed" && typeof e.message==="string" && !s.chat) s.limit=planLimit(e.message);
      s.events.push(e); s.wake();
    };
    push({ type: "userMessage", text: links.length > 0 ? `${text}\n\n${links.map((l) => "@" + l.name).join(" ")}` : text, at: (this.o.now ?? Date.now)() });
    void (async () => {
      try {
        for await (const e of runTurn(engine, { prompt: s.contained ? containedPrompt(text) : text, history, ...(images ? { images } : {}), ...(links.length > 0 ? { files: links } : {}) }, ctl.signal)) push(e as ChatEvent);
      } finally {
        s.turn = undefined;
        if (s.state === "running") s.state = s.agentProcess && !s.agentProcess.client.peer.closed ? "idle" : "failed";
        if (s.state === "failed") s.error ??= "The agent process exited.";
        else if (!closedAll()) this.keepSpare(s.agent, s.cwd);
        s.wake();
      }
    })();
  }

  /** Platzhalter, die diese Sitzung statt echter Angaben kennt; leer ohne Schwärzen. */
  placeholders(id: string): ReadonlySet<string> {
    return this.sessions.get(id)?.placeholders ?? new Set();
  }

  /** Der Lauf einer App, an den diese Sitzung gebunden ist. */
  runOf(id: string): SessionRun | undefined {
    return this.sessions.get(id)?.run;
  }

  cancel(id: string): void {
    this.require(id).turn?.abort();
  }

  /** Sitzung beenden: Turn stoppen, offene Fragen abbrechen, Prozess beenden. Das Log bleibt lesbar. */
  close(id: string): void {
    const s = this.require(id);
    s.turn?.abort();
    if (s.engine?.sessionId) this.inbox.cancelSession(s.engine.sessionId);
    s.agentProcess?.stop();
    s.state = "closed";
    s.wake();
    for (const fn of this.onClosed) fn(id);
    this.release();
  }

  /** Jeder Chat hinterlässt Sitzungen mit allen Ereignissen; ohne Grenze wüchse der Server bis zum Neustart. */
  private release(): void {
    const ended = [...this.sessions.values()].filter((s) => s.state === "closed" || s.state === "failed");
    for (const s of ended) s.ended ||= ++this.endings;
    ended.sort((a, b) => a.ended - b.ended);
    for (const s of ended.slice(0, Math.max(0, ended.length - (this.o.keepEnded ?? 20)))) this.sessions.delete(s.id);
  }

  closeAll(): void {
    this.round++;
    this.dropSpare();
    for (const s of this.sessions.values()) if (s.state !== "closed") this.close(s.id);
  }

  /**
   * Ereignisse ab `since`. Gibt es keine neuen und läuft die Sitzung noch, wird bis `waitMs` gewartet (Long-Poll);
   * `signal` bricht das Warten ab (Client weg).
   */
  async events(id: string, since: number, waitMs = 0, signal?: AbortSignal): Promise<{ events: StoredChatEvent[]; next: number; state: CodingSessionState; session: CodingSessionView }> {
    const s = this.require(id);
    if (since >= s.events.length && waitMs > 0 && (s.state === "running" || s.state === "starting" || s.state === "idle")) {
      await this.wait(s.waiters, waitMs, signal);
    }
    const from = Math.min(Math.max(0, since), s.events.length);
    return { events: s.events.slice(from), next: s.events.length, state: s.state, session: this.view(s) };
  }

  /** Offene Freigaben; wartet bis `waitMs`, wenn `since` der aktuelle Stand ist. */
  async pendingPermissions(since: number | undefined, waitMs = 0, signal?: AbortSignal): Promise<{ version: number; items: InboxItem[] }> {
    if (since !== undefined && since === this.inboxVer && waitMs > 0) await this.wait(this.inboxWaiters, waitMs, signal);
    return { version: this.inboxVer, items: this.inbox.pending() };
  }

  answer(itemId: string, optionId: string | undefined): boolean {
    return this.inbox.resolve(itemId, optionId);
  }

  private wait(list: Waiter[], ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); signal?.removeEventListener("abort", done); const i = list.indexOf(w); if (i >= 0) list.splice(i, 1); resolve(); };
      const w: Waiter = { resolve: done };
      const t = setTimeout(done, ms);
      signal?.addEventListener("abort", done, { once: true });
      list.push(w);
    });
  }

  private permissionsFor(s: Session): Permissions {
    return Permissions.from(this.o.rules?.() ?? "", s.mode);
  }

  private require(id: string): Session {
    const s = this.sessions.get(id);
    if (!s) throw new CodingError("session not found", 404);
    return s;
  }

  private view(s: Session): CodingSessionView {
    const first = s.events.find((e) => e.type === "userMessage");
    const title = typeof first?.text === "string" ? cliPromptTitle(first.text).title : undefined;
    return {
      ...(title && { title }),
      id: s.id,
      agentId: s.agent.id,
      ...(s.account && { account: s.account }),
      ...(s.run && { run: s.run.id }),
      ...(s.contained && { contained: true as const }),
      ...(s.limit && {limit:s.limit}),
      agentName: s.agent.name,
      cwd: s.cwd,
      state: s.state,
      acpSessionId: s.engine?.sessionId,
      mode: s.mode,
      modes: s.agentProcess?.client.availableModes ?? [],
      agentMode: s.agentProcess?.client.currentMode,
      commands: s.agentProcess?.client.availableCommands ?? [],
      createdAt: s.createdAt,
      eventCount: s.events.length,
      error: s.error,
      handoffFrom: s.handoffFrom,
      sandboxed: s.agentProcess?.sandboxed === true,
      ...(s.work && { work: { ...s.work, ...(this.workspace && { place: this.workspace.place }), tracked: this.workspace?.hasRun(s.work.runID) === true, tools: s.tools } }),
      ...configView(s.agentProcess?.client),
    };
  }
}

/** Denkstufen der Sitzung in ihrem jetzigen Modell. */
function effortsOf(client: AcpClient): { efforts: PlanEffort[]; effort?: string } | undefined {
  const o = client.configOption("thought_level");
  if (!o) return undefined;
  return { efforts: o.options.map((e) => ({ id: e.value, name: e.name, ...(e.description ? { description: e.description } : {}) })), ...(o.current ? { effort: o.current } : {}) };
}

function configView(client: AcpClient | undefined): { model?: string; thinking?: string } {
  const model = client?.configOption("model")?.current;
  const thinking = client?.configOption("thought_level")?.current;
  return { ...(model ? { model } : {}), ...(thinking ? { thinking } : {}) };
}
