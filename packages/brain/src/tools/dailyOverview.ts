// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { objectLink, type WorkspaceStore } from "@based/core";
import { HOME_DATA_NOTICE } from "../agents/foreignReads.js";
import { agentName, runActorName } from "../agents/squads.js";
import { AgentStore } from "../agents/store.js";
import { BRIEF_OVERDUE_DAYS, briefWindow, dayStart, homeDuePage } from "../home/brief.js";
import { HOME_OPEN_LIMIT } from "../home/due.js";
import { HOME_FINISHED_MAX, HOME_FINISHED_MS, homeList, type HomeItem } from "../home/list.js";
import { homeModel } from "../home/model.js";
import { personalPriorities, taskSourceLink, type TaskSource } from "../home/priorities.js";
import { briefingChanges, workspaceSources, type BriefingAccess, type BriefingCursor, type BriefingSource } from "../home/sources.js";
import { commitmentLines, commitmentStates, followReminders, reminderLines } from "../memory/commitments.js";
import { unclear } from "../memory/commitmentScope.js";

const short = (s: string) => JSON.stringify(s.length > 160 ? s.slice(0, 159) + "…" : s);
const localDate = (ms: number) => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, "0")).join("-");
};
const stamp = (ms?: number) => ms !== undefined && Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : "unknown";

interface DailyOptions extends BriefingAccess {
  previous?: readonly BriefingCursor[];
  sources?: readonly BriefingSource[];
  /** The caller already checked all scope and connection rules. Do not fetch a second time. */
  prepared?: readonly BriefingSource[];
  includeOlder?: boolean;
}

/** The same workspace projection as Home, before device-local filtering. Never serialize a whole card or approval. */
export function dailyOverview(store: WorkspaceStore, nowMs: number, options: DailyOptions = {}): string {
  const { todayMs } = briefWindow(nowMs);
  const snapshot = new AgentStore(store, () => nowMs).snapshot();
  const previous = options.previous ?? [];
  const available = (kind: string) => (options.prepared ?? options.sources)?.some(s => s.source === kind) ?? false;
  const access = {
    github: options.github ?? available("github"), notion: options.notion ?? available("notion"),
    mail: options.mail ?? available("mail"), conversation: options.conversation ?? available("chat"), agent: options.agent !== false,
    page: options.page === true,
  };
  const priorities = options.priorities ?? personalPriorities(store, snapshot, nowMs, undefined, options.includeOlder, access);
  const { open } = priorities;
  const { items, cutDays } = homeDuePage(priorities.due.filter(d => d.dueMs < dayStart(todayMs, 1)), todayMs);
  const sources = options.prepared ?? [...workspaceSources(store, nowMs, previous, snapshot, { ...options, priorities }), ...(options.sources ?? [])];
  // Only live thread IDs can be opened directly. An older opaque reference is resolved from the task in Based.
  const mailLinks = new Map(sources.filter(s => s.source === "mail").flatMap(s => s.items.map(i => [i.id, i.href] as const)));
  const evidence = (source: TaskSource) => {
    const ref = source.kind === "mail" ? mailLinks.get(source.id) ?? "Open the original mail from the task" : taskSourceLink(source);
    return ref + (source.label ? " " + short(source.label) : "");
  };
  const { changes } = briefingChanges(sources, previous);
  const approvals = snapshot.runs.flatMap(({ id, data: d }) => d.status === "needsYou" && d.approval
    ? [{ runID: id, callID: d.approval.callID, name: d.approval.name }] : []);
  const model = homeModel({ snapshot, approvals, nowMs, frame: "week" });
  // Only the interactive Home preview is capped. Never truncate the sources used to acknowledge a briefing.
  const preview = access.agent && !options.prepared && !options.sources && !options.previous && !options.includeOlder;
  const list = homeList({ nowMs, due: items, cutDays, open: open.slice(0, HOME_OPEN_LIMIT), model: preview ? model : { ...model, done: [] } });
  const runs = new Map(snapshot.runs.map(r => [r.id, r.data]));
  const nameOf = (id: string) => agentName(id, snapshot.agents ?? []);
  const projects = new Map(snapshot.projects.map(p => [p.id, p.name]));
  const line = (item: HomeItem) => {
    const d = item.due;
    if (d) {
      const time = d.allDay ? "" : " " + new Date(d.dueMs).toTimeString().slice(0, 5);
      const when = d.undated ? "" : localDate(d.dueMs) + time + " ";
      const priority = d.priority;
      const why = priority ? [short(priority.reason), short(priority.next), ...priority.sources.map(evidence)] : [];
      return "- " + when + short(d.title) + " (" + [short(d.databaseTitle), "row id: " + d.rowID,
        objectLink({ type: "page", id: d.rowID }), ...why].join(", ") + ")";
    }
    const run = item.runID ? runs.get(item.runID) : undefined;
    const agent = run && runActorName(run, nameOf);
    const project = item.projectID && projects.get(item.projectID);
    const card = item.card;
    const details = [
      card && (run?.status === "cancelled" ? "cancelled" : card.state) + " at " + stamp(item.atMs),
      card?.detail && run && run.kind !== "request" && short(card.detail),
      card?.pageID && objectLink({ type: "page", id: card.pageID }),
      item.needs?.kind === "approval" && "approval for " + short(item.needs.tool),
      item.needs?.kind === "stale" && "interrupted, no live approval",
      item.ring?.waitingFor && short(item.ring.waitingFor),
      agent && "agent: " + short(agent),
      project && "project: " + short(project),
      item.runID && "run id: " + item.runID + " " + objectLink({ type: "run", id: item.runID }),
      item.taskID && "request id: " + item.taskID,
      run && run.taskRowID && "row id: " + run.taskRowID,
    ].filter(Boolean);
    return "- " + short(item.title) + " (" + details.join(", ") + ")";
  };
  const out = [
    HOME_DATA_NOTICE,
    "Daily Home · " + localDate(todayMs) + " (" + Intl.DateTimeFormat().resolvedOptions().timeZone + "). " +
      (options.includeOlder ? "Older work included." : "Overdue covers " + BRIEF_OVERDUE_DAYS + " days plus linked commitments. Use include_older for earlier tasks."),
    "Page checkboxes and local filters are excluded. Check only permitted sources. A finished run does not close its task.",
  ];
  if (!sources.some(s => s.source === "calendar" && s.account !== "workspace" && !s.gap))
    out.push("Connected calendar availability unknown. Check workspace_calendar_find, calendar_events and calendar_find where permitted.");
  if (!available("mail")) {
    const from = Math.min(nowMs - 86_400_000, ...previous.filter(c => c.source === "mail").map(c => c.gapFromMs ?? c.fetchedMs ?? nowMs));
    out.push("Mail unchecked. Use mail_list with query after:" + stamp(from).slice(0, 10) +
      " UTC without unread or folder filters across permitted accounts. Check custom folders separately and include sent replies.");
  }
  for (const s of changes) {
    const last = previous.find(c => c.source === s.source && c.account === s.account);
    const fetched = s.fetchedMs ?? (s.gap ? last?.fetchedMs : s.toMs);
    out.push([short(s.label ?? s.source), stamp(s.fromMs) + " to " + stamp(s.toMs), "last fetched " + stamp(fetched),
      "last shown " + stamp(last?.shownMs), ...(s.gap ? ["Gap " + short(s.gap)] : [])].join(" · "));
  }
  const messages = !!(access.mail || access.conversation);
  const decisions = messages ? commitmentStates(store, sources, nowMs) : [];
  const reminders = messages ? [] : (followReminders(store, nowMs) ?? []).filter(r => r.due);
  out.push(...commitmentLines(decisions), ...reminderLines(reminders));
  // A task whose own date has come too appears once, in the line above.
  const shownRows = new Set([
    ...decisions.filter(s => s.conflict || s.followUp?.status === "due" || s.followUp?.status === "unknown").map(s => s.taskRowID),
    ...reminders.map(r => r.taskRowID),
  ]);
  for (const group of list.groups) {
    const more = group.cut?.length || (group.id === "open" && open.length > HOME_OPEN_LIMIT);
    const remaining = group.items.filter(it => !it.due || !shownRows.has(it.due.rowID));
    if (!remaining.length && !more) continue;
    const visible = remaining.slice(0, 10);
    for (const it of visible) if (it.due) shownRows.add(it.due.rowID);
    out.push("## " + group.label + " (" + remaining.length + (more ? "+" : "") + ")", ...visible.map(line));
    if (group.id === "finished") {
      out.push(`Home shows the newest ${HOME_FINISHED_MAX} in the last ${HOME_FINISHED_MS / 3_600_000} hours. Check the linked task separately before calling it done.`);
    }
    if (visible.length < remaining.length || more) out.push("- … more in Based");
  }
  // The Home day list stops at midnight. Keep a linked promise visible after a decision moves it to a later day.
  const upcoming = priorities.due.filter(d => d.dueMs >= dayStart(todayMs, 1) && d.priority?.sources.length && !shownRows.has(d.rowID));
  if (upcoming.length) {
    out.push("## Upcoming commitments (" + upcoming.length + ")");
    for (const d of upcoming) {
      shownRows.add(d.rowID);
      out.push("- " + localDate(d.dueMs) + " " + short(d.title) + " (row id: " + d.rowID + ", " +
        [objectLink({ type: "page", id: d.rowID }), ...d.priority!.sources.map(evidence)].join(", ") + ")");
    }
  }
  const progress = new Set<string>();
  const changedProjects = new Set(changes.filter(s => s.source === "project").flatMap(s => s.items.map(i => i.id)));
  const changedRuns = new Set(changes.filter(s => s.source === "agent").flatMap(s => s.items.map(i => i.id)));
  for (const p of priorities.projects) {
    const id = objectLink({ type: "project", id: p.projectID });
    const fresh = p.progressID === p.projectID ? changedProjects.has(p.projectID) : !!p.progressID && changedRuns.has(p.progressID);
    const updated = fresh && !(preview && list.items.some(it => it.kind === "finished" && it.runID === p.progressID)) && p.progress && p.progressID ? short(p.progress) + " " + objectLink({ type: p.progressID === p.projectID ? "project" : "run", id: p.progressID }) : "";
    if (updated && p.progressID) progress.add(p.progressID);
    out.push("- " + [short(p.name), p.neglected && "Neglected", p.goal && "Goal " + short(p.goal), updated,
      "Last activity " + stamp(p.lastMs), "Next " + short(p.next), id].filter(Boolean).join(" · "));
  }
  for (const source of changes) {
    if (preview && source.source === "agent") continue;
    if (source.source === "task" || source.source === "project") continue;
    const updates = source.items.filter(i => !progress.has(i.id) && !(i.taskRowID && shownRows.has(i.taskRowID) && source.source === "github"))
      .sort((a, b) => b.atMs - a.atMs || a.id.localeCompare(b.id));
    if (!updates.length) continue;
    out.push("## " + (source.source === "agent" ? "Finished" : short(source.label ?? source.source)) + " (" + updates.length + ")");
    for (const i of updates) {
      out.push("- " + [i.atMs && stamp(i.atMs), i.folder && short(i.folder), i.direction, short(i.title),
        i.detail && short(i.detail), i.taskRowID && "row id: " + i.taskRowID,
        unclear(i) && "linked to several people, projects or tasks, ask which one applies", JSON.stringify(i.href)].filter(Boolean).join(" · "));
    }
  }
  if (!list.items.length && !changes.some(s => s.items.length)) out.push("No matching tasks or agent activity in this view.");
  return out.join("\n");
}
