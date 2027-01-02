// BSD-243: Zeitpläne laufen auch bei geschlossener App. Der Server prüft die gesyncten Zeitplan-Records aller Agenten
// (nicht nur des Hauptagenten) und legt fällige Läufe als Run-Records an („queued“) – dieselbe Regel wie in der App
// (`claimSchedule` + `scheduledRun` aus @based/brain). Doppelausführung verhindert der weitergeschobene Termin: wer
// ihn zuerst weiterschiebt, legt den Lauf an (über Sync v2 sehen es alle).
// Teil 2: Ist auf dem Server ein Modell eingerichtet (`engine`), führt er wartende Läufe selbst aus – derselbe
// AgentRunner wie in der App, Lease über den Run-Record (läuft die App zugleich, übernimmt nur einer). Fragen
// überstehen einen Neustart und geben den Platz für andere Projekte frei. Die Antwort der App kommt über Sync.
import { CONNECTIONS_OFF, from, PROJECT_OFF, type Brief } from "@based/brain";
import { watchRunAccess } from "./run-access.js";
import { ProjectPlacement, type DeviceProbe } from "./device-placement.js";
import { randomUUID } from "node:crypto";
import { workspaceEvents } from "@based/brain/calendar";
import { isToolRequest, readBriefing, AGENT_TYPE, PLAN_TYPE, PROJECT_TYPE, AgentBrain, onAgentDevice, TaskRowAgents, RunRows, RUN_TYPE, SCHEDULE_TYPE, type RankAgentFacts, type RoutineJournal, AgentRunner, AgentStore, CALENDAR_START_WINDOW_MS, pagePathCandidates, calendarFires, nextCalendarFire, toMs, ChatStore, MAX_LEAD_MINUTES, triggerOf, mailFires, RoutineWatcher, type RoutineFire, type RoutineMailEvent, type AgentRunBackend, type AgentRunnerOptions, type Rec, type RunApproval, type RunData } from "@based/brain";
import { derivedID, isTaskTracker, parseKey, type StoreChange, type WorkspaceStore } from "@based/core";
import { RoutineQuota, type RoutineUsage } from "./routine-quota.js";
import { configuredReplays } from "./replay.js";
import { BackgroundProjects } from "./background.js";
import { adoptHomeTasks, HomeWatch } from "./home-tasks.js";
import type { EffectLedger } from "./effect-ledger.js";
import type { ToolRead } from "./tool-reads.js";
import type { Logger } from "./log.js";

export interface SchedulerOptions {
  rankFacts?: RankAgentFacts | undefined;
  deviceID?: string | undefined;
  pinnedOnly?: boolean | undefined;
  deviceProbe?: DeviceProbe;
  replays?: AgentRunnerOptions["replays"];
  takePictures?: AgentRunnerOptions["takePictures"];
  /** Abstand der Prüfungen (Standard 30 s). */
  intervalMs?: number;
  runTimeoutMs?: number;
  now?: () => number;
  log?: Logger;
  ledger?: EffectLedger;
  /** Aktuell aufgelöstes Ziel und aktuelle Berechtigung der zustimmenden Person. */
  effectInput?: (name: string, input: unknown) => unknown;
  runAllowed?: (id: string) => boolean;
  /** Runs what the server does on its own after a change, so that it does not count as a request by whoever made it. */
  unasked?: (work: () => void) => void;
  /** Runs what the server writes because of a run in the name of whoever asked for that run. */
  onBehalf?: <T>(runID: string, work: () => T) => T;
  /** May the one who agreed allow this tool for this run? */
  approverValid?: (runID: string, tool: string) => boolean;
  /** Nobody but the owner had a say in this run or routine. Others never see mail that arrives. */
  personalRun?: (id: string) => boolean;
  /** Routines that lost the owner's connections with an update, for a reason nobody can tell any more. Named once. */
  unclearRoutines?: (ids: readonly string[]) => string[];
  journal?: RoutineJournal;
  projectModel?: import("@based/brain").ModelEngine | undefined;
  /** Teil 2: Engine für Läufe auf dem Server (ohne: Läufe warten auf die App). */
  recover?: AgentRunnerOptions["recover"];
  engine?: AgentRunnerOptions["engine"] | undefined;
  /** Kennung dieses Prozesses für Leases und die Kennungen früherer Starts (run-owners.ts). */
  owner?: string | undefined;
  deadOwner?: AgentRunnerOptions["deadOwner"];
  /** Was außerhalb des Workspaces dazukam (neueste Mail), als kurze Kennung: entscheidet mit, ob der Hauptagent nachsieht. */
  outside?: (() => string) | undefined;
  pollBriefing?: () => boolean;
  routineUsage?: RoutineUsage;
  /** Can a provider run something right now? Without a yes, requests from Home stay with the app. */
  modelReady?: (() => Promise<boolean>) | undefined;
  runSources?: RunSources | undefined;
}

// Keine Rohdaten im Journal. Eine alte Freigabe darf weder für einen anderen Lauf noch geänderte Eingaben gelten.
function approvalGate(ledger: EffectLedger, { effectInput, approverValid }: SchedulerOptions): NonNullable<AgentRunnerOptions["approvalGate"]> {
  const scope = (r: Rec<RunData>, q: RunApproval) => [r.id, r.data.agentID, r.data.projectID, r.data.chatID, q.callID,
    q.scope && effectInput ? effectInput(q.name, q.arguments) : q.arguments,
    ...(r.data.deviceID ? [r.data.deviceID] : []), ...(q.scope ? [q.scope] : [])];
  return {
    register(run, question) {
      const id = "run:" + randomUUID();
      ledger.record(id, undefined, question.name, scope(run, question));
      return id;
    },
    claim: (r, q) => !!q.server && approverValid?.(r.id, q.name) !== false && ledger.claim(q.server, q.name, scope(r, q)),
    cancel: id => ledger.cancel(id),
    finish: (id, outcome) => ledger.finish(id, outcome),
  };
}

/** Whose text a run reads, kept by the server (run-access.ts). */
export interface RunSources { note(runID: string, brief: Brief): void; withhold(runID: string, brief: Brief): boolean[]; personal(runID: string): boolean; computes(runID: string): boolean; readsOthers(read: ToolRead): boolean }

/** Run-Backend direkt über den Server-Store (gleiche Records wie über Sync v2). */
export function storeRunBackend(agents: AgentStore, chats: ChatStore, rankFacts?: RankAgentFacts, sources?: RunSources): AgentRunBackend {
  const a = <T>(f: () => T) => Promise.resolve().then(f);
  const brain = new AgentBrain(agents.store);
  return {
    runs: () => a(() => agents.runs()), run: (id) => a(() => agents.run(id)), claimRun: (id, o, step) => a(() => agents.claimRun(id, o, undefined, step)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), agents: () => a(() => agents.agents()), projects: () => a(() => agents.projects()),
    schedules: () => a(() => agents.schedules()), claimSchedule: (id, n) => a(() => agents.claimSchedule(id, n)),
    fireDueSchedule: (id, n) => a(() => agents.fireDueSchedule(id, n)),
    chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)),
    chatLoad: (id) => a(() => chats.load(id)),
    projectUpdate: (id, md, runID) => a(() => agents.projectUpdate(id, md, runID)),
    ...(sources ? {
      noteSources: (id, brief) => a(() => sources.note(id, brief)), withhold: (id, brief) => a(() => sources.withhold(id, brief)),
      readsOthers: (_id, input, output) => a(() => sources.readsOthers({ input, output })),
      limits: id => a(() => sources.personal(id) ? undefined : sources.computes(id) ? CONNECTIONS_OFF : PROJECT_OFF),
    } : {}),
    briefing: (id, now) => readBriefing(agents.store, id, now),
    contextPack: (id) => rankFacts ? agents.rankedContextPack(id, rankFacts) : a(() => agents.contextPack(id)),
    plans: () => a(() => agents.plans()),
    conversation: () => a(() => agents.conversation()),
    memories: () => a(() => brain.activeMemories()), saveOwn: (m) => a(() => brain.saveOwn(m)),
  };
}

/** Höchstens so viele Ereignisse legt der Server am Stück an; der Rest folgt gleich danach, dazwischen kommen Anfragen dran. */
const EVENTS_PER_TURN = 10;

/** So lange wartet das Beenden auf Projektaufträge; ein Modell, das den Abbruch nicht beachtet, hält es nicht auf. */
const PROJECT_STOP_MS = 2_000;

/** Shown at a run that only an older app is there to execute. */
export const APP_TOO_OLD = "Not started: this contains text from someone else, and the Based app that tried is too old to keep your mail and calendar out. Update that app, or let your server run it.";
/** Why a run ended before it began. Names nobody: everyone who sees the run can read it. */
export const RUN_NOT_ALLOWED = "Not started. The account that asked for this cannot run agents here. The owner can ask for it in a new run.";

/** Shown for a routine that waits for mail but may not see any. */
export const ROUTINE_NOT_ALONE = "Not started for new mail. Another account changed this routine, so it runs without your mail. If it should react to mail, create it again.";
/** Written once into the history of such a routine, where its owner looks when something is missing. */
export const ROUTINE_UNCLEAR = "Another account created or changed this routine before the last update, so it runs without your personal connections, such as mail and calendar. If it should use them, create it again.";

export class Scheduler {
  private readonly owner: string;
  private readonly placement?: ProjectPlacement;
  private readonly shutdown = new AbortController();
  private readonly calendarFailures = new Map<string, number>();
  private activeCalendars = new Set<string>();
  private settled: ReturnType<typeof setTimeout> | undefined;
  private deadline: number | undefined;
  /** Der Wecker zu `deadline` ist ohne Wartezeit gestellt. */
  private immediate = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Wecker für den nächsten Uhr- oder Kalender-Termin; der Takt (`timer`) bleibt für alles, was er nicht kennt. */
  private alarm: ReturnType<typeof setTimeout> | undefined;
  /** Bis hierhin sind Termine geprüft. Was schon davor fällig war, holt nur der Takt nach. */
  private checkedAt = 0;
  private calendarAt: number | undefined;
  private alarmAt: number | undefined;
  private readonly agents: AgentStore;
  private readonly tasks: TaskRowAgents | undefined;
  /** Läufe als Zeilen der Datenbank „Runs“ (24.12.2026): der Server trägt ein, was er selbst ausführt. */
  private readonly runRows: RunRows;
  private readonly now: () => number;
  /** Teil 2: führt Läufe aus, wenn ein Modell eingerichtet ist. */
  readonly runner: AgentRunner | undefined;
  readonly projects: BackgroundProjects | undefined;
  private readonly home: HomeWatch | undefined;
  /** Mit aktiver Engine zählen auch Offline-Änderungen aus dem Sync. */
  readonly routines: RoutineWatcher;
  private wake: ReturnType<typeof setImmediate> | undefined;
  private quotaAlarm: { at: number; timer: ReturnType<typeof setTimeout> } | undefined;
  private unobserve: (() => void) | undefined;

  constructor(readonly store: WorkspaceStore, private readonly opts: SchedulerOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.owner = opts.owner ?? "server:" + randomUUID();
    this.agents = new AgentStore(store, this.now, opts.deviceID, opts.pinnedOnly);
    if (opts.engine && opts.deviceID) this.placement = new ProjectPlacement(this.agents,
      opts.deviceProbe ?? ((folder, tool) => ({ folderReady: !folder, toolsReady: !tool })),
      () => Math.max(0, 2 - (this.runner?.activeRuns.length ?? 0)), this.now);
    this.agents.outside = opts.outside;
    this.agents.pollBriefing = opts.pollBriefing;
    this.runRows = new RunRows(store, this.agents, { onError: () => opts.log?.warning("scheduler: run row failed") });
    this.projects = !opts.pinnedOnly && opts.projectModel && opts.ledger ? new BackgroundProjects(this.agents, opts.projectModel, opts.ledger, this.now, opts.log) : undefined;
    this.tasks = opts.engine ? new TaskRowAgents(store, this.agents, {
      server: true, ...(opts.onBehalf ? { onBehalf: opts.onBehalf } : {}), wake: () => this.wakeRunner(), onError: () => opts.log?.warning("scheduler: task assignment failed"),
    }) : undefined;
    const quota = opts.routineUsage && new RoutineQuota(this.agents, opts.routineUsage, this.now,
      () => this.wakeRunner("quota"), at => this.recheckQuotaAt(at));
    const checkAccess = watchRunAccess(this.agents, opts.runAllowed);
    this.runner = opts.engine
      ? new AgentRunner({
        onChange: () => { if (this.runner) checkAccess(this.runner); },
        replays: opts.replays ?? configuredReplays(opts.log), takePictures: opts.takePictures,
        deviceID: opts.deviceID, pinnedOnly: opts.pinnedOnly, backend: storeRunBackend(this.agents, new ChatStore(store), opts.rankFacts, opts.runSources), engine: opts.engine, owner: this.owner, now: this.now,
        runTimeoutMs: opts.runTimeoutMs ?? 15 * 60_000, canStart: (run) => opts.runAllowed?.(run.id) !== false && (!run.data.placement || this.placement?.ready(run) === true) && this.tasks!.ready(run)
          && !(run.data.resume?.server && opts.ledger?.askedElsewhere(run.data.resume.server)) && (!quota || quota.ready(run)),
        approvals: "defer", autoRetry: true, onFree: () => this.wakeRunner(), pathOf: (id) => pagePathCandidates(store, id), ...(opts.recover ? { recover: opts.recover } : {}), ...(opts.deadOwner ? { deadOwner: opts.deadOwner } : {}), ...(opts.ledger ? { approvalGate: approvalGate(opts.ledger, opts) } : {}),
      })
      : undefined;
    this.home = this.runner && !opts.pinnedOnly && opts.modelReady ? new HomeWatch(this.agents, () => { void this.adoptHome(); }) : undefined;
    this.routines = new RoutineWatcher(store, () => this.ownedSchedules(), {
      now: this.now, receiveRemote: !!opts.engine, ...(opts.journal ? { journal: opts.journal } : {}),
    });
  }

  /** Läuft auf dem Server ein Ausführer? (sonst nur bei offener App) */
  get executes(): boolean {
    return this.runner !== undefined;
  }

  /** Called after the role change commits. Stop effects even if saving the cancellation fails. */
  revokeRuns(ids: readonly string[]) {
    for (const id of ids) this.runner?.cancel(id);
    for (const id of ids) {
      const data = this.agents.run(id)?.data;
      if (!data || !["queued", "running", "needsYou"].includes(data.status)) continue;
      // Once a host has started an external effect, only its journal can report the outcome.
      if (isToolRequest(data) && data.status === "running") continue;
      try {
        this.agents.updateRun(id, { requireOpen: true, status: "cancelled", lease: null, approval: null, resume: null });
      } catch { this.opts.log?.warning("scheduler: could not save revoked run"); }
    }
  }

  /** A run nobody may start would wait forever without a word. */
  private closeBlockedRuns() {
    if (!this.opts.runAllowed || this.store.isReadOnly) return;
    for (const { id, data } of this.agents.runs()) {
      if (data.status !== "queued" || data.external || isToolRequest(data) || this.opts.runAllowed(id)) continue;
      try {
        this.agents.updateRun(id, { requireOpen: true, status: "cancelled", result: RUN_NOT_ALLOWED, lease: null, approval: null, resume: null });
      } catch { this.opts.log?.warning("scheduler: could not close a blocked run"); }
    }
  }

  private nameUnclearRoutines() {
    if (!this.opts.unclearRoutines || this.opts.pinnedOnly || this.store.isReadOnly) return;
    const schedules = new Map(this.agents.schedules().map(s => [s.id, s]));
    for (const id of this.opts.unclearRoutines([...schedules.keys()])) {
      this.noteRoutine(schedules.get(id)!, ROUTINE_UNCLEAR, derivedID("routine-unclear", id));
    }
  }

  /** An entry in the history of a routine, without a run behind it. */
  private noteRoutine(s: ReturnType<AgentStore["schedules"]>[number], result: string, entry: string) {
    try {
      if (this.store.isReadOnly || this.agents.run(entry)) return;
      this.agents.createRun({ kind: "schedule", scheduleID: s.id, agentID: s.data.agentID, title: s.name, instructions: from(s.id, s.data.prompt), status: "failed", loopGuard: true, result,
        ...(s.data.deviceID !== undefined ? { deviceID: s.data.deviceID } : {}), ...(s.data.projectID ? { projectID: s.data.projectID } : {}) }, entry);
    } catch { this.opts.log?.warning("scheduler: could not note a changed routine"); }
  }

  private ownedSchedules() {
    return this.agents.schedules().filter(({ id, data }) => this.opts.runAllowed?.(id) !== false && onAgentDevice(data, this.opts.deviceID, this.opts.pinnedOnly));
  }

  private watchCalendars(initial = false) {
    const journal = this.opts.journal;
    if (!journal || this.store.isReadOnly || !this.executes) return;
    const active = new Set<string>();
    const added: string[] = [];
    for (const s of this.ownedSchedules()) {
      if (!s.data.enabled || !triggerOf(s.data)?.serverCalendar) continue;
      active.add(s.id);
      if (initial ? journal.calendarThrough(s.id) === undefined : !this.activeCalendars.has(s.id)) added.push(s.id);
    }
    this.markCalendars(added, this.now());
    this.activeCalendars = active;
  }

  /** Alle Kalender-Routinen einer Runde in einem Commit statt in je einem. */
  private markCalendars(ids: readonly string[], through: number) {
    const journal = this.opts.journal;
    if (!journal || !ids.length) return;
    const write = () => { for (const id of ids) journal.markCalendar(id, through); };
    if (journal.batch) journal.batch(write);
    else write();
  }

  start() {
    if (this.timer || this.shutdown.signal.aborted) return;
    if (!this.opts.pinnedOnly && !this.store.isReadOnly) this.agents.reconcileDelegations();
    if (this.executes) this.agents.announceDevice();
    this.nameUnclearRoutines();
    this.routines.prime();
    this.watchCalendars(true);
    const tasks = this.tasks;
    const react = (c: StoreChange) => {
      if (c.keys.some((key) => key.startsWith("block:") && this.store.blocks.get(key.slice(6))?.type === SCHEDULE_TYPE)) {
        this.routines.prime();
        this.watchCalendars();
        this.armAlarm();
      }
      this.routines.note(c);
      this.armEvents();
      if (!this.store.isReadOnly) this.runRows.noteChange(c);
      if (this.store.isReadOnly) return;
      this.projects?.noteChange(c);
      this.home?.noteChange(c);
      if (!tasks) return;
      tasks.noteChange(c);
      for (const key of c.keys) {
        const { kind, id } = parseKey(key);
        if (kind !== "block") continue;
        const type = this.store.blocks.get(id)?.type;
        if (type === "agentDevice" || type === PROJECT_TYPE || type === PLAN_TYPE || type === AGENT_TYPE) this.wakeRunner();
        if (type !== RUN_TYPE) continue;
        const run = this.agents.run(id);
        if (run && run.data.status !== "running" && !run.data.external && run.data.kind !== "main") this.wakeRunner();
      }
    };
    const unasked = this.opts.unasked ?? ((work: () => void) => work());
    this.unobserve = this.store.observe(c => unasked(() => react(c)));
    if (tasks && !this.store.isReadOnly) {
      // Replay only the assignment and delivery gaps once, including a crash between the two commits.
      const grants = new Set([this.agents.main(), ...this.agents.agents().map(a => a.data)].flatMap(a =>
        Array.isArray(a.writeScope?.databases) ? a.writeScope.databases.map(d => d?.id) : []));
      for (const db of this.store.databases.values()) {
        if (grants.has(db.id) || isTaskTracker(this.store.blocks.get(db.blockID))) tasks.noteEdited(this.store.children("d:" + db.id));
      }
      for (const run of this.agents.runs()) if (run.data.taskRowID) tasks.report(run.id);
      this.wakeRunner();
    }
    this.timer = setInterval(() => { void this.cycle(); }, this.opts.intervalMs ?? 30_000);
    this.timer.unref?.();
    this.armEvents();
    this.checkedAt = this.now();
    this.armAlarm();
  }

  /**
   * Den Wecker auf den nächsten Termin stellen: bis 25.12.2026 fand ihn erst der Takt, im Schnitt 15 s und höchstens 30 s
   * zu spät. Was bei der letzten Prüfung schon überfällig war (Server aus, spät abgeglichen), wartet weiter auf den Takt:
   * so kommt nach einem Neustart zuerst an, was die App inzwischen selbst ausgeführt hat.
   */
  private armAlarm(renew = false) {
    if (!this.unobserve) return;
    let next = this.calendarAt !== undefined && this.calendarAt > this.checkedAt ? this.calendarAt : undefined;
    for (const { data } of this.ownedSchedules()) {
      if (!data.enabled || data.nextAt === undefined) continue;
      const at = toMs(data.nextAt);
      if (at > this.checkedAt && (next === undefined || at < next)) next = at;
    }
    if (this.alarm && this.alarmAt === next && !renew) return;
    if (this.alarm) clearTimeout(this.alarm);
    this.alarm = undefined;
    this.alarmAt = next;
    if (next === undefined) return;
    this.alarm = setTimeout(() => {
      this.alarm = undefined;
      if (this.store.isReadOnly) return;
      const now = this.now();
      let fired = this.clock(now);
      if (this.calendarAt !== undefined && this.calendarAt <= now) fired += this.safeCalendar(now);
      this.recorded(fired);
      this.checkedAt = now;
      this.armAlarm();
    }, Math.max(1, Math.min(2_147_483_647, Math.ceil(next - this.now()))));
    this.alarm.unref?.();
  }

  private cycleProjects() {
    return this.projects?.cycle().catch((e: unknown) => this.opts.log?.warning("scheduler: project failed", { error: e instanceof Error ? e.name : "unknown" }));
  }

  // A burst of changes wakes the queue once after the transaction, without checking calendar or clock triggers.
  private wakeRunner(reason: "change" | "quota" = "change") {
    // A caller can request a single cycle without starting the recurring timer.
    // Finish its asynchronous quota lookup without enabling general background processing.
    if (this.shutdown.signal.aborted || this.wake || (!this.unobserve && reason !== "quota")) return;
    this.wake = setImmediate(() => {
      this.wake = undefined;
      if (!this.shutdown.signal.aborted && !this.store.isReadOnly) {
        this.placement?.refresh();
        this.closeBlockedRuns();
        void this.runner?.tick(false).catch(() => this.opts.log?.warning("scheduler: queue failed"));
      }
    });
  }

  // Only the earliest account deadline needs a timer. The queue rechecks eligibility
  // and sets the next deadline, including when a waiting run has since been cancelled.
  private recheckQuotaAt(at: number) {
    if (!this.unobserve || (this.quotaAlarm && this.quotaAlarm.at <= at)) return;
    if (this.quotaAlarm) clearTimeout(this.quotaAlarm.timer);
    const timer = setTimeout(() => {
      this.quotaAlarm = undefined;
      this.wakeRunner();
    }, Math.max(1, Math.ceil(at - this.now())));
    timer.unref?.();
    this.quotaAlarm = { at, timer };
  }

  private armEvents() {
    if (!this.unobserve) return;
    const next = this.routines.nextDue;
    // Schon Fälliges (Rest einer großen Menge) nicht an einen Wecker hängen, der vor einem Uhrensprung gestellt wurde.
    // Ein sofortiger Wecker bleibt stehen: sonst schöbe ihn jede weitere Änderung im Store wieder hinaus.
    const overdue = next !== undefined && next <= this.now();
    if (this.deadline === next && (!overdue || this.immediate)) return;
    this.immediate = overdue;
    if (this.settled) clearTimeout(this.settled);
    this.deadline = next;
    if (next === undefined) return;
    this.settled = setTimeout(() => {
      this.deadline = undefined;
      if (!this.store.isReadOnly) this.fireEvents(this.now());
    }, Math.max(0, Math.min(2_147_483_647, next - this.now())));
    this.settled.unref?.();
  }

  private fireEvents(now: number) {
    let fired = 0, success = false;
    const failed = new Set<string>();
    try {
      for (const f of this.routines.due(now, EVENTS_PER_TURN)) {
        try {
          if (this.opts.runAllowed?.(f.routineID) === false) continue;
          if (this.agents.fireRoutine(f.routineID, f.cause, now, { recordSkipped: true })) fired++;
        } catch (e) {
          if (f.journalKey) failed.add(f.journalKey);
          if (f.journalKey && (f.failures ?? 0) >= 2) {
            try {
              this.agents.failRoutineDelivery(f.routineID, f.cause);
              failed.delete(f.journalKey);
            } catch { this.opts.log?.warning("scheduler: failed to save delivery error"); }
          }
          this.opts.log?.warning("scheduler: routine failed", { error: e instanceof Error ? e.name : "unknown" });
        }
      }
      success = !this.store.isReadOnly;
    } catch (e) {
      this.opts.log?.warning("scheduler: routine failed", { error: e instanceof Error ? e.name : "unknown" });
    } finally {
      try { this.routines.acknowledge(success, failed); }
      catch { this.opts.log?.warning("scheduler: could not acknowledge routine journal"); }
      this.armEvents();
    }
    return fired;
  }

  /** Warten, bevor die Datenbank schließt: laufende Läufe werden noch übergeben. */
  async stop(): Promise<void> {
    // Eine langsame Modellprüfung darf nach dem Schließen des Stores keine Aufträge mehr übernehmen.
    this.shutdown.abort();
    if (this.quotaAlarm) clearTimeout(this.quotaAlarm.timer);
    this.quotaAlarm = undefined;
    if (this.settled) clearTimeout(this.settled);
    this.deadline = undefined;
    if (this.wake) clearImmediate(this.wake);
    this.wake = undefined;
    if (this.alarm) clearTimeout(this.alarm);
    this.alarm = undefined;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.unobserve?.();
    this.unobserve = undefined;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const projects = this.projects && Promise.race([this.projects.stop(), new Promise<void>((r) => { limit = setTimeout(r, PROJECT_STOP_MS); })]);
    this.home?.stop();
    await Promise.all([projects, this.runner?.shutdown().catch(() => this.opts.log?.warning("scheduler: could not hand over active runs"))]);
    clearTimeout(limit);
  }

  /** Eine Runde: fällige Zeitpläne anlegen, dann (mit Modell) wartende Läufe starten. */
  async cycle(): Promise<number> {
    if (this.shutdown.signal.aborted) return 0;
    const fired = this.tick();
    this.closeBlockedRuns();
    const projects = this.cycleProjects();
    if (this.runner && !this.store.isReadOnly) {
      await this.adoptHome();
      if (!this.shutdown.signal.aborted) await this.runner.tick(false).catch((e: unknown) => this.opts.log?.warning("scheduler: run failed", { error: e instanceof Error ? e.name : "unknown" }));
    }
    await projects;
    return fired;
  }

  private async adoptHome() {
    if (!this.home || !this.opts.modelReady || this.store.isReadOnly) return;
    await adoptHomeTasks(this.agents, this.owner, this.now(), this.opts.modelReady, this.shutdown.signal)
      .catch((e: unknown) => this.opts.log?.warning("scheduler: request from Home failed", { error: e instanceof Error ? e.name : "unknown" }));
  }

  hasRun(id: string): boolean {
    return this.agents.run(id) !== undefined;
  }

  mailFinished(id: string) {
    const run = this.agents.run(id);
    return run && ["done", "failed", "cancelled"].includes(run.data.status);
  }

  mailRules(event: RoutineMailEvent) {
    const owned = this.ownedSchedules(), alone = owned.filter(s => this.opts.personalRun?.(s.id) !== false);
    if (alone.length < owned.length) this.noteKeptFromMail(owned.filter(s => !alone.includes(s)), event);
    return mailFires(alone, event);
  }

  /** Once a day for each, and nothing about the message: others can read the history. */
  private noteKeptFromMail(routines: ReturnType<AgentStore["schedules"]>, event: RoutineMailEvent) {
    const day = new Date(this.now()).toISOString().slice(0, 10), kept = new Set(mailFires(routines, event).map(fire => fire.routineID));
    // The message is still being saved in the same database.
    queueMicrotask(() => { for (const s of routines) if (kept.has(s.id)) this.noteRoutine(s, ROUTINE_NOT_ALONE, derivedID("routine-mail", s.id, day)); });
  }

  deliverMail(fire: RoutineFire, attempts = 0) {
    if (this.store.isReadOnly) throw new Error("Workspace is read-only");
    if (this.opts.runAllowed?.(fire.routineID) === false) return undefined;
    if (fire.mail) {
      // Zwischen Ankunft und Zustellung (Fehler, Neustart) kann die Routine geändert worden sein: neu zuordnen.
      const current = this.mailRules(fire.mail).find((f) => f.routineID === fire.routineID);
      if (!current || current.cause.mailTriage !== fire.cause.mailTriage) return undefined;
    }
    try {
      const run = this.agents.fireRoutine(fire.routineID, fire.cause, this.now(), { recordSkipped: true });
      if (!this.executes && fire.cause.mailTriage && run?.data.status === "queued") {
        this.agents.updateRun(run.id, { result: "Waiting for a subscription on the server." });
      }
      return run;
    } catch (error) {
      if (attempts < 2) throw error;
      this.agents.failRoutineDelivery(fire.routineID, fire.cause);
      return undefined;
    }
  }

  /** Neue Mail (vom Mail-Dienst des Servers): passende Routinen als Läufe anlegen. Gibt die Zahl der angelegten Läufe zurück. */
  mailReceived(e: RoutineMailEvent): number {
    if (this.store.isReadOnly) return 0;
    let fired = 0;
    for (const f of this.mailRules(e)) if (this.deliverMail(f)) fired += 1;
    return fired;
  }

  /** Only explicitly enabled server triggers read the workspace calendar. No external calendar polling. */
  private calendar(now: number): number {
    this.calendarAt = undefined;
    if (!this.executes) return 0;
    const enabled = this.ownedSchedules().filter(({ data }) => {
      const trigger = triggerOf(data);
      return data.enabled && trigger?.event === "calendar.event" && trigger.serverCalendar === true;
    });
    if (!enabled.length) return 0;
    const active = new Set(this.agents.projects().filter((p) => p.data.status === "active").map((p) => p.id));
    const routines = enabled.filter(({ data }) => !data.projectID || active.has(data.projectID));
    const journal = this.opts.journal;
    const checks = routines.map((s) => ({ s, last: journal?.calendarThrough(s.id) ?? now }));
    const fromMs = Math.min(now - CALENDAR_START_WINDOW_MS, ...checks.map(({ last }) => last));
    const events = workspaceEvents(this.store, { fromMs, toMs: now + MAX_LEAD_MINUTES * 60_000 + 1 });
    this.calendarAt = nextCalendarFire(routines, events, now);
    let created = 0;
    const checked: string[] = [];
    for (const { s, last } of checks) {
      let success = true;
      for (const { routineID, cause } of calendarFires([s], events, now, last)) {
        const key = routineID + "/" + cause.key;
        const event = { ...cause, serverCalendar: true };
        try {
          if (this.agents.fireRoutine(routineID, event, now, { recordSkipped: true })) created++;
          this.calendarFailures.delete(key);
        } catch {
          const attempts = (this.calendarFailures.get(key) ?? 0) + 1;
          this.calendarFailures.set(key, attempts);
          if (attempts >= 3) {
            try {
              this.agents.failRoutineDelivery(routineID, event);
              this.calendarFailures.delete(key);
              continue;
            } catch { this.opts.log?.warning("scheduler: failed to save calendar error"); }
          }
          success = false;
          this.opts.log?.warning("scheduler: calendar delivery failed");
        }
      }
      if (success) checked.push(s.id);
    }
    this.markCalendars(checked, now);
    return created;
  }

  /** Fällige Zeitpläne übernehmen und Läufe anlegen. Gibt die Zahl der angelegten Läufe zurück. */
  tick(): number {
    if (this.store.isReadOnly) return 0;
    if (!this.opts.pinnedOnly) this.agents.reconcileDelegations();
    if (this.executes) this.agents.announceDevice();
    const now = this.now();
    let fired = this.clock(now);
    if (this.routines.nextDue !== undefined && this.routines.nextDue <= now) fired += this.fireEvents(now);
    fired += this.safeCalendar(now);
    this.placement?.refresh();
    this.recorded(fired);
    this.checkedAt = now;
    this.armAlarm(true); // auch nach einem Uhrensprung oder Ruhezustand wieder richtig
    return fired;
  }

  private recorded(count: number) {
    if (count > 0) this.opts.log?.info("scheduler: recorded scheduled runs", { count });
  }

  private safeCalendar(now: number): number {
    try { return this.calendar(now); }
    catch (e) { this.opts.log?.warning("scheduler: calendar trigger failed", { error: e instanceof Error ? e.name : "unknown" }); }
    return 0;
  }

  private clock(now: number): number {
    let fired = 0;
    for (const s of this.ownedSchedules()) {
      if (!s.data.enabled || s.data.nextAt === undefined) continue;
      try {
        // Der gleiche Termin erhält auf Server und App dieselbe ID, selbst vor dem nächsten Abgleich.
        if (this.agents.fireDueSchedule(s.id, now)) fired += 1;
      } catch (e) {
        this.opts.log?.warning("scheduler: schedule failed", { error: e instanceof Error ? e.name : "unknown" });
      }
    }
    return fired;
  }
}
