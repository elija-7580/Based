// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { objectLink, type WorkspaceStore } from "@based/core";
import { HOME_DATA_NOTICE } from "../agents/foreignReads.js";
import { agentName, runActorName } from "../agents/squads.js";
import { AgentStore } from "../agents/store.js";
import { BRIEF_OVERDUE_DAYS, briefWindow, dayStart, HOME_DUE_LIMIT, homeDuePage } from "../home/brief.js";
import { dueItems, HOME_OPEN_LIMIT, openTasks } from "../home/due.js";
import { HOME_FINISHED_MAX, HOME_FINISHED_MS, homeList, type HomeItem } from "../home/list.js";
import { homeModel } from "../home/model.js";

const short = (s: string) => JSON.stringify(s.length > 160 ? s.slice(0, 159) + "…" : s);
const localTime = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
const localDate = (ms: number) => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, "0")).join("-");
};

/** The same workspace projection as Home, before device-local filtering. Never serialize a whole card or approval. */
export function dailyOverview(store: WorkspaceStore, nowMs: number): string {
  const { todayMs, fromMs } = briefWindow(nowMs);
  const due = dueItems(store, fromMs, dayStart(todayMs, 1) - 1, HOME_DUE_LIMIT + 1, [todayMs]);
  const { items, cutDays } = homeDuePage(due, todayMs);
  const open = openTasks(store, HOME_OPEN_LIMIT + 1);
  const snapshot = new AgentStore(store).snapshot();
  const approvals = snapshot.runs.flatMap(({ id, data: d }) => d.status === "needsYou" && d.approval
    ? [{ runID: id, callID: d.approval.callID, name: d.approval.name }] : []);
  const model = homeModel({ snapshot, approvals, nowMs, frame: "week" });
  const list = homeList({ nowMs, due: items, cutDays, open: open.slice(0, HOME_OPEN_LIMIT), model });
  const runs = new Map(snapshot.runs.map(r => [r.id, r.data]));
  const nameOf = (id: string) => agentName(id, snapshot.agents ?? []);
  const projects = new Map(snapshot.projects.map(p => [p.id, p.name]));
  const line = (item: HomeItem) => {
    const d = item.due;
    if (d) {
      const time = d.allDay ? "" : " " + localTime(d.dueMs);
      const when = d.undated ? "" : localDate(d.dueMs) + time + " ";
      return "- " + when + short(d.title) + " (" + short(d.databaseTitle) + ", row id: " + d.rowID + ")";
    }
    const run = item.runID ? runs.get(item.runID) : undefined;
    const agent = run && runActorName(run, nameOf);
    const project = item.projectID && projects.get(item.projectID);
    // Home maps cancelled runs to failed cards. Keep the actual outcome, and never quote tool request payloads.
    const card = item.card;
    const details = [
      card && (run?.status === "cancelled" ? "cancelled" : card.state) + " at " + localDate(item.atMs) + " " + localTime(item.atMs),
      card?.detail && run?.kind !== "request" && short(card.detail),
      card?.runID && objectLink({ type: "run", id: card.runID }),
      card?.pageID && objectLink({ type: "page", id: card.pageID }),
      item.needs?.kind === "approval" && "approval for " + short(item.needs.tool),
      item.needs?.kind === "stale" && "interrupted, no live approval",
      item.ring?.waitingFor && short(item.ring.waitingFor),
      agent && "agent: " + short(agent),
      project && "project: " + short(project),
      item.runID && "run id: " + item.runID,
      item.taskID && "request id: " + item.taskID,
      run && run.taskRowID && "row id: " + run.taskRowID,
    ].filter(Boolean);
    return "- " + short(item.title) + " (" + details.join(", ") + ")";
  };
  const out = [
    HOME_DATA_NOTICE,
    "Daily Home · " + localDate(todayMs) + " (" + Intl.DateTimeFormat().resolvedOptions().timeZone + "). Overdue covers " + BRIEF_OVERDUE_DAYS + " days.",
    "Workspace tasks and agent activity before local filters. Page checkboxes, live mail and calendars are not included. Verify mail_list, workspace_calendar_find and calendar_events separately when available.",
  ];
  for (const group of list.groups) {
    const more = group.cut?.length || (group.id === "open" && open.length > HOME_OPEN_LIMIT);
    const visible = group.items.slice(0, 10);
    out.push("## " + group.label + " (" + group.items.length + (more ? "+" : "") + ")");
    if (group.id === "finished") {
      out.push(`Home shows the newest ${HOME_FINISHED_MAX} in the last ${HOME_FINISHED_MS / 3_600_000} hours. Check the linked task separately before calling it done.`);
    }
    out.push(...visible.map(line));
    if (visible.length < group.items.length || more) out.push("- … more in Based");
  }
  if (!list.items.length) out.push("No matching tasks or agent activity in this view.");
  return out.join("\n");
}
