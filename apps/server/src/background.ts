// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID, parseKey, type StoreChange } from "@based/core";
import {
  AgentStore, assess, checkRunModel, getRecord, localBackend, MAIN_AGENT_ID, ModelEngine, needsWork, parseLayer, Permissions, PROJECT_TYPE,
  scheduleBudgetStop, TASK_TYPE, taskSafety, TaskRunner, usdToEUR,
  type ProjectData, type TaskBackend, type TaskData, type TaskEvent, type TaskView, type ValidPlan,
} from "@based/brain";
import type { EffectLedger } from "./effect-ledger.js";
import type { Logger } from "./log.js";

function scoped(plan: ValidPlan, projectID: string) {
  return plan.actions.every((a) => {
    if ("projectID" in a && a.projectID !== undefined && a.projectID !== projectID) return false;
    if (a.type === "file_to_project") return !a.projectName && a.projectID === projectID;
    if (a.type === "create_page") return !a.parentID;
    if (a.type === "spawn_agent") return !a.model;
    return true;
  });
}

const extraApproval = (plan: ValidPlan) => plan.actions.some((a) =>
  a.type === "spawn_agent" || a.type === "plan_graph" || a.type === "schedule");

/** Exclusive owner of requests marked at creation. One slot per project, two across the workspace. */
export class BackgroundProjects {
  private readonly active = new Map<string, TaskRunner>();
  private readonly cursor = new Map<string, number>();
  private turn = 0;
  /**
   * Stände, an denen schon gearbeitet wurde. Ein Weckruf nimmt nur neue; was danach noch wartet (Budget, Netz), ist
   * Sache des Takts. Sonst weckte die Notiz „wartet“ den Auftrag endlos selbst.
   */
  private readonly tried = new Map<string, Set<string>>();
  private live = false;
  private wake: ReturnType<typeof setImmediate> | undefined;

  constructor(
    private readonly agents: AgentStore,
    readonly model: ModelEngine,
    private readonly ledger: EffectLedger,
    private readonly now: () => number,
    private readonly log?: Logger,
  ) {}

  /** Bricht ab und wartet, bis die laufenden Aufträge ihren Stand gespeichert haben. */
  async stop(): Promise<void> {
    this.live = false;
    if (this.wake) clearImmediate(this.wake);
    this.wake = undefined;
    const active = [...this.active.values()];
    for (const runner of active) runner.stop();
    await Promise.all(active.map((runner) => runner.idle()));
  }

  private project(id: string) {
    const p = getRecord<ProjectData>(this.agents.store, PROJECT_TYPE, id)?.data;
    return p?.backgroundTasks === true && p.status === "active" ? p : undefined;
  }

  /** Neuer, bestätigter oder beantworteter Auftrag: gleich beginnen statt erst mit dem nächsten Takt (30 s). */
  noteChange(change: StoreChange) {
    this.live = true;
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      const type = kind === "block" ? this.agents.store.blocks.get(id)?.type : undefined;
      if (type === TASK_TYPE || type === PROJECT_TYPE) return this.rouse();
    }
  }

  private rouse() {
    if (this.wake || !this.live) return;
    this.wake = setImmediate(() => {
      this.wake = undefined;
      void this.cycle(true).catch((e: unknown) => this.log?.warning("scheduler: project failed", { error: e instanceof Error ? e.name : "unknown" }));
    });
  }

  private stand({ data: d }: TaskView) {
    return JSON.stringify([d.serverRequest, d.state, d.confirmed === true, d.answers?.length ?? 0, d.goalReview]);
  }

  /** `fresh`: nur Aufträge, an deren Stand noch nicht gearbeitet wurde (Weckruf). */
  async cycle(fresh = false) {
    if (this.agents.store.isReadOnly || this.active.size >= 2) return;
    const jobs: Promise<void>[] = [];
    const queue = this.agents.tasks().reverse().filter(({ data }) => data.serverRequest && data.projectID &&
      (needsWork(data.state) || (data.state === "delegated" && (data.goalReview?.state === "pending" || data.goalReview?.state === "started"))));
    queue.sort((a, b) => (this.cursor.get(a.id) ?? 0) - (this.cursor.get(b.id) ?? 0));
    const open = new Set(queue.map((t) => t.id));
    for (const id of this.cursor.keys()) if (!open.has(id)) this.cursor.delete(id);
    for (const id of this.tried.keys()) if (!open.has(id)) this.tried.delete(id);
    for (const task of queue) {
      const projectID = task.data.projectID!;
      const project = this.project(projectID);
      if (!project || this.active.has(projectID)) continue;
      const stand = this.stand(task);
      let tried = this.tried.get(task.id);
      if (fresh && tried?.has(stand)) continue;
      if (!tried) this.tried.set(task.id, tried = new Set());
      tried.add(stand);
      const runner = this.runner(task, projectID, project);
      this.cursor.set(task.id, ++this.turn);
      this.active.set(projectID, runner);
      jobs.push(runner.kick(task.id).finally(() => {
        this.active.delete(projectID);
        // Der Platz ist frei: der nächste Auftrag des Projekts wartet nicht auf den Takt.
        this.rouse();
      }));
      if (this.active.size >= 2) break;
    }
    await Promise.all(jobs);
  }

  private runner(initial: TaskView, projectID: string, initialProject: ProjectData) {
    const { id } = initial;
    const a = this.agents;
    const local = localBackend(a);
    const bind = (data: TaskData) => JSON.stringify([data.serverRequest, data.projectID, data.input, data.answers]);
    const binding = bind(initial.data);
    const owner = "project-" + crypto.randomUUID();
    const current = () => {
      const data = a.task(id).data;
      const p = this.project(projectID);
      if (!p || p.goal !== initialProject.goal || bind(data) !== binding
        || data.lease?.owner !== owner || data.lease.until <= a.store.now()) return;
      const main = a.main();
      if (parseLayer(main.permissions.rules).errors.length || parseLayer(p.permissions ?? "").errors.length) return;
      const permission = Permissions.from(main.permissions.rules, main.permissions.mode).layered(p.permissions)
        .ruleVerdict({ tool: "based.background_tasks", argument: projectID }, false);
      if (permission && permission.effect !== "allow") return;
      return data;
    };
    const context = () => {
      const ctx = a.planningContext();
      return { ...ctx, projects: ctx.projects.filter((p) => p.id === projectID), agents: [], examples: [],
        decisions: a.allowedStanding(MAIN_AGENT_ID, a.projects().find((p) => p.id === projectID)?.data.permissions) };
    };
    const fail = (error: string) => a.apply(id, { type: "fail", error });
    // The configured planner may be shared across stores. Bind each stream to this
    // task's metered reservation, including automatic reviews after delegation.
    let reservation: { runID: string; model: string; cap: number | undefined } | undefined;
    const backend: TaskBackend = {
      ...local,
      planningContext: async () => context(),
      updateRun: async (runID, patch) => {
        if (patch.reserveUSD != null) {
          const data = current();
          const main = a.main();
          if (!data || data.runID !== runID || !patch.reserveModel) throw new Error("Project access changed");
          if (main.perTaskEUR !== undefined && (patch.reserveUSD === "remaining"
            || (a.run(runID)?.data.costEUR ?? 0) + usdToEUR(patch.reserveUSD, main) > main.perTaskEUR)) {
            throw new Error("Task budget reached");
          }
          const cap = checkRunModel(a.store, patch.reserveModel);
          const run = a.updateRun(runID, patch);
          reservation = run && { runID, model: patch.reserveModel, cap };
          return run;
        }
        if (patch.reserveUSD === null) reservation = undefined;
        return a.updateRun(runID, patch);
      },
      apply: async (_taskID, event: TaskEvent) => {
        if (!current()) {
          const t = a.task(id);
          if (t.data.lease?.owner === owner && t.data.state === "understanding") return fail("Project access or goal changed. Check before retrying.");
          return t;
        }
        if (event.type === "planned") {
          if (!scoped(event.plan, projectID)) return fail("This plan exceeds the project scope. Review the request.");
          if (event.next === "executing" && extraApproval(event.plan)) {
            return a.apply(id, { ...event, next: "proposal", proposal: ["Confirm before starting other agents or a schedule on the server."] });
          }
        }
        return a.apply(id, event);
      },
      execute: async () => {
        const data = current();
        if (!data || data.state !== "executing") return a.task(id);
        const plan = data.plan;
        if (!plan || !scoped(plan, projectID)) return fail("This plan exceeds the project scope.");
        const safety = assess(plan, taskSafety(context(), projectID));
        if (safety.next === "question" || Object.values(safety.decisions).includes("deny")
          || (!data.confirmed && (safety.next === "proposal" || extraApproval(plan)))) {
          return fail("Project rules require a new review. Check the request before retrying.");
        }
        return a.execute(id);
      },
    };
    // The metering wrapper reserves before this callback. The durable insert immediately before streaming
    // blocks replays even after a crash between billing and persisting the plan or recommendation.
    const engine = this.model.withStream((provider) => async (messages, opts) => {
      const data = current();
      const review = data?.goalReview;
      const reviewing = data?.state === "delegated" && review?.state === "started";
      if (!data || (data.state !== "understanding" && !reviewing) || opts.tools.length
        || scheduleBudgetStop(a.main(), a.runs(), MAIN_AGENT_ID, this.now())) throw new Error("Background planning paused");
      // Policy may have changed while awaiting the reservation. Never spend
      // against a superseded limit or consume a ledger entry for a blocked call.
      const model = provider.id + "/" + opts.model;
      const held = reservation;
      reservation = undefined;
      if (!held || held.model !== model || held.runID !== data.runID || checkRunModel(a.store, model) !== held.cap)
        throw new Error("Project model or budget changed. Review before retrying.");
      const key = "project:" + derivedID(id, data.serverRequest!, String(data.answers?.length ?? 0), reviewing ? "review" : "plan");
      if (!this.ledger.beginOnce(key, reviewing ? "review" : "plan")) throw new Error("Check the prior attempt");
      const timeout = AbortSignal.timeout(90_000);
      try {
        const response = await provider.stream(messages, { ...opts, tools: [], signal: opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout });
        this.ledger.finish(key, "done");
        return response;
      } catch (e) {
        this.ledger.finish(key, "uncertain");
        throw e;
      }
    });
    return new TaskRunner({
      owner, backend, engine: () => engine, serverProjects: true,
      onError: (e) => this.log?.warning("project scheduler: request interrupted", { error: e instanceof Error ? e.name : "unknown" }),
    });
  }
}
