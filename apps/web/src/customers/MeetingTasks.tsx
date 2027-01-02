// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { domain } from "@based/brain";
import { BasedButton, useBasedShowMore } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { setJump } from "../calls/jump.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { Icon } from "../icons.js";
import { readDeadline } from "../shell/readDeadline.js";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { RowLink } from "./parts.js";

/** The same verified commitments offered in Mail after choosing a single recipient. */
export function MeetingTasks({ client, state, personID, email, onNavigate }: {
  client: StoreClient; state: ShellState; personID: string; email: string; onNavigate: (r: Route) => void;
}) {
  const [tasks, setTasks] = useState<domain.OpenCallTask[]>([]);
  const { failed, setFailed, retry, attempt } = useRetry();
  const [refresh, refreshNow] = useState(0);
  useEffect(() => {
    const changed = () => refreshNow((n) => n + 1);
    window.addEventListener("based:relations-changed", changed);
    return () => window.removeEventListener("based:relations-changed", changed);
  }, []);
  useEffect(() => {
    let live = true;
    void readDeadline(client.agents<domain.OpenCallTask[]>({ op: "callTasks", email })).then((rows) => {
      if (!live) return;
      setFailed(false);
      setTasks(rows.filter((r) => r.personID === personID));
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, email, personID, state.titles, state.outline, refresh, attempt, setFailed]);
  const { shown, toggle } = useBasedShowMore(tasks, 4, "tasks");
  if (failed) return <LoadProblem what="meeting tasks" retry={retry} />;
  if (!shown.length) return null;
  return (
    <section className="cust-section cust-list" aria-label="Open meeting tasks" data-testid="customer-meeting-tasks">
      <h2 className="t-section">Open meeting tasks</h2>
      <ul className="group">
        {shown.map((task) => (
          <li key={task.taskID} className="cust-pair">
            <RowLink to={{ name: "page", id: task.taskID }} onNavigate={onNavigate} label={task.title}>
              <Icon name="tasks" />
              <p className="grow cust-text">
                <strong title={task.title}>{task.title}</strong>
                <small className="t-desc" title={task.source}>{task.source}</small>
              </p>
            </RowLink>
            <span className="cust-quiet"><BasedButton label="View source" variant="ghost" ariaLabel={`View source for ${task.title}`}
              onClick={() => { setJump(task.callID, { taskID: task.taskID, sourceExpected: true }); onNavigate({ name: "call", id: task.callID }); }} /></span>
          </li>
        ))}
      </ul>
      {toggle}
    </section>
  );
}
