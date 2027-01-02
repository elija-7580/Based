// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Orte von Agents, Tasks und Calendar in der Spalte des Bereichs. Die Leiste füllt sie, nicht der Screen (Elijá 25.12.2026:
// „wenn ich auf Chat drücke, wechselt die komplette Ansicht“): So stehen sie bei Chat, einem Lauf und Projects
// an derselben Stelle weiter, auch solange der nächste Screen noch lädt.
import { useState, type ReactNode } from "react";
import { needsUser, type AgentSnapshot } from "@based/brain";
import { BasedNavRow } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import { isIssue } from "../tasks/issues.js";
import { MORE_TABS, TABS } from "../team/tabs.js";
import { AreaFamily, AreaPlace, AreaSidebar } from "./areaSidebar.js";
import type { Route } from "./router.js";
import { teamMoreOpen } from "./storage.js";

interface Props { snap: AgentSnapshot | undefined; route: Route; onNavigate: (r: Route) => void }

/**
 * Orte von Agents (Elijá 26.12.2026: „die Dinge sind nicht so nice vom Aufbau her“): oben Chat, dann was man täglich
 * braucht; Plans, Analytics und Runtimes hinter „More“. Offen bleibt „More“, wie man es verlassen hat, und geht
 * von selbst auf, wenn man an einen dieser Orte kommt. Die Zeile bleibt dabei stehen: nichts rückt. In Chat und jedem Reiter stehen die Zeilen gleich.
 */
export function TeamPlaces({ snap, route, onNavigate, lead }: Props & { /** Chat, über den Reitern. */ lead?: ReactNode }) {
  // Eine Zahl steht nur, wo etwas auf einen wartet.
  const waiting = snap?.runs.filter((r) => r.data.status === "needsYou" && r.data.kind !== "chat" && r.data.kind !== "request" && r.data.loopGuard !== true).length ?? 0;
  const current = route.name === "agent" ? "runs" : route.name !== "team" ? undefined : route.plan ? "plans" : TABS.find((t) => t.id === route.tab)?.id ?? "agents";
  const [wanted, setWanted] = useState(teamMoreOpen.get);
  const inside = (!!current && MORE_TABS.includes(current));
  const place = current ?? route.name;
  const [folded, setFolded] = useState<string>();
  const open = inside ? folded !== place : wanted;
  const toggle = () => { teamMoreOpen.set(!open); setWanted(!open); setFolded(open ? place : undefined); };
  const row = (t: (typeof TABS)[number]) => (
    <BasedNavRow key={t.id} label={t.label} current={current === t.id} onClick={() => onNavigate(t.id === "agents" ? { name: "team" } : { name: "team", tab: t.id })} testID={`team-tab-${t.id}`} {...(t.id === "runs" ? { count: waiting } : {})} />
  );
  return (
    <AreaSidebar label="Agents" sub={<>
      {lead}
      {TABS.filter((t) => !MORE_TABS.includes(t.id)).map(row)}
      <BasedNavRow label={open ? "Less" : "More"} expanded={open} end={<Icon name="chevron" size={16} />} onClick={toggle} testID="team-more" />
      {open ? TABS.filter((t) => MORE_TABS.includes(t.id)).map(row) : null}
    </>} />
  );
}

export function TasksPlaces({ snap, route, onNavigate, ai }: Props & { ai: boolean }) {
  const tasks = snap?.tasks ?? [];
  const issues = ai && tasks.some(isIssue);
  const at = route.name !== "tasks" ? undefined : route.request ? "requests" : route.at ?? "";
  const waiting = tasks.filter((t) => needsUser(t.data.state) && !isIssue(t)).length;
  const place = at === "requests" ? "Requests" : at === "issues" && issues ? "GitHub issues" : "Task list";
  return (<>
    {at === undefined ? null : <AreaPlace name={place} />}
    <AreaSidebar label="Tasks" sub={<>
      <BasedNavRow label="Task list" icon={<Icon name="tasks" size={16} />} current={at === "" || (at === "issues" && !issues)} onClick={() => onNavigate({ name: "tasks" })} testID="tasks-nav-tasks" />
      {issues ? <BasedNavRow label="GitHub issues" icon={<Icon name="branch" size={16} />} current={at === "issues"} onClick={() => onNavigate({ name: "tasks", at: "issues" })} testID="tasks-nav-issues" /> : null}
      {ai ? <BasedNavRow label="Requests" icon={<Icon name="inbox" size={16} />} count={waiting} current={at === "requests"} onClick={() => onNavigate({ name: "tasks", at: "requests" })} testID="tasks-nav-requests" /> : null}
    </>} />
  </>);
}

/** Orte von Calendar: in der Spalte und, wo sie fehlt, im Umschalter des Kopfs. Überall dieselben drei in derselben Folge. */
export const CALENDAR_PLACES: readonly { id: "calendar" | "meetings" | "voice"; label: string; icon: IconName; route: Route; testID: string }[] = [
  { id: "calendar", label: "Calendar", icon: "calendar", route: { name: "calendar" }, testID: "family-calendar" },
  { id: "meetings", label: "Meetings", icon: "phone", route: { name: "meetings" }, testID: "calls-view-meetings" },
  { id: "voice", label: "Voice notes", icon: "mic", route: { name: "calls", voice: true }, testID: "calls-view-voice" },
];
export const calendarPlace = (route: Route) =>
  route.name === "calendar" ? "calendar" : route.name === "meetings" ? "meetings" : route.name === "calls" ? (route.voice ? "voice" : "meetings") : undefined;

/**
 * Bis 26.12.2026 standen Meetings und Voice notes im Kalender unter den Kalendern und in ihrer eigenen Liste ganz oben:
 * wer hin und her wechselte, suchte sie jedes Mal neu. Jetzt stehen die drei immer zuoberst, der Rest der Spalte darunter.
 */
export function CalendarPlaces({ route, onNavigate }: Pick<Props, "route" | "onNavigate">) {
  const at = calendarPlace(route);
  return (
    <AreaFamily label="Calendar areas">
      {CALENDAR_PLACES.map((p) => <BasedNavRow key={p.id} label={p.label} icon={<Icon name={p.icon} size={16} />} current={at === p.id} onClick={() => onNavigate(p.route)} testID={p.testID} />)}
    </AreaFamily>
  );
}
