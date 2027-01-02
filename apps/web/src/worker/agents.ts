// BSD-195/196/160: Agenten-Seite des Store-Hosts (Muster: worker/chat.ts). Aufträge, Runs, Projekte, Zeitpläne und
// die Einstellungen des Hauptagenten liegen als Records im Store (AgentStore); geplant und gerechnet wird im
// Hauptthread (tasks/runtime.ts), weil Engine und API-Schlüssel dort leben. Jede Liste, die sich ändert (lokal, anderer
// Tab, Sync), geht als `agents`-Ereignis an alle Clients.
import { briefText, fixed, fromOpen, said } from "@based/brain";
import { dueRule, dueState, finishedSince, personalPriorities, projectOnlyRows, type BriefingSource, type FinishedQuery } from "@based/brain/home";
import { WORKSPACE_EVENT, workspaceEventByID, workspaceEventIndex, workspaceEventsOfTask, workspaceCalendarRevision, importAppointments, workspaceEvents, changeWorkspaceEvent, type EventChange } from "@based/brain/calendar";
import { canonicalEqual, ensureWorkspaceRuns, isTrashed, rowsOf, titleOf, WORKSPACE_TASKS_DATABASE_ID, parseKey, type JSONValue, type NotionComment, type StoreChange, type WorkspaceStore } from "@based/core";
import { pendingReviews, requestStates } from "../inbox/approval.js";
import { projectConflict } from "../home/projectFields.js";
import { withAllowed } from "../home/projectPolicy.js";
import { hasMeta, routineJournal } from "./routineJournal.js";
import type { WorkspaceTools } from "@based/brain/tools";
import {
  commentPage, commentPages, writeNotionComments, briefingScope, readBriefing, changeProjectWorkflow, type ProjectWorkflowAction, cleanScope, codingBrief, codingTask, followCodingRun, handInCodingRun, startCodingRun, type CodingRunSession, type RunCoding, type AgentWriteScope, PAGE_COMMENT_TYPE, changePageComment, changeTaskComment, commentOwner, type CommentAnchor, type CommentChange, pageDiscussion, postPageComment, triggerOf, scheduleActivity, isServerOwner, withSavedBy, saveQuickCapture, type QuickCapture, addConnection, addTaskComment, delegateTask, taskAssignees, unassignTask, undoAssign, type AssignBack, domain, taskActivity, readWorkflow, saveWorkflow, type WorkflowStep, taskSubtasks, addSubtask, AGENT_RECORD_TYPES, addCompanyPolicySource, companyPolicyRecord, AgentStore, TaskRowAgents, RunRows, runOfRow, runRowID, runWritten, INBOX_RECORD_TYPES, InboxStore, RoutineWatcher, answerToolRequest, CONNECTION_TYPE, listConnections, removeConnection, updateConnection,
  type ConnectionPatch, type NewConnection, type InboxCategory, type InboxSyncExtra, type AgentData, type AgentInput, type Assignee, type SquadInput, type TeamInput, type PlanInput, type AgentSnapshot, type NewRun, type PlannerExample, type ProjectData, type ProjectStatus, type RunApproval, type RunData, type RunPatch, type RoutineTrigger, type RoutineTargetInput, type RunCause, type TaskEvent, type CheckInSettings } from "@based/brain";

/** Löschen und Verwandtes, das ⌘Z zurückholt. */
export type AgentRemoval = Extract<AgentAction, { op: "deleteAgent" | "deleteSquad" | "saveTeam" | "deletePlan" | "trashProject" | "deleteSchedule" | "removeMilestone" | "changeTaskComment" | "changePageComment" }>;

export type AgentAction =
  | { op: "snapshot" }
  | ({ op: "finishedSince" } & FinishedQuery)
  | { op: "runBrainSpecs" }
  | { op: "runWorkspaceTool"; connected?: BriefingSource[]; runID: string; name: string; input: JSONValue }
  | { op: "runBrainTool"; runID: string; name: string; input: JSONValue }
  | { op: "saveCapture"; item: QuickCapture }
  | { op: "calendarRange"; fromMs: number; toMs: number; zone: string }
  | { op: "calendarTasks" }
  | { op: "calendarIndex" }
  /** Termine, die für diese Aufgabe im Kalender stehen (Antwort: CalendarEvent[]). */
  | { op: "taskEvents"; rowID: string }
  | { op: "calendarEvent"; id: string }
  | { op: "calendarImport"; fields: Parameters<typeof importAppointments>[1] }
  | { op: "calendarChange"; change: EventChange }
  | { op: "reconcileDelegations" }
  | { op: "createTask"; input: string; id?: string; source?: string; projectID?: string }
  | { op: "tasks" }
  | { op: "task"; id: string }
  | { op: "apply"; id: string; event: TaskEvent }
  | { op: "claim"; id: string; owner: string; ttl?: number }
  | { op: "release"; id: string; owner: string }
  | { op: "addTaskUsage"; id: string; usage: { inputTokens: number; outputTokens: number; costUSD: number }; model?: string }
  | { op: "execute"; id: string; confirmed?: boolean }
  | { op: "undo"; id: string }
  | { op: "stopRun"; id: string }
  | { op: "fileNote"; id: string; reason: string; dismiss?: boolean }
  | { op: "deleteTask"; id: string }
  | { op: "planningContext" }
  | { op: "addExample"; example: PlannerExample }
  | { op: "clearExamples" }
  | { op: "runs" }
  | { op: "run"; id: string }
  /** Elijá 13.12.: „Assign task“ legt immer eine Aufgabe an oder nimmt eine bestehende (Antwort: DelegateResult). */
  /** Home-Vorschau: wer an der Aufgabe arbeitet (Antwort: TaskAssignees), und Agenten/Squads aus ihrem Feld nehmen (Antwort: entfernte Werte). */
  | { op: "taskAssignees"; rowID: string }
  | { op: "unassignTask"; rowID: string }
  /** Die ersten Tage (home/firstDays.ts): Stand einer Aufgabe, auch einer erledigten (Antwort: DueState oder null). */
  | { op: "taskState"; rowID: string }
  /** ⌘Z nach „Assign“: nur zurück, was diese Zuweisung geändert hat. */
  | { op: "undoAssign"; rowID: string; back: AssignBack }
  | ({ op: "delegate" } & Parameters<typeof delegateTask>[2])
  /** Offene Aufgaben aller Tracker nach Titel (für „bestehende Aufgabe wählen“). */
  | { op: "setPersonalIssue"; id: string; personal: boolean }
  | { op: "assignIssue"; id: string; to: Assignee }
  | { op: "searchTasks"; q: string; limit?: number }
  /** F15: Läufe nach Titel über die ganze Geschichte (der Schnappschuss hält nur die neuesten 200). */
  | { op: "searchRuns"; q: string; limit?: number }
  | { op: "createRun"; data: NewRun; /** Für einen zweiten Versuch: Gibt es den Lauf schon, bleibt es bei einem. */ id?: string }
  | { op: "updateRun"; id: string; patch: RunPatch }
  | { op: "claimRun"; id: string; owner: string; step?: string }
  | { op: "setRunQueue"; id: string; patch: Pick<RunData, "paused" | "priority">; attempt: number; revision: number }
  | { op: "answerTeamQuestion"; projectID: string; leadID: string; partID: string; questionID: string; answer: string }
  /** Rückfrage eines Werkzeugs beantworten (Allow/Deny in der Inbox); nur der Mensch in Based löst das aus. */
  | { op: "pendingReviews" }
  /** Stand bestimmter Rückfragen (die Freigaben unter einer Antwort im Chat): offene mit ihrer Fassung, beantwortete mit ihrem Ergebnis. */
  | { op: "requests"; ids: readonly string[] }
  | { op: "reviewRequest"; id: string; revision: string; ok: boolean }
  | { op: "resolveRequest"; id: string; ok: boolean; expected?: RunApproval }
  /**
   * BSD-609: dasselbe ohne Agenten-Werkzeuge (Based Notes Beta lädt sie nicht, BSD-595): Ablehnen schließt die
   * Anfrage, Erlauben vermerkt die Zustimmung und der Server, der sie angelegt hat, führt sie aus.
   */
  | { op: "answerRequest"; id: string; ok: boolean }
  | { op: "main" }
  | { op: "agents" }
  /** Regeln des Besitzers für alle Agenten (brain agents/companyPolicy.ts); `null`: keine. */
  | { op: "company" }
  | { op: "saveMain"; expectedScope?: AgentWriteScope | null; patch: Partial<AgentData> & { rules?: string; mode?: AgentData["permissions"]["mode"] }; clear?: (keyof AgentData)[];
    /** „Always allow“: eine Regel an den Stand anhängen, der beim Schreiben gilt. */ allowTool?: string }
  /** Squads (11.12.2026): eigene Agenten, Squads und Aufgaben an sie. */
  | { op: "createAgent"; input: AgentInput }
  | { op: "updateAgent"; expectedScope?: AgentWriteScope | null; id: string; patch: Partial<AgentInput> }
  | { op: "deleteAgent"; id: string }
  | { op: "createSquad"; input: SquadInput }
  | { op: "updateSquad"; id: string; patch: Partial<SquadInput> }
  | { op: "deleteSquad"; id: string }
  /** Squads mit neuen Agenten in einem Schritt (Antwort: TeamResult); als `undoable`-Befehl nimmt ⌘Z alles zusammen zurück. */
  | { op: "saveTeam"; input: TeamInput }
  | { op: "assign"; to: Assignee; task: string; projectID?: string }
  /** Eine Nachricht im Gespräch mit dem Hauptagenten (brain agents/conversation.ts). */
  | { op: "say"; text: string; foreign?: boolean; id?: string; context?: string; keepDecisions?: boolean; via?: string }
  | { op: "conversation" }
  /** Agenten-Graph (11.12.2026): Pläne anlegen, starten, abbrechen; einen fehlgeschlagenen Lauf noch einmal einreihen. */
  | { op: "projectWorkflow"; action: ProjectWorkflowAction }
  | { op: "createPlan"; input: PlanInput; id?: string }
  | { op: "startPlan" | "cancelPlan"; id: string }
  | { op: "runActivity"; id: string }
  | { op: "scheduleActivity"; id: string }
  | { op: "retryRun"; id: string; attempt?: number }
  /** Nacharbeit oder neue unabhängige Prüfung (ADR 0020). `stamp`: der Stand, den der Mensch gesehen hat. */
  | { op: "reopenReview"; id: string; stamp: string }
  | { op: "followUp"; id: string; text: string }
  /** Datenbank „Runs“ (24.12.2026): anlegen, falls sie fehlt, und Läufen von vorher eine Zeile geben. */
  | { op: "ensureRuns" }
  /** Lauf hinter einer Zeile der Datenbank „Runs“ und umgekehrt. */
  | { op: "runOfRow"; rowID: string }
  | { op: "rowOfRun"; id: string }
  | { op: "runWritten"; id: string }
  /** Plans im Bereich Agents (11.12.2026): aus einer Vorlage anlegen, Name/Ziel/Budget ändern, löschen. */
  | { op: "createPlanFromTemplate"; templateID: string; input: { name: string; goal: string; projectID?: string; budgetEUR?: number } }
  | { op: "updatePlan"; id: string; patch: Partial<PlanInput> }
  | { op: "deletePlan"; id: string }
  | { op: "projects" }
  | { op: "createProject"; name: string; goal?: string; createLead?: boolean }
  | { op: "messageProject"; id: string; runID?: string; text: string; useOpenCode?: boolean; expected: { agentID: string; squadID?: string; replyTo?: string } }
  | { op: "updateProject"; id: string; patch: { lead?: { agentID: string; squadID?: string } | null; name?: string; status?: ProjectStatus; goal?: string; permissions?: string; autoReview?: boolean; backgroundTasks?: boolean; budgetEUR?: number | null; contextPages?: string[] | null; deviceGroup?: ProjectData["deviceGroup"] | null; codeFolder?: string };
    /** Stand der geänderten Felder, den der Mensch vor sich hatte; weicht er ab, wird nichts geschrieben. */ expected?: Extract<AgentAction, { op: "updateProject" }>["patch"] }
  /** Projekt in den Papierkorb und zurück (26.12.2026). `projectTrashPreview`: was dabei geschieht, für die Rückfrage. */
  | { op: "trashProject"; id: string }
  | { op: "projectTrashPreview" | "restoreProject" | "deleteProjectForever"; id: string }
  | { op: "projectUpdate"; id: string; markdown: string; runID?: string }
  /** Projektseite: Aufgaben des Projekts aus dem Tracker (seine Option „Project“) und, nur bei Mehrdeutigkeit, die Kandidaten zur Wahl. */
  | { op: "projectTasks"; id: string }
  | { op: "linkProjectOption"; id: string; databaseID: string; optionID: string }
  /** Ein Projekt (22.12.2026): Aufgaben je Projekt für den Baum auf Home, Zähler für die Projektliste, Option → Projekt für Tasks. */
  | { op: "projectsWork" }
  | { op: "homePriorities"; nowMs: number; personal: readonly string[] }
  | { op: "projectViews" }
  | { op: "projectLinks" }
  /** Roadmap: Meilensteine am Projekt (domain/roadmap.ts). `nowMs` vom Aufrufer, damit „heute“ sein Tag ist. */
  | { op: "projectRoadmap"; id: string; nowMs: number }
  | { op: "ensureProjectPage"; id: string }
  | { op: "addMilestone"; id: string; name: string; day: string }
  | { op: "updateMilestone"; id: string; milestoneID: string; patch: domain.MilestonePatch; nowMs: number }
  | { op: "removeMilestone"; id: string; milestoneID: string }
  | { op: "briefingScope"; id: string; nowMs: number }
  | { op: "readBriefing"; id: string; nowMs: number; connected: BriefingSource[] }
  | { op: "contextPack"; id: string }
  | { op: "plans" }
  | { op: "schedules" }
  | { op: "createSchedule"; projectID?: string; deviceID?: string; name: string; when: string; prompt: string; trigger?: RoutineTrigger; agentID?: string; condition?: string; timeZone?: string; budgetEUR?: number; target?: RoutineTargetInput; conversation?: string }
  | { op: "setCheckIn"; patch: Partial<CheckInSettings>; timeZone?: string }
  | { op: "updateSchedule"; id: string; patch: { deviceID?: string | null; enabled?: boolean; when?: string; prompt?: string; name?: string; trigger?: RoutineTrigger | null; agentID?: string; condition?: string; timeZone?: string; budgetEUR?: number; target?: RoutineTargetInput | null } }
  /** Routinen mit Auslösern (11.12.2026): „Run now“, ein Ereignis von außerhalb des Stores (Termin) und die Runde, die Wartendes feuert. */
  | { op: "runSchedule"; id: string }
  /** Kommentare und Verlauf einer Aufgabe (11.12.2026, brain agents/taskComments.ts): @Agent im Kommentar startet einen Lauf. */
  | { op: "pageDiscussion"; pageID: string; message?: { body: string; threadID?: string; anchor?: CommentAnchor } }
  /** Kommentare aus Notion (#900): Seiten und Blöcke nennen, gelesene Kommentare schreiben. */
  | { op: "notionComments"; call: { k: "pages"; ids?: readonly string[] } | { k: "page"; id: string; withBlocks: boolean } | { k: "write"; pageID: string; comments: readonly NotionComment[] } }
  | { op: "changePageComment"; pageID: string; id: string; change: CommentChange }
  | { op: "changeTaskComment"; id: string; body?: string }
  | { op: "taskComment"; rowID: string; body: string }
  | { op: "taskActivity"; rowID: string }
  /** Coding an einer Aufgabe (brain agents/codingRuns.ts). */
  | { op: "codingTask"; rowID: string }
  | { op: "codingBrief"; runID: string; rowID: string; elsewhere?: boolean; instructions?: string }
  | { op: "startCodingRun"; runID: string; rowID: string; agentName: string; coding: RunCoding; instructions?: string }
  | { op: "followCodingRun"; runID: string; session?: CodingRunSession }
  | { op: "handInCodingRun"; runID: string; result: string }
  /** Workflow eines Aufgaben-Trackers (brain agents/taskWorkflow.ts): Status mit zuständigem Agenten. */
  | { op: "workflow"; databaseID: string }
  | { op: "saveWorkflow"; databaseID: string; steps: WorkflowStep[] }
  | { op: "taskSubtasks"; rowID: string }
  | { op: "addSubtask"; rowID: string; title: string }
  | { op: "fireRoutine"; id: string; cause: RunCause }
  | { op: "callTranscribed"; id: string }
  | { op: "callTasks"; email: string }
  | { op: "finishCallTask"; email: string; task: domain.OpenCallTask }
  | { op: "routinesFlush"; nowMs?: number }
  /** Properties einer Datenbank (Kennung, Name, Art, Optionsnamen) für das Routine-Formular; `undefined`: gibt es nicht. */
  | { op: "databaseProperties"; id: string }
  | { op: "deleteSchedule"; id: string }
  | { op: "claimSchedule"; id: string; nowMs: number }
  | { op: "fireDueSchedule"; connected?: boolean; id: string; nowMs: number }
  /** BSD-222: MCP-Connections (Konfiguration ohne Geheimnis; das Token liegt im Hauptthread verschlüsselt). */
  | { op: "connections" }
  | { op: "addConnection"; input: NewConnection; id?: string }
  | { op: "updateConnection"; id: string; patch: ConnectionPatch }
  | { op: "removeConnection"; id: string }
  /**
   * Eingang (11.12.2026): Benachrichtigungen und Vorschläge („For you“). `inboxSync` gleicht mit dem Workspace ab –
   * die App ruft es beim Start, alle paar Minuten und mit ihren Terminen; der Worker selbst nach jeder Änderung an
   * Läufen und Aufträgen.
   */
  | { op: "inboxSync"; extra?: InboxSyncExtra }
  | { op: "inboxSeen" | "inboxDone" | "inboxUndo"; ids: string[] }
  | { op: "inboxClear"; scope?: { sinceMs?: number; beforeMs?: number; unreadOnly?: boolean; categories?: InboxCategory[]; keep?: string[] } }
  | { op: "inboxMute"; categories: InboxCategory[] }
  | { op: "inboxMuteAgent"; agentID: string; muted: boolean }
  | { op: "suggestionRun" | "suggestionStop" | "suggestionOpened" | "suggestionUndo"; id: string }
  | { op: "suggestionTurnOn"; id: string; /** Zone, die in der Freigabe stand. */ timeZone?: string }
  | { op: "suggestionSettle"; id: string; as: "done" | "dismissed" }
  | { op: "suggestionsRefresh" };

/** Alles, woraus der Stand (`snapshot`) und der Eingang entstehen; diese Records liegen an der Wurzel. */
const SNAPSHOT_TYPES: readonly string[] = [...AGENT_RECORD_TYPES, ...INBOX_RECORD_TYPES, WORKSPACE_EVENT, PAGE_COMMENT_TYPE, CONNECTION_TYPE];

/** So lange nach einer Änderung an Läufen oder Aufträgen wartet der Worker, bevor er den Eingang abgleicht. */
const INBOX_SYNC_DELAY_MS = 400;
// A run may consult approved skills and save memories under its own name. It cannot rewrite skills.
const RUN_BRAIN_TOOLS = new Set(["recall", "about_me", "remember", "list_skills", "load_skill"]);

export class AgentHost {
  readonly agents: AgentStore;
  private memoryHost: Promise<WorkspaceTools> | undefined;

  private memoryTools() {
    return this.memoryHost ??= import("@based/brain/tools").then(({ WorkspaceTools }) =>
      new WorkspaceTools(this.store, { groups: ["brain"] })).catch((e: unknown) => {
      this.memoryHost = undefined; // beim nächsten Aufruf neu versuchen
      throw e;
    });
  }
  /** Aufgaben-Tracker: Agent oder Squad als Zuständiger wird ein Lauf, das Ergebnis kommt in die Aufgabe (11.12.2026). */
  private readonly taskRows: TaskRowAgents;
  /** Läufe als Zeilen der Datenbank „Runs“ (24.12.2026, brain agents/runRows.ts). */
  private readonly runRows: RunRows;
  readonly inbox: InboxStore;
  private dirty = false;
  /** Records hinter dem letzten Stand (`takeSnapshot`); vorher unbekannt: dann zählt jede Löschung. */
  private known: ReadonlySet<string> | undefined;
  /** Routinen mit Auslösern: hört auf Änderungen, die in diesem Worker entstehen. */
  readonly routines: RoutineWatcher;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  /** Regeln für alle gelten auch für das, was dieser Worker selbst ausführt (Aufträge, Freigaben). */
  private readonly rulesOff: () => void;

  /** `autoSync`: der Eingang gleicht sich nach Änderungen an Läufen und Aufträgen von selbst ab (im Store-Worker an). */
  constructor(private readonly store: WorkspaceStore, private readonly tools: () => Promise<WorkspaceTools> = () => import("@based/brain/tools").then((m) => new m.WorkspaceTools(store, { groups: ["pages"] })), private readonly opts: { autoSync?: boolean; /** dürfen Zeilen der Datenbank „Runs“ entstehen? (host.ts `serverKnowsRuns`) */ runRows?: () => boolean } = {}) {
    // Die Uhr des Stores ist die korrigierte (BSD-286): Leases gelten auf allen Geräten gleich lang.
    this.agents = new AgentStore(store, () => store.clock.wallClock());
    this.rulesOff = addCompanyPolicySource(() => companyPolicyRecord(store));
    const file: unknown = store.persistence;
    this.routines = new RoutineWatcher(store, () => this.agents.schedules(), hasMeta(file) ? { journal: routineJournal(file) } : {});
    this.inbox = new InboxStore(store, this.agents);
    this.taskRows = new TaskRowAgents(store, this.agents, { onError: (e) => console.warn("task assignee:", e) });
    this.runRows = new RunRows(store, this.agents, { onError: (e) => console.warn("run row:", e), ...(opts.runRows ? { allowed: opts.runRows } : {}) });
  }

  private snapshot(): AgentSnapshot {
    return { ...this.agents.snapshot(), ...this.inbox.snapshot(), workspaceEvents: workspaceEvents(this.store), workspaceCalendarRevision: workspaceCalendarRevision(this.store) };
  }

  private scheduleInboxSync() {
    if (!this.opts.autoSync || this.syncTimer !== undefined) return;
    this.syncTimer = setTimeout(() => {
      this.syncTimer = undefined;
      try {
        if (!this.store.isReadOnly) {
          this.agents.reconcileDelegations();
          this.inbox.sync();
        }
      } catch {
        // der nächste Abgleich holt es nach
      }
    }, INBOX_SYNC_DELAY_MS);
  }

  /** Wartenden Abgleich verwerfen (Host wird geschlossen). */
  dispose() {
    if (this.syncTimer !== undefined) clearTimeout(this.syncTimer);
    this.syncTimer = undefined;
    this.rulesOff();
  }

  private primed<T>(out: T): T {
    this.routines.prime();
    return out;
  }

  /** Ereignisse, deren Gegenstand lange genug ruhig war, als Läufe anlegen. Gibt die Zahl der angelegten Läufe zurück. */
  flushRoutines(nowMs?: number): number {
    this.routines.prime();
    if (this.store.isReadOnly) return 0;
    let fired = 0;
    const failed = new Set<string>();
    for (const f of this.routines.due(nowMs)) {
      try {
        if (this.agents.fireRoutine(f.routineID, f.cause, nowMs)) fired += 1;
      } catch (e) {
        // ein Fehler hält die anderen Routinen nicht auf; nach drei Versuchen steht er als gescheiterter Lauf da
        console.warn("routine:", e);
        if (!f.journalKey) continue;
        failed.add(f.journalKey);
        if ((f.failures ?? 0) >= 2) try { this.agents.failRoutineDelivery(f.routineID, f.cause); failed.delete(f.journalKey); } catch { /* nächster Takt */ }
      }
    }
    this.routines.acknowledge(!this.store.isReadOnly, failed);
    return fired;
  }

  handle(a: AgentAction): unknown {
    const s = this.agents;
    switch (a.op) {
      case "runBrainSpecs": return this.memoryTools().then((host) => {
        const specs = host.specs.filter((spec) => RUN_BRAIN_TOOLS.has(spec.name));
        return { specs, write: specs.filter((spec) => host.isWrite(spec.name)).map((spec) => spec.name) };
      });
      case "runWorkspaceTool": return this.tools().then((host) => {
        const lease = s.run(a.runID)?.data.lease;
        if (!lease || isServerOwner(lease.owner)) return { text: "This tool needs an active local run.", isError: true };
        return host.callForRun(a.runID, a.name, a.input, undefined, a.connected);
      });
      case "runBrainTool": return this.memoryTools().then((host) => {
        const run = s.run(a.runID);
        if (!RUN_BRAIN_TOOLS.has(a.name) || !run || run.data.status !== "running" || !run.data.lease
          || isServerOwner(run.data.lease.owner) || run.data.lease.until <= this.store.now()) {
          return { text: "This tool needs an active local run.", isError: true };
        }
        if (host.isWrite(a.name) && this.store.isReadOnly) return { text: "Workspace is read-only.", isError: true };
        const id = run.data.agentID;
        return host.call(a.name, withSavedBy(a.name, a.input, { id, name: s.agentName(id), runID: run.id }));
      });
      case "saveCapture": return saveQuickCapture(this.store, a.item);
      case "calendarRange": {
        if (!Number.isSafeInteger(a.fromMs) || !Number.isSafeInteger(a.toMs) || a.toMs <= a.fromMs || a.toMs - a.fromMs > 380 * 86400000)
          throw new Error("Choose a calendar interval of up to one year.");
        return workspaceEvents(this.store, { fromMs: a.fromMs, toMs: a.toMs, zone: a.zone });
      }
      case "calendarIndex": return workspaceEventIndex(this.store);
      case "taskEvents": return workspaceEventsOfTask(this.store, a.rowID);
      case "calendarEvent": return workspaceEventByID(this.store, a.id) ?? null;
      case "calendarTasks": {
        const db = this.store.databases.get(WORKSPACE_TASKS_DATABASE_ID);
        if (!db || !this.store.blocks.has(db.blockID) || isTrashed(this.store, db.blockID)) return [];
        const rule = dueRule(db);
        return rowsOf(this.store, db.id).filter((r) => !r.props?.isTemplate && !rule?.isDone(r))
          .map((r) => ({ id: r.id, label: titleOf(this.store, r.id) || "Untitled" })).reverse();
      }
      case "calendarImport": return importAppointments(this.store, a.fields);
      case "calendarChange": return changeWorkspaceEvent(this.store, a.change);
      case "snapshot": return this.primed(this.snapshot());
      case "finishedSince": return finishedSince(s, a, Date.now());
      case "reconcileDelegations": return s.reconcileDelegations();
      case "createTask": return this.checked(() => s.createTask(a.input, { ...(a.id ? { id: a.id } : {}), ...(a.source ? { source: a.source } : {}), ...(a.projectID ? { projectID: a.projectID } : {}) }));
      case "tasks": return s.tasks();
      case "task": return s.task(a.id);
      case "apply": return this.checked(() => s.apply(a.id, a.event));
      case "claim": return s.claim(a.id, a.owner, a.ttl);
      case "release": return s.release(a.id, a.owner);
      case "addTaskUsage": return s.addTaskUsage(a.id, a.usage, a.model);
      case "execute": return this.checked(() => s.execute(a.id, a.confirmed));
      case "undo": return this.checked(() => s.undo(a.id));
      case "stopRun": return this.checked(() => s.stopRun(a.id));
      case "fileNote": return this.checked(() => s.fileNote(a.id, a.reason, a.dismiss));
      case "deleteTask": return s.deleteTask(a.id);
      case "planningContext": return s.planningContext();
      case "addExample": return s.addExample(a.example);
      case "clearExamples": return s.clearExamples();
      case "runs": return s.runs();
      case "run": return s.run(a.id);
      case "delegate": return this.checked(() => delegateTask(this.store, s, a));
      case "taskAssignees": return taskAssignees(this.store, a.rowID);
      case "taskState": return dueState(this.store, a.rowID);
      case "unassignTask": return this.checked(() => unassignTask(this.store, a.rowID));
      case "undoAssign": return this.checked(() => undoAssign(this.store, a.rowID, a.back));
      // Tasks → GitHub issues: derselbe Weg wie der Befehl task.assign, ohne etwas nach GitHub zu schreiben
      case "setPersonalIssue": return this.checked(() => s.setPersonalIssue(a.id, a.personal));
      case "assignIssue": return this.checked(() => s.assignIssue(a.id, a.to, fixed`Review and propose a response.`));
      case "callTranscribed": return this.routines.transcribed(a.id);
      case "callTasks": return domain.openCallTasks(this.store, a.email);
      case "finishCallTask": return this.checked(() => domain.finishCallTask({
        store: this.store, agents: s, permissions: new Set(["tasks.write"]), actor: { kind: "user" },
      }, a.email, a.task, Date.now()));
      case "searchTasks": {
        const q = a.q.trim().toLowerCase();
        const open = domain.listTasks(this.store, { kinds: ["row"], phases: ["open", "active", "waiting", "review"], limit: 1000 }).items;
        return open.filter((t) => !q || t.title.toLowerCase().includes(q)).slice(0, a.limit ?? 12).map((t) => ({ id: t.ref.id, title: t.title || "Untitled", status: t.status?.name }));
      }
      case "searchRuns": {
        const q = a.q.trim().toLowerCase();
        if (!q) return [];
        const hits: Array<{ id: string; title: string; updatedAt: number; result?: string }> = [];
        for (const r of s.runs()) {
          const title = r.data.title || r.name;
          if (title.toLowerCase().includes(q)) hits.push({ id: r.id, title, updatedAt: r.updatedAt, ...(r.data.result ? { result: r.data.result.slice(0, 400) } : {}) });
          if (hits.length >= (a.limit ?? 20)) break;
        }
        return hits;
      }
      case "createRun": return (a.id ? s.run(a.id) : undefined) ?? s.createRun(a.data, a.id);
      case "updateRun": return s.updateRun(a.id, a.patch);
      case "claimRun": return s.claimRun(a.id, a.owner, undefined, a.step);
      case "setRunQueue": return this.checked(() => s.setRunQueue(a.id, a.patch, a.attempt, a.revision));
      case "answerTeamQuestion": return this.checked(() => s.answerTeamQuestion(a.projectID, a.leadID, a.partID, a.questionID, a.answer));
      case "pendingReviews": return pendingReviews(s.runs());
      case "requests": return requestStates(a.ids.slice(0, 1000).flatMap((id) => s.run(id) ?? []), this.store);
      case "reviewRequest": return this.tools().then((tools) => {
        // Check after lazy loading. No await between the comparison and resolution.
        if (this.store.isReadOnly) throw new Error("This workspace is read-only.");
        const run = s.run(a.id);
        const current = run && pendingReviews([run])[0];
        if (!current || current.revision !== a.revision) throw new Error("Request changed or already answered.");
        const result = this.checked(() => tools.resolveRequest(a.id, a.ok));
        if (result.isError) throw new Error("Could not resolve request.");
        return s.run(a.id)?.data.status;
      });
      case "resolveRequest": return this.tools().then((t) => this.checked(() => {
        const run = s.run(a.id);
        if (!run || run.data.status !== "needsYou" || !run.data.approval || !a.expected || !canonicalEqual(run.data.approval, a.expected))
          throw new Error("This request changed. Read it again before you answer.");
        return t.resolveRequest(a.id, a.ok);
      }));
      case "answerRequest": return this.checked(() => answerToolRequest(this.store, a.id, a.ok));
      case "main": return s.main();
      case "agents": return s.agents();
      case "company": return companyPolicyRecord(this.store) ?? null;
      case "saveMain": return this.checked(() => s.saveMain((d) => {
        if (a.expectedScope !== undefined && JSON.stringify(d.writeScope ?? null) !== JSON.stringify(a.expectedScope))
          throw new Error("Write targets changed. Review the current targets first.");
        const { rules, mode, ...rest } = a.patch;
        if (rest.writeScope !== undefined) rest.writeScope = cleanScope(rest.writeScope);
        Object.assign(d, rest);
        if (rules !== undefined) d.permissions = { ...d.permissions, rules };
        if (mode !== undefined) d.permissions = { ...d.permissions, mode };
        if (a.allowTool !== undefined) d.permissions = { ...d.permissions, rules: withAllowed(d.permissions.rules, a.allowTool) };
        for (const k of a.clear ?? []) delete d[k];
      }));
      case "createAgent": return this.checked(() => s.createAgent(a.input));
      case "updateAgent": return this.checked(() => {
        if (a.expectedScope !== undefined && JSON.stringify(s.agents().find(x => x.id === a.id)?.data.writeScope ?? null) !== JSON.stringify(a.expectedScope))
          throw new Error("Write targets changed. Reopen the agent and review them.");
        return s.updateAgent(a.id, a.patch);
      });
      case "deleteAgent": case "deleteSquad": case "saveTeam": case "deletePlan": case "trashProject": case "deleteSchedule": case "removeMilestone": return this.remove(a);
      case "createSquad": return this.checked(() => s.createSquad(a.input));
      case "updateSquad": return this.checked(() => s.updateSquad(a.id, a.patch));
      case "say": return this.checked(() => s.say(said(a.text), { ...(a.foreign ? { foreign: true } : {}), ...(a.id ? { id: a.id } : {}), ...(a.context ? { context: fromOpen(this.store, a.context) } : {}), ...(a.keepDecisions ? { keepDecisions: true } : {}), ...(a.via ? { via: a.via } : {}) }));
      case "conversation": return s.conversation();
      case "assign": return this.checked(() => s.assign(a.to, said(a.task), a.projectID ? { projectID: a.projectID } : {}));
      case "projectWorkflow": return this.checked(() => changeProjectWorkflow(s, a.action));
      case "createPlan": return this.checked(() => s.createPlan(a.input, a.id));
      case "startPlan": return this.checked(() => s.startPlan(a.id));
      case "cancelPlan": return this.checked(() => s.cancelPlan(a.id));
      case "runActivity": {
        const run = s.run(a.id);
        return run && s.activity(run);
      }
      case "scheduleActivity": {
        const schedule = s.schedules().find(item => item.id === a.id);
        return schedule && scheduleActivity(schedule, s.runs(), triggerOf(schedule.data)?.serverCalendar ? workspaceEvents(this.store) : [], Date.now(), run => s.activity(run));
      }
      case "retryRun": return this.checked(() => s.restartRun(a.id, a.attempt ?? 0));
      case "reopenReview": return this.checked(() => s.reopenReview(a.id, a.stamp));
      case "followUp": return this.checked(() => s.followUp(a.id, said(a.text)));
      case "ensureRuns": {
        const home = ensureWorkspaceRuns(this.store);
        if (!home) return undefined;
        const trashed = this.store.blocks.get(home.blockID)?.trashedAt !== undefined;
        if (!trashed) this.runRows.backfill();
        return { blockID: home.blockID, trashed, ...(this.runRows.allowed ? {} : { waiting: true }) };
      }
      case "runOfRow": return runOfRow(this.store.blocks.get(a.rowID));
      case "rowOfRun": {
        // Läufe von vorher: die Zeile entsteht, sobald jemand sie braucht.
        if (!this.store.blocks.has(runRowID(a.id))) this.runRows.sync(a.id);
        const row = this.store.blocks.get(runRowID(a.id));
        return row && row.trashedAt === undefined && runOfRow(row) === a.id ? row.id : undefined;
      }
      case "runWritten": { const run = s.run(a.id); return run ? runWritten(this.store, run) : undefined; }
      case "createPlanFromTemplate": return this.checked(() => s.createPlanFromTemplate(a.templateID, a.input));
      case "updatePlan": return this.checked(() => s.updatePlan(a.id, a.patch));
      case "projects": return s.projects();
      case "createProject": return this.checked(() => s.createProject(a.name, { ...(a.goal ? { goal: a.goal } : {}), createLead: a.createLead === true }));
      case "messageProject": return this.checked(() => s.messageProject(a.id, said(a.text), a.expected, a.useOpenCode === true, a.runID));
      case "updateProject": return this.checked(() => {
        const now = a.expected && s.projects().find((p) => p.id === a.id);
        const conflict = now && projectConflict(now, a.expected!, a.patch);
        if (conflict) throw new Error(conflict);
        return s.updateProject(a.id, a.patch);
      });
      case "projectTrashPreview": return s.projectTrashPreview(a.id);
      case "restoreProject": return this.checked(() => s.restoreProject(a.id));
      case "deleteProjectForever": return this.checked(() => s.deleteProjectForever(a.id));
      case "ensureProjectPage": return this.checked(() => s.ensureProjectPage(a.id));
      case "projectTasks": return domain.projectTasks(this.store, a.id);
      case "linkProjectOption": return this.checked(() => domain.linkProjectOption(this.store, a.id, { databaseID: a.databaseID, optionID: a.optionID }));
      case "projectsWork": return domain.projectsWork(this.store);
      case "homePriorities": {
        const snapshot = s.snapshot();
        return personalPriorities(this.store, snapshot, a.nowMs, projectOnlyRows(snapshot, a.personal), false, { page: true });
      }
      case "projectViews": return domain.listProjects(this.store);
      case "projectLinks": return domain.resolveProjectLinks(this.store).all();
      case "projectRoadmap": return domain.projectRoadmap(this.store, a.id, a.nowMs);
      case "addMilestone": return this.checked(() => domain.addMilestone(this.store, a.id, { name: a.name, day: a.day }));
      case "updateMilestone": return this.checked(() => domain.updateMilestone(this.store, a.id, a.milestoneID, a.patch, a.nowMs));
      case "projectUpdate": return s.projectUpdate(a.id, a.markdown, a.runID);
      case "briefingScope": return briefingScope(this.store, a.id, a.nowMs);
      case "readBriefing": return readBriefing(this.store, a.id, a.nowMs, a.connected);
      case "contextPack": return s.contextPack(a.id);
      case "plans": return s.plans();
      case "schedules": return s.schedules();
      case "createSchedule": {
        if (a.projectID && !s.projects().some(p => p.id === a.projectID && p.data.status === "active")) throw new Error("Choose an active project.");
        return this.primed(this.checked(() => s.createSchedule(a.name, a.when, a.prompt, { ...(a.projectID ? { projectID: a.projectID } : {}), ...(a.deviceID !== undefined ? { deviceID: a.deviceID } : {}), ...(a.trigger ? { trigger: a.trigger } : {}), ...(a.agentID ? { agentID: a.agentID } : {}), ...(a.condition ? { condition: a.condition } : {}), ...(a.timeZone ? { timeZone: a.timeZone } : {}), ...(a.budgetEUR !== undefined ? { budgetEUR: a.budgetEUR } : {}), ...(a.target ? { target: a.target } : {}), ...(a.conversation ? { conversation: a.conversation } : {}) })));
      }
      case "setCheckIn": return this.primed(this.checked(() => s.setCheckIn(a.patch, a.timeZone)));
      case "updateSchedule": return this.primed(this.checked(() => s.updateSchedule(a.id, a.patch)));
      case "pageDiscussion": {
        const page = this.store.blocks.get(a.pageID);
        if (this.store.userID !== "me" || page?.type !== "page" || page.parent.startsWith("d:") || isTrashed(this.store, a.pageID))
          throw new Error("Page unavailable.");
        const message = a.message;
        if (message) return this.checked(() => {
          const result = postPageComment(this.store, a.pageID, commentOwner(), message.body, message.threadID, message.anchor);
          if (!result) throw new Error("Invalid comment or thread.");
          return result;
        });
        return { canComment: !this.store.isReadOnly, comments: pageDiscussion(this.store, a.pageID, commentOwner(!this.store.isReadOnly)) };
      }
      case "notionComments": {
        if (this.store.userID !== "me") throw new Error("Only the workspace owner can import comments.");
        const c = a.call;
        if (c.k === "pages") return commentPages(this.store, c.ids);
        if (c.k === "page") return commentPage(this.store, c.id, c.withBlocks);
        return this.checked(() => writeNotionComments(this.store, c.pageID, c.comments));
      }
      case "changePageComment": case "changeTaskComment": return this.remove(a);
      case "taskComment": return this.checked(() => addTaskComment(s, a.rowID, a.body));
      case "taskActivity": return taskActivity(s, a.rowID);
      case "codingTask": return codingTask(s, a.rowID);
      case "codingBrief": return briefText(codingBrief(s, a));
      case "startCodingRun": return this.checked(() => startCodingRun(s, a));
      case "followCodingRun": return followCodingRun(s, a.runID, a.session);
      case "handInCodingRun": return this.checked(() => { handInCodingRun(s, a.runID, a.result); });
      case "workflow": {
        const db = this.store.databases.get(a.databaseID);
        const status = db?.properties.find((p) => p.type === "status");
        return { statuses: (status?.options ?? []).map((o) => ({ id: o.id, name: o.name })), steps: db ? readWorkflow(this.store, db)?.steps ?? [] : [] };
      }
      case "saveWorkflow": return this.checked(() => saveWorkflow(this.store, a.databaseID, a.steps));
      case "taskSubtasks": return taskSubtasks(this.store, a.rowID);
      case "addSubtask": return addSubtask(this.store, a.rowID, a.title);
      case "runSchedule": return this.checked(() => s.fireRoutine(a.id, { kind: "manual" }));
      case "fireRoutine": return this.checked(() => s.fireRoutine(a.id, a.cause));
      case "routinesFlush": return this.flushRoutines(a.nowMs);
      case "databaseProperties": return this.store.databases.get(a.id)?.properties.map((p) => ({ id: p.id, name: p.name, type: p.type as string, options: (p.options ?? []).map((o) => o.name) }));
      case "claimSchedule": return s.claimSchedule(a.id, a.nowMs);
      case "fireDueSchedule": return s.fireDueSchedule(a.id, a.nowMs, a.connected);
      case "connections": return listConnections(this.store);
      case "addConnection": return this.checked(() => addConnection(this.store, a.input, a.id));
      case "updateConnection": return this.checked(() => updateConnection(this.store, a.id, a.patch));
      case "removeConnection": return this.checked(() => removeConnection(this.store, a.id));
      case "inboxSync": return this.store.isReadOnly ? { created: [] } : this.inbox.sync(a.extra ?? {});
      case "inboxSeen": return this.checked(() => this.inbox.seen(a.ids));
      case "inboxDone": return this.checked(() => this.inbox.done(a.ids));
      case "inboxUndo": return this.checked(() => this.inbox.undo(a.ids));
      case "inboxClear": return this.checked(() => this.inbox.clear(a.scope ?? {}));
      case "inboxMute": return this.checked(() => this.inbox.setMuted(a.categories));
      case "inboxMuteAgent": return this.checked(() => this.inbox.setAgentMuted(a.agentID, a.muted));
      case "suggestionRun": return this.checked(() => this.inbox.runSuggestion(a.id));
      case "suggestionStop": return this.checked(() => this.inbox.stopSuggestion(a.id));
      case "suggestionTurnOn": return this.checked(() => this.inbox.turnOn(a.id, a.timeZone));
      case "suggestionOpened": return this.checked(() => this.inbox.openedSuggestion(a.id));
      case "suggestionUndo": return this.checked(() => this.inbox.undoSuggestion(a.id));
      case "suggestionSettle": return this.checked(() => this.inbox.settleSuggestion(a.id, a.as));
      case "suggestionsRefresh": return this.checked(() => this.inbox.requestRefresh());
    }
  }

  /** Was mit ⌘Z zurückkommt: auch als Befehl `undoable` (host.ts), der die Schrittkennung mitgibt. */
  remove(a: AgentRemoval): unknown {
    const s = this.agents;
    return this.checked(() => {
      switch (a.op) {
        case "deleteAgent": return s.deleteAgent(a.id);
        case "deleteSquad": return s.deleteSquad(a.id);
        case "saveTeam": return s.saveTeam(a.input);
        case "deletePlan": return s.deletePlan(a.id);
        case "trashProject": return s.trashProject(a.id);
        case "deleteSchedule": return s.deleteSchedule(a.id);
        case "removeMilestone": return domain.removeMilestone(this.store, a.id, a.milestoneID);
        case "changeTaskComment": return changeTaskComment(this.store, a.id, a.body);
        case "changePageComment": {
          if (this.store.userID !== "me") throw new Error("Page unavailable.");
          const r = changePageComment(this.store, a.pageID, a.id, commentOwner(), a.change);
          if (r !== "ok") throw new Error(r === "missing" ? "This comment no longer exists." : r === "forbidden" ? "You can't change this comment." : "Write a comment first.");
        }
      }
    });
  }

  /** Der Store weist Schreiben still ab, wenn er schreibgeschützt ist: als Fehler melden, nicht als Erfolg. */
  private checked<T>(body: () => T): T {
    const out = body();
    if (this.store.isReadOnly) throw new Error("read-only: " + (this.store.writeFailure?.message ?? ""));
    return out;
  }

  /**
   * Hat sich ein Agenten-Record geändert (lokal, anderer Tab oder Sync)? Gelöschte erkennt man am fehlenden Block, und
   * nur wenn der letzte Stand sie enthielt (25.12.2026: sonst kostete jeder gelöschte Textblock den ganzen Stand,
   * ~400 KB bei 300 Läufen). Antwort: Braucht diese Änderung einen neuen Stand?
   */
  noteChange(change: StoreChange): boolean {
    let fresh = false;
    this.taskRows.noteChange(change);
    this.runRows.noteChange(change);
    this.routines.note(change);
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const b = this.store.blocks.get(id);
      if (!b && this.known && !this.known.has(id) && !this.inbox.showsTitleOf(id)) continue;
      if (b && (b.type === WORKSPACE_EVENT || INBOX_RECORD_TYPES.has(b.type))) {
        this.dirty = fresh = true;
        continue;
      }
      if (b?.type === PAGE_COMMENT_TYPE) {
        this.dirty = fresh = true;
        this.scheduleInboxSync();
        continue;
      }
      // Eine Sprachnotiz wurde nach dem Gesagten benannt: ihre Quittung im Eingang zeigt den neuen Titel.
      if (b && this.inbox.showsTitleOf(id)) {
        this.dirty = fresh = true;
        continue;
      }
      if (!b || AGENT_RECORD_TYPES.has(b.type) || b.type === CONNECTION_TYPE) {
        this.dirty = true;
        // Ein Lauf, Auftrag oder Zeitplan hat sich geändert: der Eingang zieht nach.
        if (b && b.type !== CONNECTION_TYPE) this.scheduleInboxSync();
        return true;
      }
    }
    return fresh;
  }

  /** Der Mensch hat diese Blöcke in einer Ansicht geändert (Replik): Aufgaben mit einem Agenten als Zuständigem werden Läufe. */
  noteEdited(blockIDs: Iterable<string>) {
    this.taskRows.noteEdited(blockIDs);
  }

  get needsSnapshot(): boolean {
    return this.dirty;
  }

  /** Neuer Stand, falls sich seit dem letzten Aufruf etwas geändert hat. */
  takeSnapshot(): AgentSnapshot | undefined {
    if (!this.dirty) return undefined;
    this.dirty = false;
    // Vor dem Lesen: was danach dazukommt, meldet sich über `noteChange` und macht den Stand ohnehin neu.
    const known = new Set<string>();
    for (const type of SNAPSHOT_TYPES) for (const id of this.store.rootIDs(type)) known.add(id);
    this.known = known;
    return this.snapshot();
  }
}
