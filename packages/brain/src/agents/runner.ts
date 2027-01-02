// BSD-195/196: der Runner des Hauptagenten (im Web: Hauptthread, weil Engine und API-Schlüssel dort leben; die
// Records liegen im Store-Worker und werden über `TaskBackend` geschrieben). Ablauf je Auftrag:
//   received → (online + Modell?) understanding → Plan (Schema, 1 Retry) → Sicherheitsstufen → question | proposal |
//   executing → done; zwei ungültige Pläne/Fehler → als Notiz abgelegt („filed“). Jeder Schritt steht im Record, bevor
//   der nächste beginnt: nach einem Neustart setzt `resume()` an der letzten Stelle fort; das Ausführen ist idempotent.
// Mehrere Tabs/Geräte: ein Auftrag wird nur bearbeitet, wer ihn per Lease hält (`claim`).
import { companyAsksBeforeChanges, projectArguments } from "./companyPolicy.js";
import { isAbort } from "../messages.js";
import { ModelEngine, type ChatEngine } from "../engine.js";
import { REVIEW_SYSTEM, reviewText } from "./goalReview.js";
import { remaining } from "./budget.js";
import { meteredEngine } from "./meteredEngine.js";
import { isTrashPlan, NO_PLAN, trashedByPlan, type PlannedAction } from "./plan.js";
import { fromMs, type Rec, type RunData } from "./records.js";
import { directPlan, handOver, planOnce, type PlanAttempt, type PlannerExample } from "./planner.js";
import { failureKind, LIMIT_PAUSES, TEMPORARY_PAUSES } from "./recovery.js";
import { Permissions, mainArgument, ruleArguments } from "./permissions.js";
import { assess, type RuleDecider, type SafetyContext } from "./safety.js";
import type { PlanningContext, TaskView, RunPatch } from "./store.js";
import { ACCEPT_RESULT, MAX_PLAN_ATTEMPTS, needsWork, type ResultAcceptance, type TaskEvent } from "./task.js";

export type TaskAnswerContext = { questionAt: number; projectID?: string } | ResultAcceptance;

/** Was der Runner vom Speicher braucht (Store-Worker über den Client; in Tests `localBackend(AgentStore)`). */
export interface TaskBackend {
  createTask(input: string, opts?: { id?: string; source?: string; projectID?: string }): Promise<TaskView>;
  tasks(): Promise<TaskView[]>;
  task(id: string): Promise<TaskView>;
  apply(id: string, event: TaskEvent): Promise<TaskView>;
  claim(id: string, owner: string, ttlSeconds?: number): Promise<boolean>;
  release(id: string, owner: string): Promise<void>;
  addTaskUsage(id: string, usage: { inputTokens: number; outputTokens: number; costUSD: number }, model?: string): Promise<void>;
  execute(id: string, confirmed?: boolean): Promise<TaskView>;
  undo(id: string): Promise<TaskView>;
  fileNote(id: string, reason: string, dismiss?: boolean): Promise<TaskView>;
  planningContext(): Promise<PlanningContext>;
  updateRun(id: string, patch: RunPatch): Promise<Rec<RunData> | undefined>;
  addExample(example: PlannerExample): Promise<void>;
}

/** Synchrones AgentStore-Objekt als Backend (Tests, Server). */
export function localBackend(s: {
  createTask(input: string, opts?: { id?: string; source?: string; projectID?: string }): TaskView; tasks(): TaskView[]; task(id: string): TaskView; apply(id: string, e: TaskEvent): TaskView;
  claim(id: string, owner: string, ttl?: number): boolean; release(id: string, owner: string): void; addTaskUsage(id: string, u: { inputTokens: number; outputTokens: number; costUSD: number }, model?: string): void;
  updateRun(id: string, patch: RunPatch): Rec<RunData> | undefined;
  execute(id: string, confirmed?: boolean): TaskView; undo(id: string): TaskView; fileNote(id: string, reason: string, dismiss?: boolean): TaskView; planningContext(): PlanningContext; addExample(e: PlannerExample): void;
}): TaskBackend {
  const a = <T>(f: () => T) => Promise.resolve().then(f);
  return {
    createTask: (i, o) => a(() => s.createTask(i, o)), tasks: () => a(() => s.tasks()), task: (id) => a(() => s.task(id)), apply: (id, e) => a(() => s.apply(id, e)),
    claim: (id, o, t) => a(() => s.claim(id, o, t)), release: (id, o) => a(() => s.release(id, o)), addTaskUsage: (id, u, m) => a(() => s.addTaskUsage(id, u, m)),
    execute: (id, c) => a(() => s.execute(id, c)), undo: (id) => a(() => s.undo(id)), fileNote: (id, r, d) => a(() => s.fileNote(id, r, d)),
    updateRun: (id, patch) => a(() => s.updateRun(id, patch)),
    planningContext: () => a(() => s.planningContext()), addExample: (e) => a(() => s.addExample(e)),
  };
}

type PlannerEngine = ChatEngine & Pick<RunPatch, "plannerSelection">;

export interface TaskRunnerOptions {
  backend: TaskBackend;
  /** Engine für den Planer (`undefined`: kein Modell eingerichtet → Auftrag wartet). */
  engine: () => Promise<PlannerEngine | undefined> | PlannerEngine | undefined;
  /** Verbindung da? (Standard: immer). Offline wartet der Auftrag in „received“. */
  online?: () => boolean;
  /** Kennung dieses Tabs/Prozesses für Leases. */
  owner?: string;
  /** Exklusive Zuständigkeit für neue, ausdrücklich an den Server gebundene Aufträge. */
  serverProjects?: boolean;
  today?: () => string;
  minConfidence?: number;
  /** Uhr für die Pausen (ms), in Tests austauschbar. */
  now?: () => number;
  /** Fehler außerhalb eines Auftrags (Speichern gescheitert …). */
  onError?: (e: unknown) => void;
}

/** Lease am Auftrag, solange ein Prozess ihn bearbeitet, und der Abstand ihrer Verlängerung (auch bei gedrosselten Timern im Hintergrund-Tab unter der Dauer). */
export const TASK_LEASE_SECONDS = 120;
export const TASK_LEASE_RENEW_MS = 40_000;

export const YES_OPTION = "Yes, do it";
export const NOTE_OPTION = "File as note";

/** Netzfehler (fetch) – kein Grund, den Auftrag abzulegen: er wartet auf Verbindung. */
const isOffline = (e: unknown) => e instanceof Error && /failed to fetch|networkerror|network error|load failed|cannot connect|ERR_INTERNET/i.test(e.message);

export function taskSafety(ctx: PlanningContext, projectID?: string, minConfidence?: number): SafetyContext {
  const all: readonly PlanningContext["projects"][number][] = [...ctx.projects, ...(ctx.inactive ?? [])];
  const project = all.find((p) => p.id === projectID);
  const base = Permissions.from(ctx.main.permissions.rules, ctx.main.permissions.mode).layered(project?.permissions);
  const left = remaining(ctx.spentEUR, ctx.main.monthlyBudgetEUR);
  const projectLeft = remaining(project?.spentEUR ?? 0, project?.budgetEUR);
  const rules: RuleDecider = (a) => {
    const named = a.type === "file_to_project" && a.projectName ? a.projectName.trim().toLowerCase() : undefined;
    const p = "projectID" in a && a.projectID ? all.find((x) => x.id === a.projectID)
      : (named ? ctx.projects.find((x) => x.name.toLowerCase() === named) : undefined) ?? project;
    const perms = p === project ? base : base.layered(p?.permissions);
    const arg = a.type === "file_to_project" ? a.projectName ?? p?.name : mainArgument(a as unknown as Record<string, unknown>);
    return perms.ruleVerdict({ tool: "based." + a.type, argument: arg, args: [...ruleArguments(a), ...projectArguments({ ...a, ...(p ? { projectID: p.id } : {}) }, all)] }, false);
  };
  return {
    mode: base.mode, rules, fixedMode: companyAsksBeforeChanges(),
    ...(minConfidence !== undefined ? { minConfidence: minConfidence } : {}),
    perTaskEUR: ctx.main.perTaskEUR,
    remainingEUR: projectLeft === undefined ? left : Math.min(projectLeft, left ?? Infinity),
    defaultEstimateEUR: 0.4,
  };
}

export class TaskRunner {
  private owner: string;
  private inFlight = new Map<string, Promise<void>>();
  private abort = new AbortController();
  /** Je Auftrag, damit „Stop“ nur diesen einen beendet. */
  private stops = new Map<string, AbortController>();

  constructor(private readonly o: TaskRunnerOptions) {
    this.owner = o.owner ?? "runner-" + Math.random().toString(36).slice(2, 10);
  }

  /** Neue Kennung, solange noch nichts läuft (ein duplizierter Tab hat die Kennung des ersten geerbt). */
  rename(owner: string) {
    if (!this.inFlight.size) this.owner = owner;
  }

  /** Eingabe → Auftrag (zuerst gespeichert, auch offline) → im Hintergrund planen. */
  async submit(input: string, opts: { source?: string; projectID?: string } = {}): Promise<TaskView> {
    const same = opts.projectID ? await this.openTwin(input, opts.projectID) : undefined;
    if (same) return same;
    const t = await this.o.backend.createTask(input.trim(), { ...(opts.source ? { source: opts.source } : {}), ...(opts.projectID ? { projectID: opts.projectID } : {}) });
    this.kick(t.id);
    return t;
  }

  /**
   * Dieselbe Nachricht noch einmal, solange die erste im selben Projekt offen ist: keine zweite gleiche Karte
   * (Elijá, 26.12.2026). Eine Rückfrage bekommt die Wiederholung als Antwort und wird neu geplant, alles andere bleibt.
   */
  private async openTwin(input: string, projectID: string): Promise<TaskView | undefined> {
    const words = (x: string) => x.trim().toLowerCase().replace(/\s+/g, " ").replace(/[\s.!?]+$/, "");
    const said = words(input);
    if (!said) return undefined;
    const open = (await this.o.backend.tasks()).find(({ data }) => data.projectID === projectID && !data.githubIssue && !data.delegatedRunIDs?.length
      && ["received", "understanding", "question", "proposal"].includes(data.state) && words(data.input) === said);
    if (!open) return undefined;
    if (open.data.state === "question") {
      await this.o.backend.apply(open.id, { type: "answer", option: input.trim() });
      void this.carryOn(open.id).catch((e: unknown) => this.o.onError?.(e));
    } else if (needsWork(open.data.state)) this.kick(open.id);
    return this.o.backend.task(open.id);
  }

  /** Nach Start/Neuladen oder wenn die Verbindung zurück ist: alles fortsetzen, was nicht fertig ist. */
  async resume(): Promise<void> {
    const signal = this.abort.signal;
    const tasks = await this.o.backend.tasks();
    if (signal.aborted) return;
    await Promise.all(tasks.filter(({ data }) => !!data.serverRequest === !!this.o.serverProjects &&
      (needsWork(data.state) || (data.state === "delegated" && (data.goalReview?.state === "pending" || data.goalReview?.state === "started"))))
      .map(async ({ id, data }) => {
        const active = this.inFlight.get(id);
        if (!active || data.state !== "received") return this.kick(id);
        // A reconnect or model change can arrive while the worker is still releasing a waiting
        // task. Joining that promise alone would discard the wake-up until the next timer tick.
        await active;
        if (signal.aborted || this.o.online?.() === false) return;
        const current = await this.o.backend.task(id).catch((e: unknown) => { this.o.onError?.(e); });
        if (signal.aborted || current?.data.state !== "received") return;
        if (current.data.waiting === "offline" || current.data.waiting === "no model set up") return this.kick(id);
      }));
  }

  /** Einen Auftrag weiterbearbeiten (läuft er schon in diesem Runner: dieselbe Promise). */
  kick(id: string): Promise<void> {
    const cur = this.inFlight.get(id);
    if (cur) return cur;
    const p = this.process(id).catch((e: unknown) => this.o.onError?.(e)).finally(() => { this.inFlight.delete(id); this.stops.delete(id); });
    this.inFlight.set(id, p);
    return p;
  }

  /**
   * Nach einem Knopf der Karte weiterarbeiten. Gibt der Runner den Auftrag gerade erst ab (Vorschlag steht, Lease wird
   * noch gelöst), liefert `kick` nur diese auslaufende Promise: Der Auftrag bliebe bis zum nächsten Takt liegen.
   */
  private async carryOn(id: string): Promise<void> {
    const active = this.inFlight.get(id);
    if (!active) return this.kick(id);
    const signal = this.abort.signal;
    await active;
    if (signal.aborted) return;
    const { data } = await this.o.backend.task(id);
    if (needsWork(data.state) && !data.waiting && !signal.aborted) await this.kick(id);
  }

  /** Warten, bis alle laufenden Aufträge stehen (Tests). */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight.values()]);
  }

  stop() {
    this.abort.abort();
    this.abort = new AbortController();
  }

  /** „Stop“ an einem Auftrag: die laufende Anfrage ans Modell endet, danach beginnt hier nichts mehr. Wartet, bis er ruht. */
  async cancel(id: string): Promise<void> {
    this.stops.get(id)?.abort();
    await this.inFlight.get(id);
  }

  // MARK: Knöpfe der Karte

  /** Antwort auf eine Rückfrage. */
  async answer(id: string, option: string, context?: TaskAnswerContext): Promise<void> {
    const t = await this.o.backend.task(id);
    const q = t.data.question;
    if (t.data.state !== "question" || !q) return;
    if (context && "resultKey" in context) {
      if (option !== ACCEPT_RESULT) throw new Error("This question changed. Review it again.");
      await this.o.backend.apply(id, { type: "answer", option, questionAt: context.questionAt, resultKey: context.resultKey });
      return;
    }
    const clarification = context;
    const askAction = t.data.plan?.actions.find((a) => a.id === q.actionID);
    if (clarification) {
      if (askAction?.type !== "ask" || t.data.updatedAt !== clarification.questionAt || t.data.delegatedRunIDs?.length || t.data.githubIssue) {
        throw new Error("This question changed. Review it again.");
      }
      if (!option.trim() || option.length > 1000 || option.trim() === NOTE_OPTION) throw new Error("Choose an answer or use File as note separately.");
    }
    if (option === NOTE_OPTION) {
      await this.o.backend.fileNote(id, "the user chose to file it", true);
      return;
    }
    if (askAction && askAction.type !== "ask" && option === YES_OPTION && t.data.plan) {
      // unsichere Aktion bestätigt: derselbe Plan, diese Aktion gilt als sicher
      const plan = { ...t.data.plan, actions: t.data.plan.actions.map((a) => (a.id === askAction.id ? { ...a, confidence: 1 } : a)) as PlannedAction[] };
      const ctx = await this.o.backend.planningContext();
      const r = assess(plan, taskSafety(ctx, t.data.projectID, this.o.minConfidence));
      await this.o.backend.apply(id, { type: "planned", plan, decisions: r.decisions, next: r.next, ...(r.question ? { question: r.question } : {}), ...(r.proposal ? { proposal: r.proposal } : {}) });
    } else {
      await this.o.backend.apply(id, { type: "answer", option, ...(clarification ? { questionAt: clarification.questionAt } : {}), ...(clarification?.projectID ? { projectID: clarification.projectID } : {}) });
      // Korrektur merken: „diese Eingabe gehört zu <Antwort>“ (ADR 0013 §5)
      if (askAction?.type === "ask" && !clarification?.projectID && (!clarification || q.options.includes(option))) await this.o.backend.addExample({ input: t.data.input.slice(0, 200), correction: `${q.text} → ${option}` }).catch(() => undefined);
    }
    await this.carryOn(id);
  }

  async confirm(id: string): Promise<void> {
    await this.o.backend.apply(id, { type: "confirm" });
    await this.carryOn(id);
  }

  /** Vorschlag/Rückfrage verwerfen: die Eingabe landet als Notiz in der Inbox (nichts geht verloren). */
  async dismiss(id: string): Promise<void> {
    const { data } = await this.o.backend.task(id);
    if (data.state === "proposal" && isTrashPlan(data.plan)) {
      // „Keep project“: da gibt es nichts aufzuheben, also auch keine Notiz
      const { projectID } = trashedByPlan(data.plan)[0]!;
      const ctx = await this.o.backend.planningContext();
      const name = [...ctx.projects, ...(ctx.inactive ?? [])].find((p) => p.id === projectID)?.name;
      await this.o.backend.apply(id, { type: "decline", result: name ? `Kept “${name}”` : "Nothing was deleted" });
      return;
    }
    await this.o.backend.fileNote(id, "dismissed", true);
  }

  async undo(id: string): Promise<void> {
    await this.o.backend.undo(id);
  }

  async retry(id: string): Promise<void> {
    await this.o.backend.apply(id, { type: "retry" });
    await this.carryOn(id);
  }

  // MARK: Ablauf

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private today(): string {
    if (this.o.today) return this.o.today();
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  /** Ein Neustart nach dem Startmarker fällt auf die manuelle Prüfung zurück, auch ohne gespeicherte Antwort. */
  private async review({ id, data }: TaskView): Promise<void> {
    const b = this.o.backend;
    const { goalReview, runID } = data;
    if (!runID || (goalReview?.state !== "pending" && goalReview?.state !== "started")) return;
    const expected = { owner: this.owner, key: goalReview.key };
    const apply = (phase: "start" | "finish", text?: string) => b.apply(id, {
      type: "returned", result: data.result ?? "", reviewAction: { ...expected, phase, ...(text ? { text } : {}) },
    });
    let text: string | undefined;
    if (goalReview.state === "pending") {
      if (this.o.online && !this.o.online()) return;
      const stop = this.abort.signal;
      let engine: ChatEngine | undefined;
      try { engine = await this.o.engine(); } catch { /* Manuelle Rückgabe ohne verfügbare Engine. */ }
      if (stop.aborted) return;
      const started = await apply("start");
      if (!started.reviewPrompt) return;
      if (engine instanceof ModelEngine) {
        try {
          const meter = meteredEngine(
            engine,
            (patch) => b.updateRun(runID, patch.reserveUSD != null ? { ...patch, expectedReview: expected } : patch),
            (usage, model) => b.addTaskUsage(id, usage, model),
          );
          if (meter.engine instanceof ModelEngine) {
            const signal = AbortSignal.any([stop, AbortSignal.timeout(60_000)]);
            text = reviewText(await meter.engine.textOnlyOnce(REVIEW_SYSTEM, started.reviewPrompt, signal));
          }
        } catch { /* Kein automatischer Retry nach möglicher Abrechnung. */ }
      }
    }
    await apply("finish", text);
  }

  private async process(id: string): Promise<void> {
    const b = this.o.backend;
    // Das Signal dieses Laufs: `stop()` setzt für spätere Aufträge ein neues ein.
    const own = new AbortController();
    this.stops.set(id, own);
    const stop = AbortSignal.any([this.abort.signal, own.signal]);
    const first = (await b.task(id)).data;
    if (stop.aborted || !!first.serverRequest !== !!this.o.serverProjects || (first.planRetry && first.planRetry.until > fromMs(this.now()))) return;
    if (!(await b.claim(id, this.owner, TASK_LEASE_SECONDS))) return;
    // Solange dieser Prozess am Auftrag arbeitet, verlängert er die Lease. Wird er geschlossen, läuft sie nach zwei
    // Minuten ab (früher fünf, ohne Verlängerung), und der Server übernimmt den Auftrag von Home entsprechend früher.
    const renew = setInterval(() => {
      void b.claim(id, this.owner, TASK_LEASE_SECONDS).then(ok => { if (!ok) own.abort(); }, () => own.abort());
    }, TASK_LEASE_RENEW_MS);
    try {
      for (let guard = 0; guard < 10; guard++) {
        if (stop.aborted) return; // beendet: nichts Neues beginnen, der Auftrag geht beim nächsten Start weiter
        const t = await b.task(id);
        if (stop.aborted || !!t.data.serverRequest !== !!this.o.serverProjects || t.data.lease?.owner !== this.owner) return;
        const { state, updatedAt, runID } = t.data;
        const expectedTask = { state, updatedAt, owner: this.owner, ...(runID && { runID }) };
        const apply = (event: TaskEvent) => stop.aborted ? Promise.resolve(t) : b.apply(id, { ...event, expectedTask });
        switch (t.data.state) {
          case "received": {
            if (this.o.online && !this.o.online()) { await apply({ type: "wait", reason: "offline" }); return; }
            const engine = await this.o.engine();
            if (stop.aborted) return;
            if (!engine) { await apply({ type: "wait", reason: "no model set up" }); return; }
            await apply({ type: "understand" });
            break;
          }
          case "understanding": {
            if (t.data.attempts >= MAX_PLAN_ATTEMPTS) {
              await b.fileNote(id, t.data.error ?? "no valid plan");
              return;
            }
            const engine = await this.o.engine();
            if (stop.aborted) return;
            if (!engine) { await apply({ type: "wait", reason: "no model set up" }); return; }
            const ctx = await b.planningContext();
            if (stop.aborted) return;
            if (t.data.projectID && !ctx.projects.some((p) => p.id === t.data.projectID)) {
              await apply({ type: "wait", reason: "project is not active" });
              return;
            }
            const runID = t.data.runID;
            if (!runID) { await apply({ type: "understand" }); break; }
            // Bind the actual planner choice, never the current settings or a usage label.
            const choice = engine.plannerSelection;
            if (t.data.projectID && !this.o.serverProjects && choice && choice.model === engine.modelRef) {
              const saved = await b.updateRun(runID, { requireOpen: true, requirePlanner: this.owner, plannerSelection: choice });
              if (!saved || stop.aborted) return;
              if (saved.data.modelRef !== choice.model || saved.data.account !== choice.account) {
                await apply({ type: "fail", error: "Restore the original model and account before retrying this project request." });
                return;
              }
            }
            const meter = meteredEngine(engine, (patch) => b.updateRun(runID, { ...patch, requirePlanner: this.owner }), (usage, model) => b.addTaskUsage(id, usage, model));
            if (stop.aborted) return;
            let attempt: Pick<PlanAttempt, "parse" | "raw">;
            try {
              const direct = directPlan(t.data.input, t.data.projectID);
              attempt = direct ? { parse: { ok: true as const, plan: direct }, raw: "" } : await planOnce(meter.engine, t.data.input, { projects: ctx.projects, inactive: ctx.inactive, currentProjectID: t.data.projectID, answers: t.data.answers, examples: ctx.examples, agents: ctx.agents, decisions: ctx.decisions, previousError: t.data.attempts > 0 ? t.data.error : undefined, today: this.today() }, stop);
            } catch (e) {
              if (isAbort(e) || stop.aborted) return;
              if (meter.state.refusal) {
                await apply({ type: "wait", reason: meter.state.refusal });
                return;
              }
              if (this.o.serverProjects) {
                await apply({ type: "fail", error: "Background planning interrupted. Check your project and retry manually." });
                return;
              }
              if (isOffline(e) || (this.o.online && !this.o.online())) { await apply({ type: "wait", reason: "offline" }); return; }
              // Überlast und Limits vergehen: der Auftrag wartet und fragt später wieder, statt als Notiz zu enden.
              const kind = failureKind(e instanceof Error ? e.message : String(e));
              if (kind === "temporary" || kind === "limit") {
                const tries = t.data.planRetry?.tries ?? 0;
                const list = kind === "limit" ? LIMIT_PAUSES : TEMPORARY_PAUSES;
                const planRetry = { tries: tries + 1, until: fromMs(this.now()) + list[Math.min(tries, list.length - 1)]! };
                await apply({ type: "wait", planRetry, reason: kind === "limit" ? "plan limit reached" : "the model is busy" });
                return;
              }
              // Jeder andere Engine-Fehler zählt wie eine ungültige Ausgabe: noch ein Versuch, dann als Notiz
              await apply({ type: "planInvalid", error: e instanceof Error ? e.message : String(e) });
              break;
            }
            // Auch der letzte Versuch kam als Text statt als Plan: der Auftrag geht an einen Agenten, der ihn mit den
            // Werkzeugen ausführt, statt als „Could not finish“ im Eingang zu landen (22.12.2026).
            if (!attempt.parse.ok && !this.o.serverProjects && t.data.attempts + 1 >= MAX_PLAN_ATTEMPTS
              && attempt.parse.error === NO_PLAN && attempt.raw.trim() !== "" && t.data.input.length <= 8000) {
              attempt = { ...attempt, parse: { ok: true as const, plan: handOver(t.data.input) } };
            }
            if (!attempt.parse.ok) {
              if (this.o.serverProjects) {
                await apply({ type: "fail", error: "The server model returned an invalid plan. Retry manually." });
                return;
              }
              await apply({ type: "planInvalid", error: attempt.parse.error });
              break;
            }
            if (stop.aborted) return;
            const r = assess(attempt.parse.plan, taskSafety(await b.planningContext(), t.data.projectID, this.o.minConfidence));
            await apply({ type: "planned", plan: attempt.parse.plan, decisions: r.decisions, next: r.next, ...(r.question ? { question: r.question } : {}), ...(r.proposal ? { proposal: r.proposal } : {}) });
            break;
          }
          case "delegated":
            return await this.review(t);
          case "executing":
            await b.execute(id);
            break;
          default:
            return;
        }
      }
    } finally {
      clearInterval(renew);
      await b.release(id, this.owner).catch(() => undefined);
    }
  }
}
