// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { parseKey, type StoreChange } from "@based/core";
import {
  assess, dataOf, MAIN_AGENT_ID, parseLayer, parsePlan, Permissions, scheduleBudgetStop, TASK_TYPE, taskSafety,
  type AgentStore, type TaskData, type TaskView,
} from "@based/brain";

/** An open app plans a new request within seconds. After this pause nobody is working on it. */
export const APP_GRACE_SECONDS = 45;
/** Requests left over from earlier days never start on their own, for example after the first model sign-in. */
export const MAX_AGE_SECONDS = 24 * 3600;

const NO_MODEL = "no model set up";

/** When the user last asked for this: creation, a retry or an answer. Status notes from an app do not count. */
function askedAt(data: TaskData): number {
  return data.log.reduce((at, entry) => entry.text === "Try again" || entry.text.startsWith("Answered: ") ? Math.max(at, entry.at) : at, data.createdAt);
}

/** From when on nobody is working on this request, if nothing changes until then. */
function unattendedFrom(data: TaskData, now: number): number | undefined {
  // Project requests need the project's own server switch (background.ts).
  if (data.projectID || data.serverRequest || data.githubIssue || data.plan) return undefined;
  if (data.state !== "received" && data.state !== "understanding") return undefined;
  if (now - askedAt(data) > MAX_AGE_SECONDS) return undefined;
  const lease = data.lease?.until ?? 0;
  // A budget or project stop is a decision, not a missing app.
  if (data.waiting === NO_MODEL) return lease;
  if (data.waiting !== undefined && data.waiting !== "offline") return undefined;
  return Math.max(lease, data.updatedAt + APP_GRACE_SECONDS);
}

function unattended({ data }: TaskView, now: number): boolean {
  const from = unattendedFrom(data, now);
  return from !== undefined && from <= now;
}

/** A request that arrives late (a device was offline) gets this long, so the app that sent it can plan it first. */
const ARRIVAL_SECONDS = 15;

/** Wakes the server the moment a request counts as unattended, instead of at the next 30 s round after it. */
export class HomeWatch {
  private readonly due = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly agents: AgentStore, private readonly adopt: () => void) {}

  noteChange(change: StoreChange) {
    const { store } = this.agents;
    const now = store.now();
    let changed = false;
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const data = dataOf<TaskData>(store.blocks.get(id), TASK_TYPE);
      const from = data && unattendedFrom(data, now);
      if (from !== undefined) this.due.set(id, data!.waiting === NO_MODEL ? from : Math.max(from, now + ARRIVAL_SECONDS));
      else if (!this.due.delete(id)) continue;
      changed = true;
    }
    if (changed) this.arm();
  }

  stop() {
    clearTimeout(this.timer);
    this.due.clear();
  }

  private arm() {
    clearTimeout(this.timer);
    if (!this.due.size) return;
    const now = this.agents.store.now();
    // One shot per change. If the server may not take the request, the regular round asks again.
    this.timer = setTimeout(() => {
      const at = this.agents.store.now();
      let ready = false;
      for (const [id, from] of this.due) if (from <= at) ready = this.due.delete(id);
      this.arm();
      if (ready) this.adopt();
    }, Math.max(0, Math.min(...this.due.values()) - now) * 1000 + 10);
    this.timer.unref?.();
  }
}

/**
 * Requests to the main agent used to wait until an app window planned them, even with a signed-in server. The server
 * now hands an unattended request to the main agent as an ordinary run. The user's mode, rules and budget decide as
 * they do in the app: a request that needs a go-ahead becomes a proposal.
 */
export async function adoptHomeTasks(agents: AgentStore, owner: string, nowMs: number, modelReady: () => Promise<boolean>, signal?: AbortSignal): Promise<number> {
  const open = () => agents.store.isReadOnly ? [] : agents.tasks().filter((t) => unattended(t, agents.store.now())).reverse();
  // Asking the providers can start a command line tool, so only ask when a request is actually waiting.
  if (signal?.aborted || !open().length) return 0;
  // Shutdown can finish while the provider is still starting. Do not touch the old store on its return.
  if (!await modelReady() || signal?.aborted) return 0;
  const waiting = open();
  const { rules, mode } = agents.main().permissions;
  if (parseLayer(rules).errors.length) return 0;
  const permission = Permissions.from(rules, mode).ruleVerdict({ tool: "based.background_tasks", argument: "home" }, false);
  if (permission && permission.effect !== "allow") return 0;
  let adopted = 0;
  for (const { id, title, data } of waiting) {
    if (scheduleBudgetStop(agents.main(), agents.runs(), MAIN_AGENT_ID, nowMs)) break;
    const instructions = [data.input, ...(data.answers?.length ? ["Answers so far:\n" + data.answers.join("\n")] : [])].join("\n\n");
    const parsed = parsePlan(JSON.stringify({ actions: [{ type: "spawn_agent", title: title || "Task", instructions, confidence: 1, reason: "No app was open" }] }));
    // Longer than one run accepts: leave it for the app instead of cutting the request.
    if (!parsed.ok || !agents.claim(id, owner)) continue;
    agents.apply(id, { type: "understand" });
    const verdict = assess(parsed.plan, taskSafety(agents.planningContext()));
    agents.apply(id, {
      type: "planned", plan: parsed.plan, decisions: verdict.decisions, next: verdict.next,
      ...(verdict.question ? { question: verdict.question } : {}), ...(verdict.proposal ? { proposal: verdict.proposal } : {}),
    });
    if (verdict.next === "executing") agents.execute(id);
    agents.release(id, owner);
    adopted++;
  }
  return adopted;
}
