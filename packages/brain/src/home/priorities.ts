// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import {
  calendarDayStart, dependencyProperty, isTaskTracker, isTrashed, objectLink, plainText, rowsOf, TASK_PRIORITIES,
  titleOf, valueCase, WORKSPACE_TASKS_DATABASE_ID, type WorkspaceStore,
} from "@based/core";
import { toMs } from "../agents/basics.js";
import { isConversationTurn, isProjectTurn } from "../agents/conversation.js";
import { issueURL } from "../agents/githubMirror.js";
import { getRecord, RUN_TYPE, type RunData } from "../agents/records.js";
import { resultLine } from "../agents/resultLine.js";
import type { AgentSnapshot } from "../agents/store.js";
import { githubIssueRowID } from "../agents/taskCreate.js";
import { objectLinks } from "../domain/links.js";
import { postLinks } from "../domain/postLinks.js";
import { resolveProjectLinks } from "../domain/projects.js";
import { BRIEF_DAYS, briefWindow, dayStart, HOME_DUE_LIMIT } from "./brief.js";
import { dueItems, dueRule, hiddenOnHome, openTaskList, openTasks, type DueItem } from "./due.js";

export { confirmDeadline } from "./confirmDeadline.js";

export interface TaskSource {
  kind: "mail" | "chat" | "notion" | "github" | "call" | "page" | "run";
  id: string;
  /** The main chat stores each turn as a run. Standalone chats have their own route. */
  turn?: boolean;
  /** When the evidence was linked, not the age of a mail message. */
  atMs: number;
  label?: string;
}

/** The mail address is an opaque reference. Only the server can resolve its original account. */
export function taskSourceLink({ kind, id, turn }: TaskSource): string {
  if (kind === "github") {
    const [repo, number] = id.split("#");
    return issueURL(repo!, Number(number));
  }
  return objectLink({ type: turn ? "run" : kind, id: kind === "notion" ? id.slice(7) : id });
}

export interface TaskPriority {
  sources: TaskSource[];
  reason: string;
  next: string;
  projectID?: string;
  rank: number;
}

export interface ProjectPriority {
  projectID: string;
  name: string;
  goal: string;
  lastMs: number;
  next: string;
  taskRowID?: string;
  progress?: string;
  progressID?: string;
  neglected: boolean;
}

export interface PersonalPriorities {
  due: DueItem[];
  open: DueItem[];
  projects: ProjectPriority[];
}

type SourceAccess = Partial<Record<"github" | "notion" | "agent" | "conversation" | "mail" | "page", boolean>>;

/** Links and GitHub mirror IDs are authoritative. Never merge titles or derive obligations from free text. */
function taskSources(store: WorkspaceStore, snapshot: AgentSnapshot, access: SourceAccess) {
  const sources = new Map<string, TaskSource[]>();
  function add(rowID: string, source: TaskSource) {
    if ((source.kind === "run" && access.agent === false) || (source.kind === "chat" && access.conversation === false)
      || (source.kind === "page" && access.page === false)) return;
    if ((source.kind === "notion" || source.kind === "mail" || source.kind === "github") && access[source.kind] === false) return;
    const list = sources.get(rowID) ?? [];
    if (!list.some(s => s.kind === source.kind && s.id === source.id)) list.push(source);
    sources.set(rowID, list);
  }
  for (const { id, data: { a, b, label } } of objectLinks(store)) {
    const [row, ref] = a.type === "task" || a.type === "row" ? [a, b] : [b, a];
    if (row.type !== "task" && row.type !== "row") continue;
    const atMs = toMs(store.blocks.get(id)!.createdAt);
    if (ref.type === "mail" || ref.type === "notion") {
      if (/^(mail|notion):[\da-f-]{36}$/i.test(ref.id) && ref.id.startsWith(ref.type + ":")) add(row.id, { kind: ref.type, id: ref.id, atMs });
    } else if (ref.type === "run") {
      const run = getRecord<RunData>(store, RUN_TYPE, ref.id);
      if (!run) continue;
      const change = typeof label === "string" && /^Deadline: (undated|\d{4}-\d{2}-\d{2}) → \d{4}-\d{2}-\d{2}$/.test(label);
      add(row.id, { ...(run.data.kind === "chat" ? { kind: "chat", turn: true } : { kind: "run" }), id: ref.id, atMs, ...(change ? { label } : {}) });
    } else if ((ref.type === "page" || ref.type === "call" || ref.type === "chat") && store.blocks.has(ref.id) && !isTrashed(store, ref.id)) {
      add(row.id, { kind: ref.type, id: ref.id, atMs });
    }
  }
  if (access.conversation !== false) for (const { id, data: r } of snapshot.runs) {
    if (!isConversationTurn(r) || r.foreign || r.projectID || !r.instructions?.includes("based://")) continue;
    for (const ref of postLinks(r.instructions).links) {
      if (ref.type === "task" || ref.type === "page" || ref.type === "row")
        add(ref.id, { kind: "chat", id, turn: true, atMs: toMs(r.startedAt) });
    }
  }
  for (const { data: { projectID, githubIssue: issue } } of snapshot.tasks) {
    if (!projectID || !issue || !/^[\w.-]+\/[\w.-]+$/.test(issue.repo) || !Number.isSafeInteger(issue.number)) continue;
    add(githubIssueRowID(projectID, issue.repo, issue.number), { kind: "github", id: issue.repo + "#" + issue.number, atMs: issue.updatedAt });
  }
  for (const list of sources.values()) list.sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));
  return sources;
}

/** Never use a title match as an identity. A device's explicit personal list can include a project issue. */
export function projectOnlyRows(snapshot: Pick<AgentSnapshot, "issueRows" | "tasks">, personal: readonly string[] = []) {
  const included = new Set(personal);
  const rows = snapshot.issueRows ?? snapshot.tasks.flatMap(({ id, data: { projectID, githubIssue: issue } }) =>
    projectID && issue ? [{ taskID: id, rowID: githubIssueRowID(projectID, issue.repo, issue.number), assigned: !!issue.assignedToAccount }] : []);
  return new Set(rows.filter(r => !r.assigned && !included.has(r.taskID)).map(r => r.rowID));
}

/**
 * Home and overview share one read-only projection of the workspace. Collect exclusions before
 * applying per-day caps. An explicit source keeps a commitment visible past the usual lookback.
 */
export function personalPriorities(store: WorkspaceStore, snapshot: AgentSnapshot, nowMs: number,
  exclude: ReadonlySet<string> = projectOnlyRows(snapshot), includeOlder = false, access: SourceAccess = {}): PersonalPriorities {
  const { fromMs, todayMs, toMs: endMs } = briefWindow(nowMs);
  const sources = taskSources(store, snapshot, access);
  const skip = new Set(exclude);
  if (access.github === false) {
    for (const { rowID } of snapshot.issueRows ?? []) skip.add(rowID);
    for (const { data: { projectID, githubIssue: issue } } of snapshot.tasks) {
      if (projectID && issue) skip.add(githubIssueRowID(projectID, issue.repo, issue.number));
    }
  }
  const links = resolveProjectLinks(store, snapshot.projects);
  const byID = new Map(snapshot.projects.map(p => [p.id, p]));
  const projectOf = new Map<string, string>(), rankOf = new Map<string, number>();
  const blockers = new Map<string, string>();
  const keepOlder = new Set(sources.keys()), extra: string[] = [];
  const last = new Map<string, number>();
  const changed = (id: string, at: number) => {
    if (at <= nowMs) last.set(id, Math.max(at, last.get(id) ?? 0));
  };
  for (const db of store.databases.values()) {
    if (hiddenOnHome(store, db) || !store.blocks.has(db.blockID) || isTrashed(store, db.blockID)) continue;
    const tracker = isTaskTracker(store.blocks.get(db.blockID));
    const assignee = db.properties.find(p => p.type === "person" && /^(assignees?|owner|zuständig)$/i.test(p.name.trim()));
    if (!tracker && (!assignee || !dueRule(db))) continue;
    const project = db.properties.find(p => p.type === "select" && /^(project|projekt)$/i.test(p.name.trim()));
    const priority = db.properties.find(p => p.type === "select" && /^(priority|priorität)$/i.test(p.name.trim()));
    const dependency = dependencyProperty(db), rule = dueRule(db);
    for (const row of rowsOf(store, db.id)) {
      if (row.props?.isTemplate || skip.has(row.id)) continue;
      const people = assignee && valueCase(row.values?.[assignee.id]);
      if (people?.[0] === "person" && Array.isArray(people[1]) && people[1].length) {
        if (people[1].some(v => v === "me" || v === store.userID || v === store.workspace.ownerID)) keepOlder.add(row.id);
        else if (!people[1].some(v => /^(agent|squad):/.test(v))) { skip.add(row.id); continue; }
      }
      if (!tracker) continue;
      // Other trackers contribute undated work only when linked or explicitly assigned to this person.
      if (db.id !== WORKSPACE_TASKS_DATABASE_ID && keepOlder.has(row.id)) extra.push(row.id);
      const option = project && valueCase(row.values?.[project.id]);
      const id = option?.[0] === "select" && typeof option[1] === "string" && links.projectOf(db.id, option[1]);
      if (id) {
        projectOf.set(row.id, id);
        changed(id, toMs(row.updatedAt));
      }
      const value = priority && valueCase(row.values?.[priority.id]);
      const name = value?.[0] === "select" && priority?.options?.find(o => o.id === value[1])?.name;
      const rank = TASK_PRIORITIES.findIndex(p => p.name === name);
      if (rank >= 0) rankOf.set(row.id, rank);
      const deps = dependency && valueCase(row.values?.[dependency.id]);
      if (rule && deps?.[0] === "relation" && Array.isArray(deps[1])) {
        const blocker = deps[1].find(id => {
          const b = typeof id === "string" && store.blocks.get(id);
          return b && b.parent === row.parent && b.id !== row.id && !b.props?.isTemplate && b.trashedAt === undefined && !rule.isDone(b);
        });
        if (blocker) blockers.set(row.id, blocker);
      }
    }
  }

  const cuts = Array.from({ length: BRIEF_DAYS }, (_, i) => dayStart(nowMs, i));
  // Apply priority before day limits. Urgent work and linked commitments precede a fresh import.
  const compare = (a: string, b: string) => (rankOf.get(a) ?? 2) - (rankOf.get(b) ?? 2)
    || Number(sources.has(b)) - Number(sources.has(a));
  const due = dueItems(store, includeOlder ? -Infinity : fromMs, endMs, HOME_DUE_LIMIT + 1, cuts, skip, { keepOlder, compare });
  const open = openTasks(store, Infinity, skip);
  if (extra.length) for (const item of openTaskList(store, extra, Infinity)) if (item.undated) open.push(item);
  open.sort((a, b) => compare(a.rowID, b.rowID));
  const first = new Map<string, DueItem>();
  for (const task of [...due, ...open]) {
    const projectID = projectOf.get(task.rowID), project = projectID && byID.get(projectID);
    const evidence = sources.get(task.rowID) ?? [];
    const rank = rankOf.get(task.rowID);
    const when = task.undated ? "No date" : task.dueMs < todayMs ? "Overdue" : task.dueMs < cuts[1]! ? "Due today" : "Due this week";
    const reason = [when, rank !== undefined && TASK_PRIORITIES[rank]?.name, project && project.name,
      project && project.data.status === "active" && project.data.goal].filter(Boolean).join(" · ");
    const blocker = blockers.get(task.rowID);
    const next = project && project.data.status === "paused" ? "Project paused" :
      blocker ? skip.has(blocker) ? "Check the blocking task" : "First resolve “" + titleOf(store, blocker) + "”" :
      task.undated ? "Choose a date or start the task" :
      task.dueMs < todayMs ? "Review the deadline or finish the task" : "Finish the task";
    task.priority = { sources: evidence, reason, next, rank: rank ?? 2, ...(projectID ? { projectID } : {}) };
    if (projectID && !first.has(projectID)) first.set(projectID, task);
  }

  const updates = new Map<string, { at: number; text: string; id: string }>();
  const update = (id: string, at: number, text: string, source: string) => {
    changed(id, at);
    if (text && at >= dayStart(nowMs, -7) && at <= nowMs && at > (updates.get(id)?.at ?? 0))
      updates.set(id, { at, text, id: source });
  };
  if (access.agent !== false) for (const { id, data: r } of snapshot.runs) {
    if (!r.projectID || r.kind === "chat" || isProjectTurn(r) || r.quiet || (r.taskRowID && skip.has(r.taskRowID))) continue;
    const at = toMs(r.endedAt ?? r.startedAt);
    update(r.projectID, at, r.status === "done" ? resultLine(r.result) : "", id);
  }
  if (access.github !== false) for (const { data: t } of snapshot.tasks) {
    if (!t.projectID || !t.githubIssue) continue;
    for (const pull of t.githubIssue.pulls ?? []) {
      if (pull.state === "merged") update(t.projectID, pull.updatedAt, "Merged #" + pull.number + " · " + pull.title, t.projectID);
    }
  }
  const projects: ProjectPriority[] = [];
  for (const { id, name, data, updatedAt } of snapshot.projects) {
    if (data.status !== "active") continue;
    changed(id, toMs(updatedAt));
    // AgentStore.projectUpdate appends a dated paragraph. Only read the project's own page with page access.
    if (access.page && access.agent !== false && data.pageID && !isTrashed(store, data.pageID)) {
      for (const child of store.children("b:" + data.pageID)) {
        const block = store.blocks.get(child);
        if (!block || block.type !== "text" || block.trashedAt !== undefined) continue;
        const at = toMs(block.updatedAt);
        changed(id, at);
        if (at < dayStart(nowMs, -7) || at > nowMs || at <= (updates.get(id)?.at ?? 0)) continue;
        const text = /^\d{4}-\d{2}-\d{2} · (.+)/.exec(plainText(block.text))?.[1];
        if (text) update(id, at, resultLine(text), id);
      }
    }
    const milestones = Array.isArray(data.milestones) ? data.milestones : [];
    for (const m of milestones) if (m?.doneAt !== undefined) update(id, m.doneAt, "Completed · " + m.name, id);
    const upcoming = milestones.filter(m => m && m.doneAt === undefined && calendarDayStart(m.day) !== undefined)
      .sort((a, b) => a.day.localeCompare(b.day))[0];
    const goal = data.goal?.trim() ?? "", lastMs = last.get(id) ?? toMs(data.createdAt);
    const task = first.get(id), progress = updates.get(id);
    const neglected = !!(goal || task || upcoming) && lastMs <= dayStart(todayMs, -7);
    if (!progress && !task && !upcoming && !goal) continue;
    const next = task?.title ?? (upcoming ? upcoming.name + " · " + upcoming.day : goal ? "Review the next step for " + goal : "Review the project update");
    projects.push({ projectID: id, name, goal, lastMs, next, neglected, ...(task ? { taskRowID: task.rowID } : {}),
      ...(progress ? { progress: progress.text, progressID: progress.id } : {}) });
  }
  projects.sort((a, b) => Number(b.neglected) - Number(a.neglected)
    || (first.get(a.projectID)?.dueMs || Infinity) - (first.get(b.projectID)?.dueMs || Infinity)
    || (a.neglected ? a.lastMs - b.lastMs : b.lastMs - a.lastMs) || a.projectID.localeCompare(b.projectID));
  return { due, open, projects };
}
