// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Coding an der Aufgabe (28.12.2026): „Start coding“ und die Sitzungen, die an ihr arbeiten, mit ihren offenen Fragen.
// Der Knopf steht, wo er gebraucht wird: das Projekt der Aufgabe hat einen Code-Ordner, oder „Erweitert“ ist an.
import { isRunFinished, type CodingTaskRun } from "@based/brain";
import { circleOf, StatusCircle } from "@based/ui";
import { BasedButton } from "@based/ui/astryx";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { useCodingTask } from "../coding/work.js";
import { useMayAssign } from "../components/AssignSource.js";
import { useNow } from "../home/hooks.js";
import { appearanceStore } from "../appearance.js";
import { commandVisible } from "../shell/beta.js";
import type { RowActivityProps } from "../slots.js";
import { elapsed } from "../team/model.js";
import type { StoreClient } from "../worker/client.js";
import "./tasks.css";

// Die Verbindung zum Server der Sitzungen lädt erst, wenn an der Aufgabe eine läuft.
const Live = lazy(() => import("../coding/TaskSession.js").then((m) => ({ default: m.TaskSession })));

let client: StoreClient | undefined;
/** In pageParts.tsx: den Client bekannt machen (der Steckplatz bekommt nur die Zeile). */
export function connectTaskCoding(c: StoreClient) { client = c; }

const LINE: Record<string, string> = { running: "is working", needsYou: "waits for you", done: "added its result", failed: "stopped with an error", cancelled: "ended without a result" };
const SHOWN = 3;

export function TaskCoding({ rowID, readOnly, drawn }: RowActivityProps) {
  const may = useMayAssign(client);
  const { agentDetails } = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get, appearanceStore.get);
  const task = useCodingTask(drawn || !commandVisible("coding") ? undefined : client, rowID);
  const now = useNow(30_000);
  if (!task) return null;
  const start = may && !readOnly && !task.closed && (agentDetails || !!task.project?.folder);
  if (!start && !task.runs.length) return null;
  const line = (r: CodingTaskRun) => `${r.who} ${LINE[r.status] ?? r.status}`;
  return (
    <section className="task-activity task-coding" aria-label="Coding" data-testid="task-coding">
      {task.runs.length ? <h3 className="t-label">Coding</h3> : null}
      {task.runs.length ? (
        <ul className="task-activity-list">
          {task.runs.slice(0, SHOWN).map((r) => (
            <li key={r.id} className="task-coding-run">
              <span className="task-coding-line">
                <StatusCircle state={circleOf(r.status)} />
                <span>{line(r)}</span>
                <span className="t-meta">{elapsed(now - r.startedAtMs)}</span>
                <span className="t-desc task-coding-folder" title={r.coding.folder}>{r.coding.folder}</span>
              </span>
              {may && !readOnly && client && !isRunFinished(r.status) ? <Suspense fallback={null}><Live client={client} run={r} /></Suspense> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {start ? <span><BasedButton label={task.runs.some((r) => !isRunFinished(r.status)) ? "Start another session" : "Start coding"} variant="secondary" onClick={() => { location.hash = "coding/task/" + encodeURIComponent(rowID); }} /></span> : null}
    </section>
  );
}
