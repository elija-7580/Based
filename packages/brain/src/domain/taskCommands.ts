// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die ersten fachlichen Befehle (docs/architecture/domain-commands.md): task.assign, task.complete, task.reopen,
// task.changeStatus, task.addComment, task.get, task.list. Jeder ruft die bestehende Logik auf – Zuweisung über
// `assignTask` (taskAssignment.ts), Kommentare über `addTaskComment` (taskComments.ts), Status über `setValue` wie die
// Ansichten. Eine Status-Änderung wirkt deshalb genauso wie in der Tabelle: TaskRowAgents sieht sie (Workflow-Schritte,
// Feld-Zuweisung), weil sie als lokale Transaktion in den Store geht.
import { EMPTY, fixed, joined, said } from "../agents/brief.js";
import { z } from "zod";
import { pv, setValue, type Database, type PropertySchema } from "@based/core";
import { TASK_TYPE, type TaskData } from "../agents/task.js";
import { assignTask, resolveAssignee, type AssignTaskRejection } from "../agents/taskAssignment.js";
import { addTaskComment, COMMENT_TYPE } from "../agents/taskComments.js";
import { getRecord } from "../agents/records.js";
import { statusProperty, taskRowBrief, taskRowDatabase } from "../agents/taskRows.js";
import { defineCommand, fail, ok, type AnyCommand, type CommandContext, type CommandResult } from "./command.js";
import { getTask, listTasks, TaskIndex, type TaskList, type TaskPhase, type TaskView } from "./tasks.js";

const id = z.string().trim().min(1, "Missing id.").max(200);
const rowInput = z.strictObject({ taskID: id });

const notATask = () => fail<never>("not-a-task", "This task no longer exists.");

/** Zeile + Tracker + Status-Property, oder ein Fehler. */
function trackerRow(ctx: CommandContext, rowID: string): { ok: true; db: Database; status: PropertySchema; optionID?: string } | { ok: false; res: CommandResult<never> } {
  const row = ctx.store.blocks.get(rowID);
  const db = taskRowDatabase(ctx.store, row);
  if (!row || !db) return { ok: false, res: notATask() };
  const status = statusProperty(db);
  if (!status?.options?.length) return { ok: false, res: fail("no-status", "This task list has no status column.") };
  const v = row.values?.[status.id] as Record<string, { _0?: unknown }> | undefined;
  const cur = v?.status?._0 ?? v?.select?._0;
  return { ok: true, db, status, ...(typeof cur === "string" ? { optionID: cur } : {}) };
}

/** Option einer Status-Gruppe: bevorzugt der Name, sonst die erste der Gruppe. */
function optionIn(status: PropertySchema, group: number, prefer: RegExp): string | undefined {
  const ids = status.statusGroups?.[group]?.optionIDs ?? [];
  return ids.find((o) => prefer.test(status.options?.find((x) => x.id === o)?.name.trim() ?? "")) ?? ids[0];
}

const lastGroup = (s: PropertySchema) => (s.statusGroups?.length ?? 0) - 1;
const groupOf = (s: PropertySchema, optionID: string | undefined) => (optionID ? (s.statusGroups ?? []).findIndex((g) => g.optionIDs.includes(optionID)) : -1);

function setStatus(ctx: CommandContext, rowID: string, status: PropertySchema, optionID: string): CommandResult<TaskView> {
  setValue(ctx.store, rowID, status.id, pv("status", optionID));
  return ok(getTask(ctx.store, { kind: "row", id: rowID })!);
}

const current = (ctx: CommandContext, rowID: string) => ok(getTask(ctx.store, { kind: "row", id: rowID })!, false);

// MARK: Lesen

export const taskGet = defineCommand({
  name: "task.get",
  summary: "Read one task (tracker row) or request with its assignees, status and every run.",
  permission: "tasks.read", effect: "none", repeat: "safe",
  input: z.strictObject({ taskID: id, kind: z.enum(["row", "request", "assignment"]).default("row") }),
  run: (ctx, input) => {
    const t = getTask(ctx.store, { kind: input.kind, id: input.taskID });
    return t ? ok(t, false) : fail("not-found", input.kind === "row" ? "This task no longer exists." : "This request no longer exists.");
  },
});

const PHASES = ["open", "active", "waiting", "review", "done", "cancelled", "failed"] as const satisfies readonly TaskPhase[];

export const taskList = defineCommand({
  name: "task.list",
  summary: "List tasks and requests, most recently changed first. Filters: kinds, tracker, phases, assignee, project option.",
  permission: "tasks.read", effect: "none", repeat: "safe",
  input: z.strictObject({
    kinds: z.array(z.enum(["row", "request", "assignment"])).min(1).optional(),
    databaseID: id.optional(),
    phases: z.array(z.enum(PHASES)).min(1).optional(),
    assignee: z.string().trim().min(1).max(200).optional(),
    projectOptionID: id.optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  }),
  run: (ctx, input): CommandResult<TaskList> => {
    const q = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    return ok(listTasks(ctx.store, q, new TaskIndex(ctx.store)), false);
  },
});

// MARK: Status

export const taskComplete = defineCommand({
  name: "task.complete",
  summary: "Complete the task locally. For GitHub requests, closing the remote issue requires separate confirmation.",
  permission: "tasks.write", effect: "workspace", repeat: "idempotent",
  input: rowInput,
  run: (ctx, { taskID }) => {
    if (getRecord<TaskData>(ctx.store, TASK_TYPE, taskID)?.data.githubIssue) {
      if (ctx.actor.kind !== "user") return fail("forbidden", "Only the owner can complete a GitHub request.");
      const changed = ctx.agents.completeIssue(taskID);
      return ok(getTask(ctx.store, { kind: "request", id: taskID })!, changed);
    }
    const t = trackerRow(ctx, taskID);
    if (!t.ok) return t.res;
    const last = lastGroup(t.status);
    if (last < 1) return fail("no-status", "This status column has no closed group.");
    if (groupOf(t.status, t.optionID) === last) return current(ctx, taskID);
    const target = optionIn(t.status, last, /^(completed?|done|erledigt|fertig)$/i);
    return target ? setStatus(ctx, taskID, t.status, target) : fail("no-status", "This status column has no closed option.");
  },
});

export const taskReopen = defineCommand({
  name: "task.reopen",
  summary: "Open a closed task again (first open status). An open task stays as it is.",
  permission: "tasks.write", effect: "workspace", repeat: "idempotent",
  input: rowInput,
  run: (ctx, { taskID }) => {
    const t = trackerRow(ctx, taskID);
    if (!t.ok) return t.res;
    if (groupOf(t.status, t.optionID) !== lastGroup(t.status)) return current(ctx, taskID);
    const target = optionIn(t.status, 0, /^(not started|to ?do|offen)$/i);
    return target ? setStatus(ctx, taskID, t.status, target) : fail("no-status", "This status column has no open option.");
  },
});

export const taskChangeStatus = defineCommand({
  name: "task.changeStatus",
  summary: "Set the status of a task by option id or name (case-insensitive). Same status again changes nothing.",
  permission: "tasks.write", effect: "workspace", repeat: "idempotent",
  input: z.strictObject({ taskID: id, statusID: id.optional(), statusName: z.string().trim().min(1).max(200).optional() })
    .refine((x) => (x.statusID === undefined) !== (x.statusName === undefined), { message: "Give either statusID or statusName.", path: ["statusID"] }),
  run: (ctx, input) => {
    const t = trackerRow(ctx, input.taskID);
    if (!t.ok) return t.res;
    const opts = t.status.options ?? [];
    const target = input.statusID ? opts.find((o) => o.id === input.statusID) : opts.find((o) => o.name.trim().toLowerCase() === input.statusName!.toLowerCase());
    if (!target) return fail("unknown-status", "This status does not exist in this task list.", input.statusID ? "statusID" : "statusName");
    if (t.optionID === target.id) return current(ctx, input.taskID);
    return setStatus(ctx, input.taskID, t.status, target.id);
  },
});

// MARK: Zuweisen

export interface AssignValue {
  task: TaskView;
  /** Lauf, der jetzt für die Zuweisung steht (neu oder schon vorhanden). */
  runID: string;
  /** Es gab schon einen passenden Lauf; nichts Neues gestartet. */
  duplicate: boolean;
}

/**
 * Zuweisen wie über das Personen-Feld: dieselben Regeln (kein Titel, abgeschlossen, unbekannter Agent, doppelt),
 * derselbe Zuständiger-Wert am Lauf. Der Befehl schreibt die Person NICHT in die Zeile – wer das will (Web), setzt das
 * Feld, dann vergibt TaskRowAgents über denselben Befehl. So bleibt eine Quelle für „wer arbeitet daran“.
 */
export const taskAssign = defineCommand({
  name: "task.assign",
  summary: "Give a task to an agent or squad (`agent:<id>` / `squad:<id>`). Starts at most one run per task and assignee.",
  permission: "agents.assign", effect: "agentRun", repeat: "deduplicated",
  input: z.strictObject({ taskID: id, assignee: z.string().trim().min(1).max(200), note: z.string().trim().max(4000).optional() }),
  run: (ctx, input): CommandResult<AssignValue> => {
    if (getRecord<TaskData>(ctx.store, TASK_TYPE, input.taskID)?.data.githubIssue) {
      const agent = resolveAssignee(ctx.agents, input.assignee);
      if ("reason" in agent) return fail(agent.reason, "Unknown agent or squad.");
      try {
        const { run, duplicate } = ctx.agents.assignIssue(input.taskID, agent.to, input.note === undefined ? fixed`Review and propose a response.` : said(input.note));
        return ok({ task: getTask(ctx.store, { kind: "request", id: input.taskID })!, runID: run.id, duplicate }, !duplicate);
      } catch { return fail("task-closed", "Choose an open GitHub issue."); }
    }
    const r = assignTask(ctx.store, ctx.agents, {
      type: "assignTask", rowID: input.taskID, assignee: input.assignee, source: { kind: "field" },
      brief: ({ row, db }) => joined([taskRowBrief(ctx.store, row, db), input.note ? fixed`Note from whoever assigned it:\n${said(input.note)}` : EMPTY], "\n\n"),
    });
    if (r.status === "rejected") return fail(r.reason satisfies AssignTaskRejection, r.message, r.reason.endsWith("assignee") || r.reason.startsWith("unknown-") ? "assignee" : undefined);
    const task = getTask(ctx.store, { kind: "row", id: input.taskID })!;
    return ok({ task, runID: r.run.id, duplicate: r.status === "duplicate" }, r.status === "assigned");
  },
});

// MARK: Kommentar

export interface CommentValue {
  commentID: string;
  /** Läufe, die @Erwähnungen gestartet haben. */
  runIDs: string[];
  /** Erwähnungen wurden nicht ausgeführt, weil der Aufrufer keine Agenten starten darf. */
  mentionsSkipped: boolean;
}

/**
 * Kommentar an einer Aufgabe. @Erwähnungen starten Läufe nur, wenn der Aufrufer `agents.assign` hat – so kann ein
 * Agent mit bloßem Schreibrecht keinen anderen Agenten anstoßen (keine Kette ohne Menschen). Mit `commentID` ist der
 * Befehl wiederholbar: gibt es den Kommentar schon, kommt er unverändert zurück.
 */
export const taskAddComment = defineCommand({
  name: "task.addComment",
  summary: "Comment on a task. @mentions of agents or squads start runs when the caller may assign agents.",
  permission: "tasks.write", effect: "agentRun", repeat: "keyed",
  input: z.strictObject({ taskID: id, body: z.string().max(20_000), commentID: z.string().regex(/^[0-9A-Fa-f-]{36}$/, "commentID must be a UUID.").optional() }),
  run: (ctx, input): CommandResult<CommentValue> => {
    if (!input.body.trim()) return fail("empty", "Write a comment first.", "body");
    const row = ctx.store.blocks.get(input.taskID);
    if (!taskRowDatabase(ctx.store, row)) return notATask();
    const mayMention = ctx.permissions.has("agents.assign");
    if (input.commentID) {
      const existing = getRecord<{ rowID: string; runIDs?: string[] }>(ctx.store, COMMENT_TYPE, input.commentID);
      if (existing) {
        if (existing.data.rowID !== input.taskID) return fail("conflict", "This comment id belongs to another task.", "commentID");
        return ok({ commentID: existing.id, runIDs: existing.data.runIDs ?? [], mentionsSkipped: !mayMention }, false);
      }
      if (ctx.store.blocks.has(input.commentID)) return fail("conflict", "This id is already used.", "commentID");
    }
    const author = ctx.actor.kind === "agent" && ctx.actor.id ? `agent:${ctx.actor.id}` : "me";
    try {
      const r = addTaskComment(ctx.agents, input.taskID, input.body, input.commentID, { author, mentions: mayMention });
      return ok({ commentID: r.comment.id, runIDs: r.runs.map((x) => x.id), mentionsSkipped: !mayMention });
    } catch (e) {
      return fail("conflict", e instanceof Error ? e.message : String(e));
    }
  },
});

/** Alle Aufgaben-Befehle, für Adapter (MCP-Liste, ⌘K, CLI). */
export const TASK_COMMANDS = [taskGet, taskList, taskAssign, taskComplete, taskReopen, taskChangeStatus, taskAddComment] as readonly AnyCommand[];
