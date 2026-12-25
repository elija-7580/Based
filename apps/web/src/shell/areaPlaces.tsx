// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Orte von Agents und Tasks in der Spalte des Bereichs. Die Leiste füllt sie, nicht der Screen (Elijá 25.12.2026:
// „wenn ich auf Chat drücke, wechselt die komplette Ansicht“): So stehen sie bei Chat, Coding, einem Lauf und Projects
// an derselben Stelle weiter, auch solange der nächste Screen noch lädt.
import { useMemo } from "react";
import { needsUser, type AgentSnapshot } from "@based/brain";
import { BasedNavRow } from "@based/ui/astryx";
import { useNow } from "../home/hooks.js";
import { isIssue, openIssues } from "../tasks/issues.js";
import { agentRows, openRunCount, squadRows } from "../team/model.js";
import { TABS, type Tab } from "../team/tabs.js";
import { AreaSidebar } from "./areaSidebar.js";
import type { Route } from "./router.js";

interface Props { snap: AgentSnapshot | undefined; route: Route; onNavigate: (r: Route) => void }

export function TeamPlaces({ snap, route, onNavigate }: Props) {
  const now = useNow(60_000);
  const counts = useMemo<Partial<Record<Tab, number>>>(() => (snap ? {
    agents: agentRows(snap, now).length,
    squads: squadRows(snap).length,
    routines: snap.schedules.length,
    plans: snap.plans?.length ?? 0,
    runs: openRunCount(snap),
  } : {}), [snap, now]);
  const current = route.name === "agent" ? "runs" : route.name !== "team" ? undefined : route.plan ? "plans" : TABS.find((t) => t.id === route.tab)?.id ?? "agents";
  return (
    <AreaSidebar label="Agents" sub={TABS.map((t) => (
      <BasedNavRow key={t.id} label={t.label} current={current === t.id} onClick={() => onNavigate(t.id === "agents" ? { name: "team" } : { name: "team", tab: t.id })} testID={`team-tab-${t.id}`}
        {...(counts[t.id] !== undefined ? { count: counts[t.id]! } : {})} />
    ))} />
  );
}

export function TasksPlaces({ snap, route, onNavigate, ai }: Props & { ai: boolean }) {
  const tasks = snap?.tasks ?? [];
  const issues = ai && tasks.some(isIssue);
  const at = route.name !== "tasks" ? undefined : route.request ? "requests" : route.at ?? "";
  const waiting = tasks.filter((t) => needsUser(t.data.state) && !isIssue(t)).length;
  return (
    <AreaSidebar label="Tasks" sub={<>
      <BasedNavRow label="Task list" current={at === "" || (at === "issues" && !issues)} onClick={() => onNavigate({ name: "tasks" })} testID="tasks-nav-tasks" />
      {issues ? <BasedNavRow label="GitHub issues" count={openIssues(tasks)} current={at === "issues"} onClick={() => onNavigate({ name: "tasks", at: "issues" })} testID="tasks-nav-issues" /> : null}
      {ai ? <BasedNavRow label="Requests" count={waiting} current={at === "requests"} onClick={() => onNavigate({ name: "tasks", at: "requests" })} testID="tasks-nav-requests" /> : null}
    </>} />
  );
}
