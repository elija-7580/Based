// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { projectHomeHidden, projectHomePins } from "../shell/storage.js";
import { useProjectOnlyRows } from "../tasks/personalIssues.js";
import { useMemo, useSyncExternalStore } from "react";
import type { AgentSnapshot } from "@based/brain";
import { dayText, HOME_GROUP_LABEL, type HomeList, type ProjectPriority } from "@based/brain/home";
import { markdownPlain } from "@based/core";
import { ProgressCircle } from "@based/ui";
import { BasedButton, BasedIconButton, BasedLinkRow } from "@based/ui/astryx";
import type { Route } from "../shell/router.js";
import { Icon } from "../icons.js";
import { projectFlow } from "./branches.js";
import type { ProjectsWork } from "./mapSteps.js";
import { HOME_PROJECTS } from "./projectOverview.js";
import "./activeProjects.css";

interface Props {
  snap: AgentSnapshot;
  list: HomeList;
  work?: ProjectsWork;
  priorities?: readonly ProjectPriority[] | undefined;
  onNavigate: (route: Route) => void;
  /** Das Projekt für die nächste Nachricht wählen; der Name selbst öffnet es (#705). */
  onAsk?: ((id: string) => void) | undefined;
}

/** Use the same project IDs, priority and tracker counts as Projects. A run is not an extra task. */
export function ActiveProjects({ snap, list, work, priorities, onNavigate, onAsk }: Props) {
  const hidden = useSyncExternalStore(projectHomeHidden.subscribe, projectHomeHidden.get);
  const pins = useSyncExternalStore(projectHomePins.subscribe, projectHomePins.get);
  const backlog = useProjectOnlyRows(snap);
  const rows = useMemo(() => {
    const active = new Set(snap.projects.filter(p => p.data.status === "active").map(p => p.id));
    const byProject = new Map(priorities?.map(p => [p.projectID, p]));
    const listed = new Map(list.items.flatMap(item => item.due ? [[item.due.rowID, item.group] as const] : []));
    return projectFlow(snap, list).flatMap(p => {
      if (!active.has(p.id) || hidden.includes(p.id)) return [];
      const step = p.steps.find(s => s.status !== "Result");
      const priority = byProject.get(p.id), tasks = work?.[p.id];
      const task = tasks?.open.find(row => !backlog.has(row.id) && (!priorities || priority?.taskRowID === row.id));
      if (!step && !task && !priority?.progress && !priority?.neglected && !pins.includes(p.id)) return [];
      const done = tasks?.doneIDs.length ?? 0, total = done + (tasks?.open.length ?? 0);
      const current = task && listed.get(task.id);
      const status = step?.status ?? (priority?.progress ? "Update"
        : priority?.neglected ? "Last active " + dayText(priority.lastMs, "dayYear")
        : task?.status ?? (current ? HOME_GROUP_LABEL[current] : task ? "Next" : "Pinned"));
      // Die Entscheidung selbst steht schon oben unter „Needs you“.
      const detail = step ? step.status === "Needs you" ? "" : step.detail : priority?.progress ?? (current ? priority?.goal
        : priority?.neglected ? priority.next : task?.title) ?? "";
      const rank = step ? p.priority : priority?.progress ? 3 : priority?.neglected ? 4 : 5;
      return [{ id: p.id, name: p.name, status, detail, done, total, rank }];
    }).sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)) || a.rank - b.rank);
  }, [snap, list, work, priorities, pins, hidden, backlog]);

  if (!rows.length) return null;
  return <section className="home-active-projects" aria-label="Active projects" data-testid="home-active-projects">
    <header>
      <h2 className="t-heading">Active projects</h2>
      {rows.length > HOME_PROJECTS && <BasedButton label="View all" ariaLabel="View all projects" variant="ghost" onClick={() => onNavigate({ name: "team", tab: "projects" })} />}
    </header>
    <ul>
      {rows.slice(0, HOME_PROJECTS).map(({ id, name, status, detail, done, total }) => <li key={id}>
        <BasedLinkRow label={name} icon={<ProgressCircle part={total ? done / total : 0} />}
          snippet={[status, markdownPlain(detail).trim()].filter(Boolean).join(" · ")}
          meta={total ? `${done} of ${total} done` : undefined}
          onClick={() => onNavigate({ name: "project", id })}
          action={onAsk && <BasedIconButton label={"Ask about " + name} tooltip="Ask about this project" icon={<Icon name="chat" size={16} />} onClick={() => onAsk(id)} />} />
      </li>)}
    </ul>
  </section>;
}
