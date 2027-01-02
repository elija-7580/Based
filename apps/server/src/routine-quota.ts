// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { subscriptionFallback, parsePlanModel, causeOf, isAutomaticRun, type AgentStore, type Rec, type RunData } from "@based/brain";
import type { UsageWindow } from "./plan-usage.js";

export interface PlanReport {
  model: string;
  account?: string;
  checkedAt: number;
  windows: readonly UsageWindow[];
  /** The report speaks for the session this model starts. Absent: that session may use another account or service, so no automatic switch. */
  subscription?: true;
}

export type RoutineUsage = (model: string | undefined, account: string | undefined) => Promise<PlanReport | undefined>;

const FRESH_MS = 120_000;
const WAIT = "Waiting for subscription capacity.";
const plan = /^(claude|chatgpt)\/.+/;
type Check = { state: "unknown" | "available"; until: number } | { state: "exhausted"; until: number; reason: string };
interface Lookup { value: Check; model?: string | undefined; subscription?: true | undefined }
const fresh = (run: RunData) => !run.paused && !run.external && !run.writeAttempt && !run.resume && !run.approval;
const checksPlan = (run: RunData) => fresh(run) &&
  ((run.kind === "subagent" && !!run.projectID && (!run.chatID || !!run.modelRef)) ||
   (isAutomaticRun(run) && !run.chatID && !run.autoRetries && !causeOf(run)?.mailTriage));

/**
 * The own plan of a run that waits on an approved alternative. The runner clears the mark when it starts an engine. Until
 * then the alternative is no choice of the user, also after a retry.
 */
const replacedPlan = (run: RunData): string | undefined => fresh(run) && run.kind === "schedule" && !run.model && !run.account
  && !run.pendingEffect && !run.writeTracking && run.modelRef && run.autoModelRef === run.modelRef ? run.autoModelFrom : undefined;
const unproven = (model: string) => ` Approved alternative not used: ${model.startsWith("claude/") ? "Claude" : "ChatGPT"} sessions on this server may not use the subscription.`;

export function checkQuota(report: PlanReport | undefined, now: number): Check {
  const unknown: Check = { state: "unknown", until: now + 30_000 };
  if (!report || !Number.isFinite(report.checkedAt) || report.checkedAt > now || report.checkedAt + FRESH_MS <= now) return unknown;
  // A scoped weekly limit (e.g. Opus) is not evidence that the whole account is exhausted.
  const selected = report.model.startsWith("claude/") ? parsePlanModel(report.model.slice(7)).model : undefined;
  const family = /^(?:claude-)?(opus|sonnet|fable)(?:-|$)/i.exec(selected ?? "")?.[1]?.toLowerCase();
  const shared = report.windows.filter(w => /^(Session|(?:[1-9]|1[0-9]|2[0-4]) hours|Week)$/.test(w.label)
    || (family && w.label.toLowerCase() === `week (${family})`));
  const windows = shared.filter(w => Number.isFinite(w.usedPercent) && w.usedPercent >= 0 && w.usedPercent <= 100
    && (w.resetsAt === undefined || (Number.isFinite(w.resetsAt) && w.resetsAt > now)));
  if (!windows.length) return unknown;
  const full = windows.filter(w => w.usedPercent === 100);
  if (!full.length && windows.length !== shared.length) return unknown;
  if (!full.length) return { state: "available", until: Math.min(now + 15_000, report.checkedAt + FRESH_MS) };
  // Recheck, never assume that reaching a reset timestamp grants new capacity.
  const until = Math.min(report.checkedAt + FRESH_MS, ...full.map(w => w.resetsAt ?? Infinity));
  const provider = report.model.startsWith("claude/") ? "Claude" : "ChatGPT";
  const limits = [...new Set(full.map(w => w.label === "Week" ? "weekly" : w.label === "Session" ? "session" : w.label.startsWith("Week (") ? `weekly ${family}` : w.label.replace(" hours", "-hour")))];
  return { state: "exhausted", until, reason: `${provider} reached the ${limits.join(" and ")} ${limits.length > 1 ? "limits" : "limit"}.` };
}

/** A slow account check must not hold an execution slot or delay interactive work.
 * The callback only wakes the existing scheduler. Claiming and executing remain the runner's job. */
export class RoutineQuota {
  private readonly checks = new Map<string, { started: number } & Partial<Lookup>>();
  constructor(private readonly agents: AgentStore, private readonly inspect: RoutineUsage,
    private readonly now: () => number, private readonly wake: () => void,
    private readonly recheckAt?: (at: number) => void) {}

  private lookup(model: string | undefined, account: string | undefined): Lookup | undefined {
    const key = JSON.stringify([model, account]);
    const now = this.now();
    const check = this.checks.get(key);
    if (!check || now < check.started || now >= (check.value?.until ?? check.started + FRESH_MS)) {
      for (const [k, old] of this.checks) if (now >= (old.value?.until ?? old.started + FRESH_MS)) this.checks.delete(k);
      const entry = { started: now };
      this.checks.set(key, entry);
      void this.inspect(model, account).catch(() => undefined).then(report => {
        if (this.checks.get(key) !== entry) return;
        const matching = report && plan.test(report.model) && (!model || model === report.model)
          && account === report.account ? report : undefined;
        const value = checkQuota(matching, this.now());
        const complete = { ...entry, value, ...(matching && { model: matching.model, subscription: matching.subscription }) };
        this.checks.set(key, complete);
        // An automatic default that hits a limit stays on that subscription after a restart.
        if (!model && matching && complete.value.state === "exhausted") {
          const bound = JSON.stringify([matching.model, account]);
          if (!this.checks.has(bound)) this.checks.set(bound, complete);
        }
        this.wake();
      });
      return;
    }
    return check.value && { value: check.value, model: check.model, subscription: check.subscription };
  }

  /** Runner selection can use a snapshot from before a cancellation or reassignment. */
  private unchanged({ id, data }: Rec<RunData>): boolean {
    const current = this.agents.run(id)?.data;
    return !this.agents.store.isReadOnly && current?.status === "queued" && current.deviceID === data.deviceID
      && current.account === data.account && (current.modelRef ?? current.model) === (data.modelRef ?? data.model)
      && current.autoModelRef === data.autoModelRef && current.autoModelFrom === data.autoModelFrom && current.result === data.result
      && checksPlan(current) === checksPlan(data) && replacedPlan(current) === replacedPlan(data)
      && current.retryCount === data.retryCount && current.autoRetries === data.autoRetries && current.projectID === data.projectID;
  }

  /** Back to the run's own plan, which is then checked like that of any other run. */
  private takeBack(run: Rec<RunData>, own: string): boolean {
    if (!this.unchanged(run)) return false;
    const result = checksPlan(run.data) ? `${WAIT} The approved alternative is no longer available.` : "";
    const updated = this.agents.updateRun(run.id, { autoModelRef: own, result });
    return !!updated && !updated.data.autoModelFrom && this.ready(updated);
  }

  ready(run: Rec<RunData>): boolean {
    const { id, data } = run;
    const own = replacedPlan(data);
    if (data.status !== "queued" || (!own && !checksPlan(data))) return true;
    const model = data.modelRef ?? data.model;
    if (model && !plan.test(model)) return true;
    // Binding an alternative is no lasting permission. The rule, its usage and its proof must hold again at every start.
    if (own && (data.projectID || data.parentID || subscriptionFallback(this.agents.store, own) !== model)) return this.takeBack(run, own);
    const waiting = data.result?.startsWith(WAIT);
    // Only a plan that this check bound itself may be replaced. The result text says nothing about who chose the plan.
    const automatic = !data.model && (!data.modelRef || data.autoModelRef === data.modelRef) && !data.account && data.kind === "schedule" && !data.projectID && !data.parentID
      && !data.pendingEffect && !data.writeTracking && !data.retryCount;
    const check = this.lookup(model, data.account);
    if (!check) return false;
    if (own) return (check.value.state === "available" && !!check.subscription) || this.takeBack(run, own);
    if ((waiting || check.value.state === "exhausted") && !this.unchanged(run)) return false;
    let until = check.value.until, other = "";
    if (automatic && check.value.state === "exhausted" && check.model) {
      const target = subscriptionFallback(this.agents.store, check.model);
      if (target && !check.subscription) other = unproven(check.model);
      else if (target) {
        const alternative = this.lookup(target, undefined);
        if (!alternative) return false;
        if (alternative.value.state === "available" && alternative.subscription) {
          const current = this.agents.run(id)?.data;
          if (!current || current.kind !== data.kind || current.parentID || current.pendingEffect || current.writeTracking) return false;
          // Bind before the runner claims the job. The next selection rechecks this exact plan.
          return !!this.agents.updateRun(id, { autoModelRef: target, autoModelFrom: check.model, result: check.value.reason + " Using the approved alternative " + target + "." });
        }
        // Whichever plan may be free first sets the next check. Missing usage is no reason to check more often.
        if (alternative.value.state === "exhausted") {
          until = Math.min(until, alternative.value.until);
          other = ` Approved alternative: ${alternative.value.reason}`;
        } else other = alternative.value.state === "available" ? unproven(target) : " Approved alternative: latest usage unavailable.";
      }
    }
    if (check.value.state === "exhausted" || (waiting && check.value.state === "unknown")) {
      const reason = check.value.state === "exhausted" ? check.value.reason : "The latest usage is unavailable.";
      const next = new Date(until).toISOString().slice(0, 19).replace("T", " ");
      const result = `${WAIT} ${reason}${other} Next check at ${next} UTC.`;
      if (data.result !== result) this.agents.updateRun(id, { result, ...(!model && check.model ? { autoModelRef: check.model } : {}) });
      this.recheckAt?.(until);
      return false;
    }
    // A provider that never reports limits keeps its previous selection and normal eligibility checks.
    if (waiting) this.agents.updateRun(id, { result: "" });
    return true;
  }
}
