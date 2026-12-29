// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { projectHomeHidden, projectHomePins } from "../shell/storage.js";
import { useProjectOnlyRows } from "../tasks/personalIssues.js";
import { useMemo, useSyncExternalStore } from "react";
import type { AgentSnapshot } from "@based/brain";
import type { HomeList } from "@based/brain/home";
import { markdownPlain } from "@based/core";
import { ProgressCircle } from "@based/ui";
import { BasedButton, BasedLinkRow } from "@based/ui/astryx";
import type { Route } from "../shell/router.js";
import { projectFlow } from "./branches.js";
import type { ProjectsWork } from "./mapSteps.js";
import "./activeProjects.css";

const LIMIT = 3;

interface Props {
  snap: AgentSnapshot;
  list: HomeList;
  work?: ProjectsWork;
  onNavigate: (route: Route) => void;
}

/** Use the same project IDs, priority and tracker counts as Projects. A run is not an extra task. */
export function ActiveProjects({ snap, list, work, onNavigate }: Props) {
  const hidden = useSyncExternalStore(projectHomeHidden.subscribe, projectHomeHidden.get);
  const pins = useSyncExternalStore(projectHomePins.subscribe, projectHomePins.get);
  const backlog = useProjectOnlyRows(snap);
  const rows = useMemo(() => {
    const active = new Set(snap.projects.filter(p => p.data.status === "active").map(p => p.id));
    return projectFlow(snap, list).flatMap(p => {
      if (!active.has(p.id) || hidden.includes(p.id)) return [];
      const step = p.steps.find(s => s.status !== "Result");
      const tasks = work?.[p.id], task = tasks?.open.find(row => !backlog.has(row.id));
      if (!step && !task && !pins.includes(p.id)) return [];
      const done = tasks?.doneIDs.length ?? 0, total = done + (tasks?.open.length ?? 0);
      const status = step?.status ?? task?.status ?? (task ? "Next" : "Pinned");
      return [{ id: p.id, name: p.name, status, detail: step?.detail ?? task?.title ?? "", done, total }];
    }).sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id))).slice(0, LIMIT);
  }, [snap, list, work, pins, hidden, backlog]);

  if (!rows.length) return null;
  return <section className="home-active-projects" aria-label="Active projects" data-testid="home-active-projects">
    <header>
      <h2 className="t-heading">Active projects</h2>
      <BasedButton label="View all" ariaLabel="View all projects" variant="ghost" onClick={() => onNavigate({ name: "team", tab: "projects" })} />
    </header>
    <ul>
      {rows.map(({ id, name, status, detail, done, total }) => <li key={id}>
        <BasedLinkRow label={name} icon={<ProgressCircle part={total ? done / total : 0} />}
          snippet={[status, markdownPlain(detail).trim()].filter(Boolean).join(" · ")}
          meta={total ? `${done} of ${total} done` : undefined}
          onClick={() => onNavigate({ name: "project", id })} />
      </li>)}
    </ul>
  </section>;
}
