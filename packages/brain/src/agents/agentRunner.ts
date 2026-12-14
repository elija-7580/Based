// BSD-160: Unteragenten und geplante Läufe. Jeder Lauf ist ein Run-Record (kind subagent | schedule); der Runner holt
// wartende Läufe (`queued`), übernimmt sie per Lease, lässt eine Engine mit den Workspace-Werkzeugen laufen und
// schreibt das Gespräch als Chat-Transkript (BSD-77), den Verbrauch (€ aus usage) und das Ergebnis an den Run.
// Budget: Überschreitet der Lauf seine Obergrenze oder das Monatsbudget des Agenten, wird er gestoppt.
// Berechtigungen: Modus + Regeln des Agenten, geschichtet mit dem Projekt; fragepflichtige Aufrufe warten als
// „Needs you“ am Run, bis jemand an der Karte erlaubt oder ablehnt.
// Zeitpläne: in der App, solange sie offen ist; auf dem Server (BSD-243) mit eigenem Runner, wenn dort ein Modell eingerichtet ist.
import { makeRecordID } from "@based/core";
import type { ChatEngine, ToolPolicy } from "../engine.js";
import { runTurn } from "../engine.js";
import type { StoredChatEvent } from "../events.js";
import { historyFromEvents } from "../history.js";
import type { ToolCall } from "../messages.js";
import { dependencyContext, isReadOnlyRole, planBudgets, runsByID, startableRuns, type AgentPlanData } from "./graph.js";
import { routineInstructions } from "./routines.js";
import { budgetForceLow, mayContinue, scheduleBudgetStop, spentThisMonth } from "./budget.js";
import { mainArgument, Permissions, targetPage } from "./permissions.js";
import { MAIL_WRITE_TOOLS } from "../mail/tool.js";
import { PlanRecorder } from "../planmode.js";
import { fromMs, isRunFinished, MAIN_AGENT_ID, toMs, type AgentData, type ProjectData, type Rec, type RunApproval, type RunData, type ScheduleData } from "./records.js";
import type { NewRun, RunPatch } from "./store.js";


/** Ereignisse, die ihre Uhrzeit bekommen (keine Teilstücke). */
const STAMPED = new Set(["started", "toolStart", "toolUse", "toolResult", "thinking", "text", "usage", "failed", "result"]);
export interface AgentRunBackend {
  runs(): Promise<Rec<RunData>[]>;
  claimRun(id: string, owner: string): Promise<boolean>;
  updateRun(id: string, patch: RunPatch): Promise<Rec<RunData> | undefined>;
  /** Rückfrage eines Werkzeugs beantworten (Lauf der Art „request“): der Host führt den gespeicherten Aufruf aus. */
  resolveRequest?(id: string, ok: boolean): Promise<unknown>;
  createRun(data: NewRun): Promise<Rec<RunData>>;
  main(): Promise<AgentData>;
  projects(): Promise<Rec<ProjectData>[]>;
  schedules(): Promise<Rec<ScheduleData>[]>;
  claimSchedule(id: string, nowMs: number): Promise<boolean>;
  /**
   * 12.12.2026, optional: übernimmt und legt an in einem Schritt mit fester Lauf-ID (`AgentStore.fireDueSchedule`).
   * Wer es anbietet, schützt auch über Geräte vor Doppel-Läufen; sonst gilt der bisherige Weg claim + createRun.
   */
  fireDueSchedule?(id: string, nowMs: number): Promise<Rec<RunData> | undefined>;
  chatCreate(title: string): Promise<{ id: string }>;
  chatSave(id: string, base: number, events: StoredChatEvent[]): Promise<unknown>;
  /** BSD-168: Transkript eines Laufs lesen, um nach einer Freigabe über einen Neustart hinweg fortzusetzen. */
  chatLoad?(id: string): Promise<StoredChatEvent[]>;
  /** Agenten-Graph: Pläne (für das Budget je Plan). Ohne: kein Plan-Budget. */
  plans?(): Promise<Rec<AgentPlanData>[]>;
  /** Agenten-Graph: Kontext-Paket des Laufs (Seiten des Projekts bzw. Plan-Knotens als Text), siehe AgentStore.contextPack. */
  contextPack?(runID: string): Promise<string>;
  /** Update auf die Projektseite (Hauptagent schreibt Ergebnisse ins Projekt). */
  projectUpdate?(projectID: string, markdown: string): Promise<void>;
}

export interface AgentEngineRequest {
  model?: string | undefined;
  policy: ToolPolicy;
  /** BSD-250: Projekt des Laufs – sein Connection-Scope gilt zusätzlich zu dem des Agenten. */
  project?: ProjectData | undefined;
  /**
   * BSD-392: Budget ab 80 % (Monat oder Tages-Tokens) → das Modell auf Low routen (`routeModel(..., { forceLow })`).
   * Ein ausdrücklich gewähltes Modell (`model`) bleibt; `forceLowReason` erklärt die Wahl.
   */
  forceLow?: boolean;
  forceLowReason?: string;
  /** Text des Auftrags (für die Routing-Regeln). */
  task?: string;
  /** Agent des Laufs (11.12.2026): seine Liste erlaubter MCP-Connections gilt statt der des Hauptagenten. */
  agentID?: string;
}

export interface PendingRunApproval {
  runID: string;
  call: ToolCall;
}

export interface AgentRunnerOptions {
  backend: AgentRunBackend;
  engine: (req: AgentEngineRequest) => Promise<ChatEngine | undefined> | ChatEngine | undefined;
  owner?: string;
  /** Höchstens so viele Läufe gleichzeitig (Standard 2). */
  concurrency?: number;
  /** Wall clock bound including provider setup. Interactive clients can wait for approval indefinitely. */
  runTimeoutMs?: number;
  now?: () => number;
  onChange?: () => void;
  /** Welche Werkzeuge schreiben (für „Ask before edits“). */
  isWrite?: (name: string) => boolean;
  /** BSD-245: Pfade einer Seite für Pfad-Regeln (`pagePathCandidates` dort, wo der Store liegt). */
  pathOf?: (pageID: string) => Promise<readonly string[]> | readonly string[];
  /**
   * BSD-243: Was mit fragepflichtigen Aufrufen geschieht. „wait“ (Standard, App): der Lauf wartet als „Needs you“.
   * „deny“ lehnt ab. „defer“ speichert die Frage und gibt den Server-Slot frei.
   */
  approvals?: "wait" | "deny" | "defer";
  /** A connected client records the decision but leaves execution to the server. */
  serverOwnsRuns?: () => boolean;
}

export const SUBAGENT_SYSTEM = "You are a sub-agent of Based's main agent. Do the task below with the workspace tools, then reply with a short result (what you did, which pages). Stay within the task.";

export class AgentRunner {
  private readonly owner: string;
  private running = new Map<string, AbortController>();
  private approvals: { runID: string; call: ToolCall; resolve: (ok: boolean) => void }[] = [];
  /** BSD-168: Freigaben aus Run-Records, deren Lauf in keinem lebenden Prozess mehr wartet (Neuladen, anderer Tab). */
  private stored: PendingRunApproval[] = [];

  constructor(private readonly o: AgentRunnerOptions) {
    this.owner = o.owner ?? "agents-" + Math.random().toString(36).slice(2, 10);
  }

  private now = () => (this.o.now ?? Date.now)();

  get pendingApprovals(): readonly PendingRunApproval[] {
    const live = this.approvals.map(({ runID, call }) => ({ runID, call }));
    return [...live, ...this.stored.filter((s) => !live.some((l) => l.runID === s.runID && l.call.id === s.call.id))];
  }

  get activeRuns(): string[] {
    return [...this.running.keys()];
  }

  approve(runID: string, callID: string, ok: boolean) {
    const a = this.approvals.find((x) => x.runID === runID && x.call.id === callID);
    if (!a) {
      void this.approveStored(runID, callID, ok);
      return;
    }
    this.approvals = this.approvals.filter((x) => x !== a);
    void this.o.backend.updateRun(runID, { status: "running", approval: null, requireOwner: this.owner, requireApproval: callID })
      .then((saved) => a.resolve(!!saved && ok), () => a.resolve(false));
    this.o.onChange?.();
  }

  /**
   * BSD-168: Freigabe für einen Lauf, dessen Prozess weg ist. Erlauben → der Lauf wird wieder eingereiht und setzt mit
   * seinem Transkript fort (genau dieser Aufruf ist dann vorab erlaubt). Ablehnen → der Lauf endet mit Hinweis.
   */
  private async approveStored(runID: string, callID: string, ok: boolean) {
    const s = this.stored.find((x) => x.runID === runID && x.call.id === callID);
    if (!s) return;
    this.stored = this.stored.filter((x) => x !== s);
    this.o.onChange?.();
    const b = this.o.backend;
    const run = (await b.runs()).find((r) => r.id === runID);
    if (!run || run.data.status !== "needsYou" || run.data.approval?.callID !== callID) return;
    // Rückfrage eines Werkzeugs (endgültig löschen …): kein Lauf zum Fortsetzen, der Host führt den Aufruf aus.
    if ((run.data.kind as string) === "request") {
      await b.resolveRequest?.(runID, ok);
      return;
    }
    // Wartet der Lauf noch lebendig in einem anderen Tab, entscheidet der (sonst liefen zwei Engines).
    const lease = run.data.lease;
    if (lease && lease.owner !== this.owner && toMs(lease.until) >= this.now()) return;
    const guard = lease?.owner === this.owner ? { requireOwner: this.owner } : { requireExpired: true };
    if (!ok) {
      await b.updateRun(runID, { requireApproval: callID, ...guard, status: "failed", result: `Stopped: you declined ${s.call.name}.`, approval: null, lease: null });
      return;
    }
    const queued = await b.updateRun(runID, { requireApproval: callID, ...guard, status: "queued", approval: null, lease: null, resume: { ...run.data.approval, ok: true } });
    if (queued && !this.o.serverOwnsRuns?.()) void this.start(runID);
  }

  /** Lauf abbrechen (Stop an der Karte, oder sein Record ist weg, z. B. nach Undo). */
  cancel(runID: string) {
    this.running.get(runID)?.abort();
  }

  /** Fällige Zeitpläne als Läufe anlegen, dann wartende Läufe starten. Aufruf z. B. alle 30 s. */
  async tick(): Promise<void> {
    await this.fireSchedules();
    const runs = await this.o.backend.runs();
    // abgebrochen/weg: laufende Engines stoppen
    for (const id of this.running.keys()) {
      const r = runs.find((x) => x.id === id);
      if (!r || r.data.status === "cancelled" || r.data.lease?.owner !== this.owner || toMs(r.data.lease.until) <= this.now()) this.cancel(id);
    }
    // Läufe, deren Prozess weg ist (App geschlossen/neu geladen): nicht blind wiederholen (Werkzeuge sind nicht
    // idempotent), sondern als unterbrochen melden.
    for (const r of runs) {
      if ((r.data.status !== "running" && r.data.status !== "needsYou") || this.running.has(r.id)) continue;
      // Externe Läufe (Claude Code, Codex über MCP) haben nie eine Lease: ihr Prozess läuft außerhalb von Based.
      if (r.data.external === true) continue;
      const lease = r.data.lease;
      if (!lease || toMs(lease.until) <= this.now()) {
        // BSD-168: wartet der Lauf auf eine Freigabe, bleibt er „Needs you“ – die Freigabe setzt ihn später fort.
        if (r.data.status === "needsYou" && r.data.approval && this.o.approvals !== "deny") {
          if (lease) await this.o.backend.updateRun(r.id, { requireExpired: true, lease: null });
          continue;
        }
        await this.o.backend.updateRun(r.id, { requireExpired: true, status: "failed", result: "Interrupted — Based was closed while this ran.", lease: null, approval: null });
      }
    }
    this.syncStored(runs);
    // Rückfragen von Werkzeugen sind keine Läufe mit Engine: die führt der Host aus, der das Werkzeug hat.
    // Agenten-Graph: ein Lauf mit `dependsOn` startet erst, wenn alle Abhängigkeiten fertig sind (graph.ts).
    // Budget je Plan: ist es aufgebraucht, starten keine weiteren Schritte (der Plan zeigt „Needs you“).
    const budgets = this.o.backend.plans ? planBudgets(await this.o.backend.plans().catch(() => []), runs) : undefined;
    const queued = startableRuns(runs).filter((r) => !(r.data.planID && budgets?.get(r.data.planID)?.level === "stop"));
    const free = (this.o.concurrency ?? 2) - this.running.size;
    for (const r of queued.slice(0, Math.max(0, free))) void this.start(r.id);
  }

  /** Freigaben aus den Records, die gerade niemand in diesem Prozess hält (ohne Lease bzw. Lease abgelaufen). */
  syncStored(runs: readonly Rec<RunData>[]) {
    const now = this.now();
    const next: PendingRunApproval[] = [];
    for (const r of runs) {
      const a = r.data.approval;
      if (r.data.status !== "needsYou" || !a || this.running.has(r.id)) continue;
      if (r.data.lease && r.data.lease.owner !== this.owner && toMs(r.data.lease.until) >= now) continue;
      next.push({ runID: r.id, call: { id: a.callID, name: a.name, arguments: a.arguments as ToolCall["arguments"] } });
    }
    const key = (l: readonly PendingRunApproval[]) => l.map((x) => x.runID + "/" + x.call.id).join(",");
    if (key(next) === key(this.stored)) return;
    this.stored = next;
    this.o.onChange?.();
  }

  async fireSchedules(): Promise<number> {
    // Gleiche Regel wie der Server-Scheduler (BSD-243): wer den Termin weiterschiebt (claim), legt den Lauf an.
    const now = this.now();
    let fired = 0;
    for (const s of await this.o.backend.schedules()) {
      if (!s.data.enabled || s.data.nextAt === undefined) continue;
      if (this.o.backend.fireDueSchedule) {
        if (await this.o.backend.fireDueSchedule(s.id, now)) fired += 1;
        continue;
      }
      if (!(await this.o.backend.claimSchedule(s.id, now))) continue;
      await this.o.backend.createRun(scheduledRun(s, await this.o.backend.main(), await this.o.backend.runs(), now));
      fired += 1;
    }
    return fired;
  }

  /** Einen wartenden Lauf ausführen (wartet bis zum Ende). */
  async start(runID: string): Promise<void> {
    if (this.running.has(runID)) return;
    const b = this.o.backend;
    if (!(await b.claimRun(runID, this.owner))) return;
    const abort = new AbortController();
    this.running.set(runID, abort);
    this.o.onChange?.();
    let expired = false;
    const update = async (patch: RunPatch) => {
      if (expired) return undefined;
      const saved = await b.updateRun(runID, { ...patch, requireOwner: this.owner });
      if (!saved) abort.abort();
      return saved;
    };
    const renew = setInterval(() => {
      void update({ lease: { owner: this.owner, until: fromMs(this.now()) + 300 } }).catch(() => abort.abort());
    }, 60_000);
    const execute = async () => {
      const run = (await b.runs()).find((r) => r.id === runID);
      if (!run) return;
      const main = await b.main();
      const projects = await b.projects();
      const project = run.data.projectID ? projects.find((p) => p.id === run.data.projectID) : undefined;
      const perms = Permissions.from(main.permissions.rules, main.permissions.mode).layered(project?.data.permissions);
      const plan = new PlanRecorder();
      // BSD-168: nach einem Neustart erteilte Freigabe – genau dieser Aufruf (Name + Argumente) ist einmal erlaubt.
      const resume = run.data.resume;
      let approvedCall: string | undefined;
      let deferred: RunApproval | undefined;
      let preApproved: RunApproval | undefined = resume?.ok ? resume : undefined;
      const sameCall = (a: RunApproval, c: ToolCall) => a.name === c.name && JSON.stringify(a.arguments) === JSON.stringify(c.arguments);
      let chatID: string | undefined = resume ? run.data.chatID : undefined;
      const prior: StoredChatEvent[] = resume && chatID && b.chatLoad ? await b.chatLoad(chatID).catch(() => []) : [];
      const events: StoredChatEvent[] = [];
      const transcript = () => [...prior, ...events];
      const policy: ToolPolicy = {
        // Rollen-Rechte (Agenten-Graph): lesende Rollen laufen im Plan-Modus, Schreibschritte werden nur gesammelt.
        mode: isReadOnlyRole(run.data.role) ? "plan" : perms.mode,
        rules: async (call) => {
          const target = targetPage(call.arguments);
          const paths = target && this.o.pathOf ? await Promise.resolve(this.o.pathOf(target)).catch(() => []) : undefined;
          const verdict = perms.ruleVerdict({ tool: "based." + call.name, argument: mainArgument(call.arguments), paths })?.effect;
          if (verdict !== "deny" && run.data.kind === "schedule" && MAIL_WRITE_TOOLS.includes(call.name)) return "ask";
          return verdict;
        },
        // Plan-Modus: Schreibschritte sammeln; sie stehen danach im Ergebnis des Laufs.
        onPlanned: plan.record,
        approve: (call) => new Promise<boolean>((resolve) => {
          if (abort.signal.aborted || this.o.approvals === "deny") return resolve(false);
          if (preApproved && sameCall(preApproved, call)) {
            approvedCall = call.id;
            preApproved = undefined;
            return resolve(true);
          }
          if (this.o.approvals === "defer") {
            deferred = { callID: makeRecordID(), name: call.name, arguments: call.arguments };
            abort.abort();
            return resolve(false);
          }
          this.approvals.push({ runID, call, resolve });
          // Stand des Gesprächs und die Frage am Run festhalten: übersteht Neuladen, jeder Tab kann freigeben.
          const approval: RunApproval = { callID: call.id, name: call.name, arguments: call.arguments };
          void (async () => {
            if (chatID) await b.chatSave(chatID, 0, transcript()).catch(() => undefined);
            await update({ status: "needsYou", approval });
          })();
          this.o.onChange?.();
        }),
      };
      const agentID = run.data.agentID ?? MAIN_AGENT_ID;
      const allRuns = await b.runs();
      const agentLow = budgetForceLow(main, allRuns.filter((r) => r.id !== runID), agentID, this.now());
      const planBudget = run.data.planID && b.plans ? planBudgets((await b.plans().catch(() => [])).filter((p) => p.id === run.data.planID), allRuns).get(run.data.planID) : undefined;
      const low = !agentLow.forceLow && planBudget?.level === "low" ? { forceLow: true, reason: `plan budget at ${Math.round((planBudget.spentEUR / planBudget.budgetEUR!) * 100)} %` } : agentLow;
      const engine = await this.o.engine({
        model: run.data.modelRef ?? run.data.model, policy, ...(project ? { project: project.data } : {}), task: run.data.instructions ?? run.name, agentID,
        ...(low.forceLow ? { forceLow: true, ...(low.reason ? { forceLowReason: low.reason } : {}) } : {}),
      });
      if (!engine) {
        await update({ status: "failed", result: "No model is set up. Settings → Connections → AI models: sign in to a plan or add a key.", lease: null });
        return;
      }
      if (abort.signal.aborted) return;
      if (!chatID) chatID = (await b.chatCreate(run.name || "Agent run")).id;
      const chat = { id: chatID };
      const modelRef = engine.modelRef ?? run.data.modelRef ?? run.data.model;
      const saved = await update({ chatID: chat.id, model: engine.label, ...(modelRef ? { modelRef } : {}), ...(resume ? { resume: null } : {}) });
      if (!saved || (modelRef && saved.data.modelRef !== modelRef)) throw new Error("Could not save the selected model. Check workspace access before retrying.");
      const spentBefore = spentThisMonth((await b.runs()).filter((r) => r.id !== runID), agentID, this.now());
      const prompt = resume
        ? `The user approved ${resume.name} now (Based was restarted while you waited). Run it again with the same input and finish the task.`
        : run.data.instructions ?? run.name;
      events.push({ type: "userMessage", text: prompt, at: this.now() });
      let cost = run.data.costEUR, stopReason: string | undefined, final = "", failed: string | undefined;
      const pack = b.contextPack ? await b.contextPack(runID).catch(() => "") : "";
      const graph = [dependencyContext(run.data, runsByID(await b.runs())), pack].filter(Boolean).join("\n");
      const instructions = [SUBAGENT_SYSTEM, typeof run.data.system === "string" ? run.data.system : "", project ? `Project: ${project.name}${project.data.goal ? ` — goal: ${project.data.goal}` : ""}` : "", graph].filter(Boolean).join("\n");
      const history = prior.length ? historyFromEvents(prior) : undefined;
      // Zeitachse des Laufs (Multica-Abgleich): fertige Ereignisse tragen ihre Uhrzeit (`at`, ms seit 1970; zusätzliches
      // Feld, die Ereignisse sind „loose“). Nach jedem Werkzeug-Ergebnis wird das Transkript gesichert, damit die
      // Lauf-Seite die Schritte schon während des Laufs zeigt (höchstens alle zwei Sekunden).
      let savedAt = 0;
      for await (const raw of runTurn(engine, { prompt, system: instructions, ...(history ? { history } : {}) }, abort.signal)) {
        if (expired) return;
        const e = STAMPED.has(raw.type) ? ({ ...raw, at: this.now() } as typeof raw) : raw;
        events.push(e);
        if (e.type === "toolResult" && e.id === approvedCall) {
          approvedCall = undefined;
          if (e.isError) {
            failed = "Approved action failed: " + e.output.slice(0, 240);
            abort.abort();
          }
        }
        if (e.type === "toolResult" && this.now() - savedAt >= 2000) {
          savedAt = this.now();
          void b.chatSave(chat.id, 0, transcript()).catch(() => undefined);
        }
        if (e.type === "usage") {
          const updated = await update({ addUsage: { inputTokens: e.inputTokens, outputTokens: e.outputTokens, costUSD: e.costUSD ?? 0 } });
          cost = updated?.data.costEUR ?? cost;
          const check = updated ? mayContinue(updated.data, spentBefore, main) : { ok: true as const };
          if (!check.ok) {
            stopReason = check.reason;
            abort.abort();
          }
        } else if (e.type === "text") final = final ? final + "\n\n" + e.text : e.text;
        else if (e.type === "failed" && !e.stopped) failed = e.message;
      }
      if (expired) return;
      if (deferred) {
        await b.chatSave(chat.id, 0, transcript());
        await update({ status: "needsYou", approval: deferred, lease: null });
        return;
      }
      await b.chatSave(chat.id, 0, transcript()).catch(() => undefined);
      if (approvedCall && !failed) failed = "No result for the approved action. Check the destination before retrying.";
      if (preApproved && !failed) failed = "The approved action was not requested again. Review the run before retrying.";
      const planned = plan.steps.length ? `\nPlanned (not run, plan mode): ${plan.steps.map((x) => x.name).join(", ")}` : "";
      const result = stopReason ? `Stopped: ${stopReason}` : failed ? failed : ((final.trim().slice(0, 280) || "Done") + planned);
      const stillThere = (await b.runs()).find((r) => r.id === runID);
      if (!stillThere || stillThere.data.status === "cancelled") return;
      const finished = await update({ status: stopReason || failed ? "failed" : abort.signal.aborted ? "cancelled" : "done", result, lease: null });
      if (finished?.data.status === "done" && project && b.projectUpdate) await b.projectUpdate(project.id, `**${run.name}** (${cost.toFixed(2)} €): ${result}`).catch(() => undefined);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ms = this.o.runTimeoutMs;
      if (ms === undefined) await execute();
      else await Promise.race([execute(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(new Error("Run timed out. Check the last step for completed actions before retrying."));
          abort.abort();
        }, ms);
      })]);
    } catch (e) {
      await b.updateRun(runID, { requireOwner: this.owner, status: "failed", result: e instanceof Error ? e.message : String(e), lease: null }).catch(() => undefined);
    } finally {
      clearTimeout(timer);
      clearInterval(renew);
      this.running.delete(runID);
      for (const a of this.approvals.filter((x) => x.runID === runID)) a.resolve(false);
      this.approvals = this.approvals.filter((x) => x.runID !== runID);
      this.o.onChange?.();
    }
  }
}

export const runIsActive = (r: RunData) => !isRunFinished(r.status);

/**
 * BSD-243: Lauf für einen fälligen Zeitplan (nach `claimSchedule`). Gemeinsame Regel für die App (AgentRunner) und
 * den Server-Scheduler: Monatsbudget aufgebraucht oder Tages-Token-Budget erreicht (BSD-392) → „cancelled“ mit Grund,
 * sonst „queued“ (ab 80 % läuft er dann auf Low, siehe `budgetForceLow`). Verpasste
 * Termine holt `claimSchedule` höchstens einmal nach (es schiebt `nextAt` auf den nächsten künftigen Termin).
 */
export function scheduledRun(s: Rec<ScheduleData>, main: AgentData, runs: readonly Rec<RunData>[], nowMs: number): NewRun {
  const stop = scheduleBudgetStop(main, runs, s.data.agentID, nowMs);
  return {
    kind: "schedule", status: stop ? "cancelled" : "queued", agentID: s.data.agentID, title: s.name, scheduleID: s.id, instructions: routineInstructions(s.data.prompt, s.data.condition, undefined), trigger: { kind: "schedule" },
    ...(s.data.projectID ? { projectID: s.data.projectID } : {}), ...(s.data.taskID ? { taskID: s.data.taskID } : {}),
    ...(stop ? { result: `Skipped: ${stop}` } : {}),
  };
}
