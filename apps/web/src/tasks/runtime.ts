// BSD-195/196/160: der Hauptagent im Hauptthread. Aufträge und Runs liegen als Records im Store-Worker
// (worker/agents.ts); hier laufen Planer (TaskRunner) und Unteragenten/Zeitpläne (AgentRunner), weil Engine und
// API-Schlüssel nur im Hauptthread leben. Ohne Server laufen Zeitpläne nur, solange die App offen ist; führt der
// verbundene Server Läufe aus, gehören sie ihm (Etappe 2b, chat/serverRuntime.ts).
// Haken für Tests/E2E (`globalThis.__basedTasks`): Scripted-Planer (Regeln) und Skripte für Unteragenten statt echter
// Modelle – deterministisch, ohne Netz.
import { loadCompanyRules } from "./companyRules.js";
import {
  readConnected, type BriefingScope, CHECK_IN_ID, AgentRunner, asksInConversation, isConversationTurn, MAIN_AGENT_ID, MEMORY_EXTRACTOR_SYSTEM, calendarFires, combineToolHosts, triggerOf, RulesPlannerEngine, ScriptedEngine, TaskRunner,
  routineRunID, RUN_NEW, type AgentData, type AgentRunnerOptions, type AgentSnapshot, type AgentEngineRequest, type AgentRunBackend, type ChatEngine, type PlanningContext, type ScriptStep, type Rec, type RunApproval, type RunData, type TaskBackend, type TaskView, type ToolHost,
  CONNECTIONS_OFF, PROJECT_OFF, type Brief, type SessionRun,
} from "@based/brain";
import { BrainClient } from "../brain/client.js";
import { maskPeople } from "../brain/mask.js";
import { startRedactSync } from "../brain/redactSync.js";
import { aiConfig, type AiConfig } from "../chat/aiConfig.js";
import type { StoreClient } from "../worker/client.js";
import { reuse } from "../worker/reuse.js";
import { LOCAL_CALENDAR, type CalendarEvent } from "@based/brain/calendar";
import { calendarStore } from "../calendar/store.js";
import { bookingTools, loadBookingTools } from "../calendar/bookingTools.js";
import { mailStore } from "../mail/store.js";
import { agentBrowserTools } from "../shell/agentBrowser.js";
import { connectedTools } from "../chat/stations.js";
import { computerTools } from "../drive/computerTools.js";
import { cloudStorageTools } from "../drive/cloudTools.js";
import { mcpRuntime } from "../chat/mcp.js";
import { syncConfig } from "../shell/storage.js";
import { ALL_RIGHTS, claimOnServer, othersOnServer, readsOnServer, RUN_UNSEEN, type RunRights } from "./runClaims.js";
import { serverRuntime, type ServerRuntime } from "../chat/serverRuntime.js";
import type { ToolCatalog } from "../worker/chat.js";

/** The regular chat host deliberately excludes this group. Only the runner gets this scoped catalog. */
export async function runBrainHost(client: StoreClient, runID: string): Promise<ToolHost | undefined> {
  const catalog = await client.agents<ToolCatalog | undefined>({ op: "runBrainSpecs" });
  if (!catalog) return;
  return {
    specs: catalog.specs,
    isWrite: (name) => catalog.write.includes(name),
    call: (name, input) => client.agents({ op: "runBrainTool", runID, name, input }),
  };
}

/** An offline device never takes over an explicitly server-owned Based event. */
export function deviceCalendarFires(schedules: AgentSnapshot["schedules"], events: readonly CalendarEvent[], nowMs: number) {
  const local = schedules.filter((s) => triggerOf(s.data)?.serverCalendar !== true);
  const shared = schedules.filter((s) => triggerOf(s.data)?.serverCalendar === true);
  return [...calendarFires(local, events, nowMs),
    ...calendarFires(shared, events.filter((e) => e.calendarID !== LOCAL_CALENDAR.id), nowMs)];
}

export function clientTaskBackend(client: StoreClient): TaskBackend {
  const q = client.agents.bind(client);
  return {
    createTask: (input, o) => q<TaskView>({ op: "createTask", input, ...(o?.id ? { id: o.id } : {}), ...(o?.source ? { source: o.source } : {}), ...(o?.projectID ? { projectID: o.projectID } : {}) }),
    tasks: () => q<TaskView[]>({ op: "tasks" }),
    task: (id) => q<TaskView>({ op: "task", id }),
    apply: (id, event) => q<TaskView>({ op: "apply", id, event }),
    claim: (id, owner, ttl) => q<boolean>({ op: "claim", id, owner, ...(ttl ? { ttl } : {}) }),
    release: (id, owner) => q<void>({ op: "release", id, owner }),
    addTaskUsage: (id, usage, model) => q<void>({ op: "addTaskUsage", id, usage, ...(model ? { model } : {}) }),
    updateRun: (id, patch) => q({ op: "updateRun", id, patch }),
    execute: (id, confirmed) => q<TaskView>({ op: "execute", id, ...(confirmed ? { confirmed } : {}) }),
    undo: (id) => q<TaskView>({ op: "undo", id }),
    fileNote: (id, reason, dismiss) => q<TaskView>({ op: "fileNote", id, reason, ...(dismiss ? { dismiss } : {}) }),
    planningContext: () => q<PlanningContext>({ op: "planningContext" }),
    addExample: (example) => q<void>({ op: "addExample", example }),
  };
}

async function connectedSources(client: StoreClient, id: string, nowMs: number) {
  const scope = await client.agents<BriefingScope | undefined>({ op: "briefingScope", id, nowMs });
  if (!scope) return;
  return readConnected(scope, nowMs, {
    mail: async (now, previous) => {
      const api = await mailStore().mailApi();
      if (!api) return [];
      const { mailBriefingSources } = await import("@based/brain/mail");
      return mailBriefingSources(api, now, previous);
    },
    calendars: (now, zone) => calendarStore().briefing(now, zone),
  });
}

/** Was ein Lauf dieser App darf (`rights`); `reads` fragt dafür den Server. */
export interface AppRunRights {
  rights(runID: string): RunRights;
  reads(runID: string, brief: Brief, request: boolean): Promise<readonly boolean[]>;
  /** Hat ein Werkzeug Text von anderen geliefert? */
  others(runID: string, input: unknown, output: string): Promise<boolean>;
}
const UNLIMITED: AppRunRights = { rights: () => ALL_RIGHTS, reads: async () => [], others: async () => false };

export function clientRunBackend(client: StoreClient, { rights, reads, others }: AppRunRights = UNLIMITED): AgentRunBackend {
  const q = client.agents.bind(client), brain = new BrainClient(client);
  return {
    runs: () => q({ op: "runs" }),
    run: (id) => q({ op: "run", id }),
    claimRun: (id, owner, step) => q({ op: "claimRun", id, owner, ...(step !== undefined && { step }) }),
    updateRun: (id, patch) => q({ op: "updateRun", id, patch }),
    resolveRequest: (id, ok, expected) => q({ op: "resolveRequest", id, ok, ...(expected && { expected }) }),
    createRun: (data) => q({ op: "createRun", data }),
    main: () => q({ op: "main" }),
    agents: () => q({ op: "agents" }),
    projects: () => q({ op: "projects" }),
    schedules: () => q({ op: "schedules" }),
    claimSchedule: (id, nowMs) => q({ op: "claimSchedule", id, nowMs }),
    fireDueSchedule: (id, nowMs) => {
      const connected = id === CHECK_IN_ID && !!(mailStore().getState().accounts.length ||
        calendarStore().getState().calendars.length || calendarStore().getState().writable.length);
      return q({ op: "fireDueSchedule", id, nowMs, connected });
    },
    briefing: async (id, nowMs) => {
      const connected = !rights(id).personal ? undefined : await connectedSources(client, id, nowMs);
      if (connected) return q({ op: "readBriefing", id, nowMs, connected });
    },
    noteSources: async (id, brief) => { await reads(id, brief, true); },
    withhold: (id, brief) => reads(id, brief, false),
    readsOthers: others,
    limits: async (id) => (!rights(id).computes ? PROJECT_OFF : !rights(id).personal ? CONNECTIONS_OFF : undefined),
    chatCreate: (title) => client.chatCreate(title),
    chatSave: (id, base, events) => client.chatSave(id, base, events),
    chatLoad: (id) => client.chatLoad(id).then((r) => r.events),
    projectUpdate: (id, markdown, runID) => q({ op: "projectUpdate", id, markdown, runID }),
    contextPack: (id) => q({ op: "contextPack", id }),
    plans: () => q({ op: "plans" }),
    conversation: () => q({ op: "conversation" }),
    memories: () => brain.activeMemories(), saveOwn: (m) => brain.saveOwn(m),
  };
}

export interface TasksUiState {
  /** Unteragenten, die gerade in diesem Tab laufen. */
  active: readonly string[];
  /** Freigaben, auf die ein Unteragent wartet. */
  approvals: readonly { runID: string; callID: string; name: string; input: unknown; expected?: RunApproval }[];
  /** Ein Planer ist bereit (Modell eingerichtet oder Scripted). */
  ready: boolean;
}

export class TasksRuntime {
  readonly runner: TaskRunner;
  readonly agents: AgentRunner;
  private plannerOverride: (() => ChatEngine) | undefined;
  /** Tests: Skript statt Modell, aber mit den Werkzeugen und Grenzen eines echten Laufs (Schreibziele, Merksätze). */
  private runScript: { script: ScriptStep[] | ((r: { system?: string | undefined }) => ScriptStep[]); reply?: ScriptStep[]; delayMs: number } | undefined;
  private agentOverride: ((policy: Parameters<ConstructorParameters<typeof AgentRunner>[0]["engine"]>[0]) => ChatEngine) | undefined;
  private onlineOverride: boolean | undefined;
  private catalog: Promise<ToolCatalog> | undefined;
  private listeners = new Set<() => void>();
  private state: TasksUiState = { active: [], approvals: [], ready: false };
  private timer: ReturnType<typeof setInterval> | undefined;
  private started = false;
  /** Uhr dieses Geräts, nach der des Servers korrigiert (BSD-286). */
  private readonly now = (): number => Date.now() + (this.client.getState?.().status?.clockSkew ?? 0) * 1000;
  /** Zählt Start und Stopp. Was davor begann und noch wartet, löst danach nichts mehr aus (Astra, E2-009, E2-010). */
  private epoch = 0;
  /** AI ist aus: kein wartender Lauf beginnt. Vor dem ersten `start()` gilt das nicht (Tests rufen die Takte selbst). */
  private paused = false;
  private claimed: Promise<string> | undefined;
  private readonly claimAt: AgentRunnerOptions["reserve"] & {};
  /** Läufe, an deren Auftrag andere mitgeschrieben haben, und was ihnen bleibt. Alle übrigen dürfen alles. */
  private readonly limited = new Map<string, RunRights>();
  /** Läufe, deren Text der Server sehen will, bevor ein Modell ihn bekommt. */
  private readonly asked = new Set<string>();
  private readonly askReads = readsOnServer(syncConfig.get);
  private readonly askOthers = othersOnServer(syncConfig.get);
  private readonly unseen = new Set<string>();
  /** Was `start()` angemeldet hat; `stop()` meldet es ab. */
  private undo: (() => void)[] = [];

  constructor(private readonly client: StoreClient, private readonly config: AiConfig = aiConfig(), private readonly server: () => ServerRuntime | undefined = () => serverRuntime(), claimAt?: AgentRunnerOptions["reserve"]) {
    this.claimAt = claimAt ?? claimOnServer(syncConfig.get, undefined, (run, rights, reads) => this.limitRun(run, rights, reads), undefined, (run, step) => this.noteUnseen(run, step));
    maskPeople(() => new BrainClient(client).personNames());
    const online = () => this.onlineOverride ?? (typeof navigator === "undefined" ? true : navigator.onLine !== false);
    const owner = tabOwner();
    this.runner = new TaskRunner({ backend: clientTaskBackend(client), engine: () => this.plannerEngine(), online, owner, onError: (e) => console.warn("main agent:", e) });
    this.agents = new AgentRunner({
      backend: clientRunBackend(client, { rights: id => this.rightsOf(id), reads: (id, brief, request) => this.reads(id, brief, request), others: async (id, input, output) => this.asked.has(id) && this.askOthers(id, input, output) }), engine: (req) => this.agentEngine(req), owner: owner + "-agents", autoRetry: true, onChange: () => this.refresh(),
      onFree: () => { if (this.started) void this.agentsTick(); },
      pathOf: (id) => client.chatPagePaths(id), // BSD-245: Pfad-Regeln
      reserve: (runID, step, owner) => this.reserve(runID, step, owner),
      canStart: (run) => !this.paused && this.canRun(run.data),
      now: this.now,
    });
    this.state = { ...this.state, ready: this.isReady() };
    config.subscribe(() => {
      this.refresh();
      if (this.started) void this.runner.resume();
    });
  }

  getState = (): TasksUiState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private refresh(conversationChanged = false) {
    const next = reuse(this.state, {
      active: this.agents.activeRuns,
      approvals: this.agents.pendingApprovals.map((a) => ({ runID: a.runID, callID: a.call.id, name: a.call.name, input: a.call.arguments, ...(a.approval && { expected: a.approval }) })),
      ready: this.isReady(),
    });
    if (next === this.state && !conversationChanged) return; // jede Änderung an irgendeinem Lauf ruft hierher; Home zeichnet nur, wenn es sie betrifft
    this.state = conversationChanged ? { ...next } : next;
    for (const fn of this.listeners) fn();
  }

  private hasMainModel() {
    return !!this.config.taskModel(this.client.getState?.().agents?.main.model);
  }

  private isReady() {
    return this.plannerOverride !== undefined || this.hasMainModel();
  }

  /** A planner alone cannot answer a conversation. A server-owned queue can accept turns even while reconnecting. */
  canConverse() {
    return this.runScript !== undefined || this.hasMainModel() || !!this.server()?.reservesQueue();
  }

  /**
   * Hat dieses Gerät ein Modell für den Lauf? Sonst bleibt er eingereiht, für ein Gerät, das eines hat. Ohne Server gibt es
   * kein anderes: Dann endet er mit dem Grund, außer es ist gerade ein Aufruf erlaubt worden (der ginge verloren).
   */
  canRun(run: RunData): boolean {
    return this.agentOverride !== undefined || this.runScript !== undefined || !!this.config.taskModel(run.modelRef ?? run.model, run.account)
      || (!run.resume && !syncConfig.get());
  }

  /** Einmal nach dem Start des Stores: Stand laden, offene Aufträge fortsetzen, Zeitpläne/Unteragenten prüfen. */
  start() {
    if (this.started) return;
    this.started = true;
    this.paused = false;
    const epoch = ++this.epoch;
    // Die Kennung gehört dem Tab: AI aus und wieder an wartet auf dieselbe Antwort.
    this.claimed ??= claimTabOwner();
    if (!this.claimed) return this.begin();
    void this.claimed.then((owner) => {
      if (this.epoch !== epoch) return;
      this.runner.rename(owner);
      this.agents.rename(owner + "-agents");
      this.begin();
    });
  }

  private begin() {
    void this.client.agents({ op: "reconcileDelegations" }).catch(() => undefined);
    void this.client.agentSnapshot().catch(() => undefined);
    void this.runner.resume();
    // Etappe 2b: führt der verbundene Server Läufe aus, gehören Unteragenten, Zeitpläne und Routinen ihm
    // (chat/serverRuntime.ts). Die App legt sie an und zeigt sie, beansprucht aber keinen.
    const rt = this.server();
    rt?.start();
    const off = rt?.subscribe(() => { if (this.started) void this.agentsTick(); });
    if (off) this.undo.push(off);
    this.undo.push(startRedactSync());
    void this.agentsTick();
    // abgelaufene Leases (anderer Tab geschlossen) und fällige Zeitpläne
    this.timer = setInterval(() => {
      void this.routinesTick();
      void this.agentsTick();
      void this.runner.resume();
    }, 30_000);
    if (typeof window !== "undefined") {
      const online = () => void this.runner.resume();
      window.addEventListener("online", online);
      this.undo.push(() => window.removeEventListener("online", online));
    }
    // neue wartende Unteragenten (aus einem Plan) sofort starten
    let queued = "";
    let seenRuns: AgentSnapshot["runs"] | undefined;
    this.undo.push(this.client.subscribe(() => {
      const runs = this.client.getState().agents?.runs;
      if (!runs || runs === seenRuns) return;
      seenRuns = runs;
      if (rt?.reservesQueue()) {
        // Auch bei einem reinen Anzeigegerät Änderungen der Freigaben sofort anzeigen.
        if (runs.length < 200) this.agents.syncStored(runs);
        else void this.agentsTick();
        queued = "";
        return;
      }
      const ids = runs.filter((r) => r.data.status === "queued").map((r) => r.id).join(",");
      if (ids && ids !== queued) void this.agentsTick();
      queued = ids;
    }));
  }

  /** Unteragenten und Zeitpläne in diesem Tab ausführen, außer der Server tut es (Etappe 2b). */
  async agentsTick(): Promise<void> {
    const server = this.server(), epoch = this.epoch;
    await server?.ownsAfterCheck();
    if (this.epoch !== epoch) return;
    if (server?.reservesQueue()) {
      // Auch ältere offene Rückfragen laden, die im Schnappschuss der letzten 200 Läufe fehlen.
      return this.client.agents<AgentSnapshot["runs"]>({ op: "runs" }).then((runs) => this.agents.syncStored(runs));
    }
    await this.agents.tick();
    // Mitten im Übernehmen ausgeschaltet: was dabei noch anlief, endet wie bei `stop()`.
    if (this.paused) this.cancelActive();
  }

  private cancelActive() { for (const id of this.agents.activeRuns) this.agents.cancel(id); }

  /**
   * Routinen mit Auslösern: Ereignisse im Workspace feuert der Store-Worker, sobald ihr Gegenstand ruhig ist; Termine
   * kennt nur dieses Gerät (calendar/store.ts), also prüft sie der Hauptthread. Doppelte Läufe verhindert der Worker.
   */
  async routinesTick(nowMs = this.now()): Promise<void> {
    const q = this.client.agents.bind(this.client), epoch = this.epoch;
    await q({ op: "routinesFlush" }).catch(() => undefined);
    const schedules = (this.client.getState().agents?.schedules ?? []).filter((x) => x.data.enabled && triggerOf(x.data)?.event === "calendar.event");
    if (schedules.length === 0) return;
    await calendarStore().refresh().catch(() => undefined); // holt nur, wenn der Stand älter als zehn Minuten ist
    if (this.epoch !== epoch) return;
    const events = calendarStore().getState().events;
    const fires = deviceCalendarFires(schedules, events, nowMs);
    for (const f of fires) {
      if (this.epoch !== epoch) return;
      const runID = f.cause.key ? routineRunID(f.routineID, f.cause.key) : undefined;
      // Andere Geräte sehen denselben Termin: Nur eines legt den Lauf an.
      if (runID && !(await q({ op: "run", id: runID }).catch(() => undefined)) && (await this.reserve(runID, RUN_NEW, this.agents.id)) !== true) continue;
      if (this.epoch !== epoch) return;
      await q({ op: "fireRoutine", id: f.routineID, cause: f.cause }).catch(() => undefined);
    }
  }

  private rightsOf(runID: string): RunRights { return this.limited.get(runID) ?? ALL_RIGHTS; }

  private limitRun(runID: string, rights: RunRights, reads: boolean) {
    if (!rights.personal || !rights.computes) this.limited.set(runID, rights);
    else this.limited.delete(runID);
    if (reads) this.asked.add(runID);
    else this.asked.delete(runID);
  }

  /** Was von diesem Text wegbleibt. Ohne Server, bei einem älteren und solange nie jemand anderes hier war: nichts. */
  private async reads(runID: string, brief: Brief, request: boolean): Promise<readonly boolean[]> {
    if (!this.asked.has(runID) || !brief.pieces.length) return [];
    const { withheld, personal, computes } = await this.askReads(runID, brief, request), known = this.rightsOf(runID);
    // Was einmal fehlt, kommt in diesem Lauf nicht zurück.
    if (!personal || !computes) this.limited.set(runID, { personal: known.personal && personal, computes: known.computes && computes });
    return withheld;
  }

  /** Sagt am Lauf, worauf er wartet. Nur einmal, und nur solange er noch in dieser Stufe wartet. */
  private noteUnseen(runID: string, step: string) {
    const noted = this.unseen.has(runID);
    this.unseen.add(runID);
    if (!noted) void this.client.agents({ op: "updateRun", id: runID, patch: { expectedQueuedStep: step, result: RUN_UNSEEN } }).catch(() => this.unseen.delete(runID));
  }

  private async reserve(runID: string, step: string, owner: string): Promise<boolean | "uncertain"> {
    const epoch = this.epoch;
    const granted = await this.claimAt(runID, step, owner);
    // Währenddessen ausgeschaltet: nichts mehr beginnen.
    return this.epoch === epoch && granted;
  }

  /**
   * AI ausgeschaltet: nichts geht mehr an ein Modell. Laufendes endet, Wartendes bleibt liegen, bis AI wieder an ist
   * (Prüfung 26.12.2026, C02-1).
   */
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.started = false;
    this.paused = true;
    this.epoch++;
    for (const off of this.undo.splice(0)) off();
    this.runner.stop();
    this.cancelActive();
  }

  /** „Stop“ an einem Lauf, gleich ob ein Agent oder der Hauptagent ihn führt. */
  async stopRun(runID: string): Promise<void> {
    this.agents.cancel(runID);
    const run = await this.client.agents<Rec<RunData> | undefined>({ op: "run", id: runID });
    // Der Hauptagent führt seinen Auftrag im TaskRunner: erst dort anhalten, dann den Auftrag beenden.
    if (run?.data.kind === "main" && run.data.taskID) await Promise.race([this.runner.cancel(run.data.taskID), new Promise((done) => setTimeout(done, 3000))]);
    await this.client.agents({ op: "stopRun", id: runID });
  }

  submit(text: string, opts: { projectID?: string } = {}) {
    return this.runner.submit(text, { source: "composer", ...opts });
  }

  // MARK: Engines

  private async plannerEngine(): Promise<ChatEngine | undefined> {
    await loadCompanyRules(this.client);
    if (this.plannerOverride) return this.plannerOverride();
    const main = await this.client.agents<{ model?: string; account?: string }>({ op: "main" }).catch(() => ({} as { model?: string; account?: string }));
    return this.modelEngine(main.model, undefined, 1500, main.account);
  }

  private toolHost(runID?: string): ToolHost {
    this.catalog ??= this.client.chatToolSpecs();
    let specs: ToolCatalog | undefined;
    void this.catalog.then((c) => { specs = c; });
    return {
      get specs() { return specs?.specs ?? []; },
      isWrite: (n) => specs?.write.includes(n) ?? true,
      get listed() { return specs?.listed; },
      recordsWrites: name => !!runID && name !== "remember",
      asks: (n) => {
        const run = runID ? this.client.getState().agents?.runs.find((r) => r.id === runID) : undefined;
        return !!run && asksInConversation(run.data) && n !== "remember" && specs?.write.includes(n) === true;
      },
      call: async (name, input) => {
        if (!runID) return this.client.chatTool(name, input);
        const connected = name === "manage_commitment" && this.rightsOf(runID).personal ? await connectedSources(this.client, runID, this.now()) : undefined;
        return this.client.agents({ op: "runWorkspaceTool", runID, name, input, ...(connected && { connected }) });
      },
    };
  }

  private async agentEngine(req: AgentEngineRequest): Promise<ChatEngine | undefined> {
    await loadCompanyRules(this.client);
    if (this.agentOverride) return this.agentOverride(req);
    const rights = req.runID ? this.rightsOf(req.runID) : ALL_RIGHTS, limited = !rights.personal;
    // Ohne Lauf: das Lesen nach einer Antwort im Gespräch. Im Skript hat es keine Werkzeuge.
    if (this.runScript && !req.runID) return new ScriptedEngine({ script: this.runScript.script });
    if (this.runScript && req.runID) {
      // Questions and background jobs use different instructions. Route the test reply by the actual turn.
      const { script, reply, delayMs } = this.runScript;
      const run = reply && await this.client.agents<Rec<RunData> | undefined>({ op: "run", id: req.runID });
      const host = this.toolHost(req.runID);
      await this.catalog?.catch(() => undefined);
      const memory = await runBrainHost(this.client, req.runID);
      await mailStore().ready();
      return new ScriptedEngine({ script: reply && run && isConversationTurn(run.data) ? reply : script, tools: combineToolHosts(...[host, memory, ...(limited ? [] : [await agentBrowserTools(req.agentID || MAIN_AGENT_ID), mailStore().tools()])].filter((h) => h !== undefined)), policy: req.policy, delayMs });
    }
    const base = this.toolHost(req.runID);
    await this.catalog?.catch(() => undefined);
    // BSD-222: Werkzeuge der MCP-Connections, die für Agenten freigegeben sind (und für den Hauptagenten erlaubt).
    const mcp = mcpRuntime(this.client);
    await mcp.ready();
    const main = await this.client.agents<AgentData>({ op: "main" }).catch(() => undefined);
    // BSD-250: Projekt-Scope des Laufs gilt zusätzlich (nur Connections, die Agent und Projekt erlauben).
    const base0: AgentData = main ?? { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } };
    // Eigener Agent: seine Liste erlaubter Connections gilt (Skills und Verbindungen je Agent, 11.12.2026).
    const own = req.agentID && req.agentID !== MAIN_AGENT_ID ? (await this.client.agents<AgentSnapshot>({ op: "snapshot" }).catch(() => undefined))?.agents?.find((a) => a.id === req.agentID) : undefined;
    const agent: AgentData = own ? { ...base0, connections: own.data.connections } : base0;
    const scope = req.project ? { agent, project: req.project } : { agent };
    const extra = mcp.tools(scope);
    const cloud = cloudStorageTools(this.client, scope);
    const stations = await connectedTools(this.client, req.agentID || MAIN_AGENT_ID, req.project?.connections);
    const browser = await agentBrowserTools(req.agentID || MAIN_AGENT_ID);
    const computer = await computerTools(this.client, {
      agentID: req.agentID || MAIN_AGENT_ID, ...(req.project ? { project: req.project } : {}),
    }).catch(() => undefined);
    // Kalender (calendar/store.ts): Agenten lesen die Termine mit `calendar_events`, sobald einer verbunden ist.
    await Promise.all([calendarStore().load(), Promise.race([loadBookingTools(), new Promise<void>((r) => setTimeout(r, 2000))])]);
    const calendar = calendarStore().tools();
    // Mail (mail/store.ts): Agenten sortieren und fassen zusammen; `mail_send` fragt immer (agents/permissions.ts).
    await mailStore().ready();
    // Etappe 7: was der Agent sich merkt, trägt seinen Namen (Reiter „Memory“ am Agenten)
    const memory = req.runID ? await runBrainHost(this.client, req.runID) : undefined;
    const tools = combineToolHosts(...[base, memory, ...(limited ? [bookingTools()] : [extra, cloud, computer, stations, browser, calendar, bookingTools(), mailStore().tools()])].filter((h) => h !== undefined));
    // BSD-392: Budget ab 80 % → ohne ausdrücklich gewähltes Modell auf Low routen (wie Swift `AgentBudget.forceLow`).
    const ref = req.model || !req.forceLow ? req.model : this.config.modelFor({ text: req.task ?? "" }, { forceLow: true }).choice?.ref;
    return this.modelEngine(ref, { tools, policy: req.policy, ...(req.runID ? { run: { id: req.runID, ...rights } } : {}) }, undefined, req.account);
  }

  /** ModelEngine für ein Modell („anbieter/modell“ aus den Einstellungen), sonst die Vorgabe für lokale Aufträge. */
  private async modelEngine(ref: string | undefined, extra?: { tools: ToolHost; policy: Parameters<ConstructorParameters<typeof AgentRunner>[0]["engine"]>[0]["policy"]; run?: SessionRun }, maxTokens?: number, account?: string): Promise<ChatEngine | undefined> {
    const choice = this.config.taskModel(ref, account);
    if (ref && !choice) throw new Error("Selected model unavailable. Reconnect its provider in Settings → Models, then retry.");
    if (!choice) return undefined;
    // BSD-257: ChatGPT (Codex) läuft als Sitzung auf dem Server; API-Modelle als ModelEngine.
    const engine = await this.config.engine(choice, { ...(extra ? { tools: extra.tools, policy: extra.policy, ...(extra.run ? { run: extra.run } : {}) } : {}), maxTokensPerReply: maxTokens });
    const plannerSelection = !extra && (!ref || ref === choice.ref) && (!account || account === choice.account)
      ? { model: choice.ref, ...(choice.account ? { account: choice.account } : {}) } : undefined;
    return Object.assign(engine, { modelRef: choice.ref, ...(plannerSelection && { plannerSelection }) });
  }

  // MARK: Tests/E2E

  installTestHook() {
    // Switching the test provider can activate the Home chat without a planner or a store write.
    const setScript = (next: TasksRuntime["runScript"]) => {
      const wasAvailable = this.canConverse();
      this.agentOverride = undefined;
      this.runScript = next;
      this.refresh(wasAvailable !== this.canConverse());
    };
    (globalThis as { __basedTasks?: unknown }).__basedTasks = {
      runtime: this,
      /** Scripted-Planer (Regeln, DE/EN) statt eines Modells; `delayMs` hält „Understanding“ sichtbar. */
      useRules: (delayMs = 0) => {
        this.plannerOverride = () => new RulesPlannerEngine({ delayMs });
        this.refresh();
        void this.runner.resume();
      },
      /** Skript für Unteragenten (ein Turn). */
      useAgentScript: (script: ScriptStep[], delayMs = 0) => {
        this.agentOverride = (req) => new ScriptedEngine({ script, tools: this.toolHost(), policy: req.policy, delayMs });
      },
      /** Wie `useAgentScript`, aber über die Werkzeuge eines echten Laufs: Schreibziele und Freigaben gelten. */
      useRunScript: (script: ScriptStep[], delayMs = 0) => {
        setScript({ script, delayMs });
      },
      /** Gespräch mit dem Hauptagenten: ein Skript für seine Antworten, eines für die Aufträge, die er daneben startet, und was danach zu merken ist. */
      useTalkScript: (answer: ScriptStep[], background: ScriptStep[], delayMs = 0, memories: unknown[] = []) => {
        setScript({ reply: answer, script: r => r.system === MEMORY_EXTRACTOR_SYSTEM ? [{ text: JSON.stringify({ memories }) }] : background, delayMs });
      },
      /** Squads: ein Skript für die Leitung eines Squads, eines für alle anderen Läufe (sonst gäbe jedes Mitglied wieder weiter). */
      useSquadScript: (lead: ScriptStep[], member: ScriptStep[], delayMs = 0) => {
        this.agentOverride = (req) => new ScriptedEngine({ script: (r) => (r.system?.includes("You lead the squad") ? lead : member), tools: this.toolHost(), policy: req.policy, delayMs });
      },
      /** Routinen mit Auslösern: Wartendes sofort feuern, als wären `aheadMs` vergangen, dann wartende Läufe starten. */
      flushRoutines: async (aheadMs = 0) => {
        await this.client.agents({ op: "routinesFlush", nowMs: Date.now() + aheadMs });
        await this.routinesTick(Date.now() + aheadMs);
        await this.agentsTick();
      },
      useModel: () => {
        this.plannerOverride = undefined;
        setScript(undefined);
      },
      setOnline: (on: boolean | undefined) => {
        this.onlineOverride = on;
        if (on !== false) void this.runner.resume();
      },
    };
  }
}

const OWNER_KEY = "based.tasks.owner";
const freshOwner = () => "tab-" + Math.random().toString(36).slice(2, 10);

const reloaded = () => (globalThis.performance?.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload";

/** Kennung dieses Browser-Tabs für Leases: überlebt Neuladen (sessionStorage), damit ein Auftrag, der beim Neuladen
 *  mitten in der Arbeit war, sofort weiterläuft statt auf das Ablaufen der eigenen Lease zu warten. */
function tabOwner(): string {
  const fresh = freshOwner();
  try {
    const s = globalThis.sessionStorage;
    const v = s?.getItem(OWNER_KEY);
    // Ohne Web Locks verrät nichts, ob ein anderer Tab diese Kennung hält. Sicher die eigene ist sie nur nach dem
    // Neuladen; ein verdoppelter Tab nimmt eine frische (Astra, E2-026).
    if (v && (globalThis.navigator?.locks || reloaded())) return v;
    s?.setItem(OWNER_KEY, fresh);
  } catch {
    // ohne sessionStorage: neue Kennung je Start
  }
  return fresh;
}

type Locks = Pick<LockManager, "request">;

/**
 * Beim Duplizieren eines Tabs kopiert der Browser den sessionStorage samt Kennung: der neue Tab hielte die Läufe des
 * ersten für seine eigenen, abgebrochenen (Prüfung 26.12.2026, C02-2). Deshalb hält jeder Tab seine Kennung mit einem
 * Web Lock; ist sie vergeben, bekommt er eine neue. Nach dem Neuladen ist das Lock frei. `undefined`: ohne Web Locks.
 */
export function claimTabOwner(locks: Locks | undefined = globalThis.navigator?.locks, wanted = tabOwner(), waitMs = 400): Promise<string> | undefined {
  if (!locks) return undefined;
  const hold = (name: string, signal?: AbortSignal) => new Promise<boolean>((resolve) => {
    // Das Lock bleibt, bis der Tab geht: die Promise darin endet nie.
    locks.request("based.tasks." + name, signal ? { signal } : {}, () => { resolve(true); return new Promise<void>(() => undefined); }).catch(() => resolve(false));
  });
  if (held.has(wanted)) return Promise.resolve(wanted);
  return hold(wanted, AbortSignal.timeout(waitMs)).then(async (ok) => {
    const owner = ok ? wanted : freshOwner();
    if (!ok) {
      void hold(owner);
      try { globalThis.sessionStorage?.setItem(OWNER_KEY, owner); } catch { /* gilt für diesen Start */ }
    }
    held.add(owner);
    return owner;
  });
}
/** Kennungen, die dieser Tab schon hält (AI aus und wieder an). */
const held = new Set<string>();

let shared: TasksRuntime | undefined;
/** Für die Auskunft an einem wartenden Lauf: `false`, wenn dieses Gerät kein Modell dafür hat. */
export const runsHere = (run: RunData): boolean => shared?.canRun(run) !== false;
export function tasksRuntime(client: StoreClient): TasksRuntime {
  if (!shared) {
    shared = new TasksRuntime(client);
    shared.installTestHook();
  }
  return shared;
}
