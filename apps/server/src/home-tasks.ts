// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import {
  assess, MAIN_AGENT_ID, parseLayer, parsePlan, Permissions, scheduleBudgetStop, taskSafety,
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

function unattended({ data }: TaskView, now: number): boolean {
  // Project requests need the project's own server switch (background.ts).
  if (data.projectID || data.serverRequest || data.githubIssue || data.plan) return false;
  if (data.state !== "received" && data.state !== "understanding") return false;
  if (data.lease && data.lease.until > now) return false;
  if (now - askedAt(data) > MAX_AGE_SECONDS) return false;
  // A budget or project stop is a decision, not a missing app.
  if (data.waiting === NO_MODEL) return true;
  if (data.waiting !== undefined && data.waiting !== "offline") return false;
  return now - data.updatedAt >= APP_GRACE_SECONDS;
}

/**
 * Requests to the main agent used to wait until an app window planned them, even with a signed-in server. The server
 * now hands an unattended request to the main agent as an ordinary run. The user's mode, rules and budget decide as
 * they do in the app: a request that needs a go-ahead becomes a proposal.
 */
export async function adoptHomeTasks(agents: AgentStore, owner: string, nowMs: number, modelReady: () => Promise<boolean>): Promise<number> {
  const open = () => agents.store.isReadOnly ? [] : agents.tasks().filter((t) => unattended(t, agents.store.now())).reverse();
  // Asking the providers can start a command line tool, so only ask when a request is actually waiting.
  if (!open().length || !await modelReady()) return 0;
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
