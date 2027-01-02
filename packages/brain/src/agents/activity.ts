// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isTrashed, type WorkspaceStore } from "@based/core";
import { taskOutputID } from "./taskRows.js";
import { causeOf, DEFAULT_LEAD_MINUTES, triggerOf } from "./routines.js";
import { isRunFinished, toMs } from "./basics.js";
import type { Rec, RunData, ScheduleData } from "./records.js";
import { isConversationTurn } from "./conversation.js";
import type { TaskData } from "./task.js";
import type { CalendarEvent } from "../calendar/ics.js";

/** Ergebnis eines Laufs, für den es kein Modell gab (agentRunner.ts). Der Anfang bleibt: gespeicherte Läufe werden daran erkannt. */
export const NO_MODEL_RESULT = "No model is set up. Settings → Models: sign in to a plan or add a key.";

/** Fehlte nur das Modell? Ohne eines scheitert auch der nächste Versuch. */
export const failedWithoutModel = (reason: string | undefined): boolean => reason?.startsWith("No model is set up.") === true;

/** No automatic second attempt after a write, even if the remote acknowledgement never arrived. */
export function retryBlock(d: RunData, task?: TaskData): string | undefined {
  if (d.pendingEffect) return "The external action has no confirmed result. Check the outcome before starting a new task.";
  if (task && (d.kind === "main" || task.githubIssue)) {
    const blocked = taskRetryBlock(task);
    if (blocked) return blocked;
  }
  if (d.pictureCount) return "Review the result, then paste the pictures in a new message.";
  if (d.writeAttempt) return `“${d.writeAttempt}” was already started. Check what it changed, then start a new task if needed.`;
  if (d.external || d.kind === "request" || (d.kind === "chat" && !isConversationTurn(d)) || d.captureIdea) return "Check this where it was started.";
  if (d.loopGuard || d.result?.startsWith("Skipped:")) return "This run was skipped. Check its trigger.";
  if (d.chatID && !d.writeTracking) return "This older run has no record of what it changed. Check its transcript first.";
  return undefined;
}

export function taskRetryBlock(task: TaskData) {
  if (task.githubIssue?.closeRequestedFor !== undefined || task.githubIssue?.state === "closed" || (task.githubIssue && task.state === "done"))
    return "Check whether the issue is closed on GitHub first.";
  if (task.state === "failed" && (task.applied?.length || task.delegatedRunIDs?.length || task.undo?.length))
    return "This task already made changes or started other runs. Check the result first.";
  return undefined;
}

export function runActivity(run: Rec<RunData>, task?: TaskData, nowMs = Date.now(), store?: WorkspaceStore, planActive = true) {
  const d = run.data, cause = causeOf(d);
  const output = d.taskRowID && store ? store.blocks.get(taskOutputID(store, run)) : undefined;
  const delivered = store && output && !isTrashed(store, output.id) && (output.parent === "b:" + d.taskRowID ||
    (output.props as { comment?: { rowID?: string } } | undefined)?.comment?.rowID === d.taskRowID);
  const candidate = d.captureIdea?.pageID ?? (delivered ? d.taskRowID : undefined) ?? (typeof d.mailTaskID === "string" ? d.mailTaskID : undefined);
  const pageID = candidate && (!store || (store.blocks.has(candidate) && !isTrashed(store, candidate))) ? candidate : undefined;
  const trigger = cause?.event ?? cause?.kind ?? (d.captureIdea ? "capture.received" : d.taskRowID ?
    d.assignee?.startsWith("comment:") ? "comment" : d.assignee?.startsWith("workflow:") ? "workflow" : "assignment" :
    task?.githubIssue ? "github.issue" : d.external ? "external" : d.taskID ? "task" : d.kind);
  const end = d.endedAt === undefined ? (isRunFinished(d.status) ? toMs(run.updatedAt) : nowMs) : toMs(d.endedAt);
  const durationMs = d.durationMs ?? Math.max(0, Math.round(end - toMs(d.startedAt)));
  const blocked = retryBlock(d, task) ?? (!planActive ? "The plan is not active." :
    d.kind === "main" && task?.runID !== run.id ? "The task has changed." : undefined);
  return {
    id: run.id, attempt: d.retryCount ?? 0, status: d.status, model: d.modelRef || d.model, trigger, durationMs,
    result: d.result, reason: d.status === "failed" || d.status === "cancelled" ? d.result : undefined,
    target: pageID ? { type: "page" as const, id: pageID } : { type: "run" as const, id: run.id },
    retry: !blocked && (d.status === "failed" ? d.kind !== "main" || task?.state === "failed"
      : d.status === "cancelled" && (d.kind === "subagent" || d.kind === "schedule")),
    blocked, missed: typeof cause?.missed === "number" ? cause.missed : cause?.missedMeeting ? 1 : 0,
  };
}

/** An event trigger has no fabricated wall-clock deadline. Calendar times use the same lead as the scheduler. */
export function scheduleActivity(s: Rec<ScheduleData>, runs: readonly Rec<RunData>[], events: readonly CalendarEvent[] = [], nowMs = Date.now(), describe?: (run: Rec<RunData>) => ReturnType<typeof runActivity>) {
  const t = triggerOf(s.data);
  const history = runs.filter(r => r.data.scheduleID === s.id && isRunFinished(r.data.status));
  const last = history.sort((a, b) => (b.data.endedAt ?? b.updatedAt) - (a.data.endedAt ?? a.updatedAt))[0];
  let nextMs = s.data.enabled && !t && s.data.nextAt !== undefined ? toMs(s.data.nextAt) : undefined;
  if (s.data.enabled && t?.event === "calendar.event") {
    const lead = (t.leadMinutes ?? DEFAULT_LEAD_MINUTES) * 60_000;
    const taken = new Set(runs.filter(r => r.data.scheduleID === s.id).map(r => causeOf(r.data)?.key));
    for (const event of events) {
      if (event.allDay || event.startMs <= nowMs || taken.has(`calendar.event:${event.id}:${event.startMs}`)) continue;
      if (t.titleContains && !event.title.toLocaleLowerCase().includes(t.titleContains.toLocaleLowerCase())) continue;
      nextMs = Math.min(nextMs ?? Infinity, Math.max(nowMs, event.startMs - lead));
    }
  }
  return { trigger: t, nextMs, last: last && (describe ? describe(last) : { ...runActivity(last), retry: false }), missed: history.reduce((n, r) => n + runActivity(r).missed, 0) };
}
