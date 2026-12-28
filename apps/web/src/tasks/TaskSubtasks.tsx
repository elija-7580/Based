// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unteraufgaben in einer Aufgabe (Elija 11.12.2026, Tasks wie bei Macro): Liste der Zeilen aus „Sub-tasks“ mit
// Fortschritt, Öffnen per Klick und ein Feld für eine neue Unteraufgabe (Enter legt an). Gerechnet wird im Worker
// (brain agents/taskSubtasks.ts); im Peek und auf der ganzen Seite über den Steckplatz RowActivity.
import { StatusCircle } from "@based/ui";
import type { SubtaskItem } from "@based/brain";
import "./tasks.css";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoadProblem } from "../components/LoadProblem.js";
import { useKeptDraft } from "../shell/useKeptDraft.js";
import { nativeRows, useNativePart } from "../mobile/nativeScreens.js";
import type { RowActivityProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";

let client: StoreClient | undefined;
export function connectTaskSubtasks(c: StoreClient) { client = c; }

export function TaskSubtasks({ rowID, readOnly, drawn }: RowActivityProps) {
  const c = client;
  const [items, setItems] = useState<SubtaskItem[] | undefined | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useKeptDraft("subtask:" + rowID);
  /** Namen, die nicht angelegt wurden: jeder steht mit „Retry“ da, statt vom nächsten verdrängt zu werden (Astra, E2-002). */
  const [unmade, setUnmade] = useKeptDraft("subtasks-unmade:" + rowID);
  const lost = unmade ? unmade.split("\n") : [];
  const latestLost = useRef(lost);
  latestLost.current = lost;
  const setLost = (next: string[]) => { latestLost.current = next; setUnmade(next.join("\n")); };
  const asked = useRef(0);
  const load = useCallback(() => {
    if (!c) return;
    const mine = ++asked.current;
    // Scheitert es, bleibt der letzte Stand samt Feld stehen (Astra, E2-021).
    void c.agents<SubtaskItem[] | undefined>({ op: "taskSubtasks", rowID }).then((next) => { if (mine === asked.current) { setItems(next); setFailed(false); } }, () => { if (mine === asked.current) setFailed(true); });
  }, [c, rowID]);
  useEffect(() => { setItems(null); setFailed(false); }, [rowID]);
  useEffect(() => { load(); return c?.subscribe(load); }, [load, c]);
  /** Sagt, ob sie angelegt ist: Bis dahin bleibt der Name stehen, wo er geschrieben wurde. */
  const add = async (title: string): Promise<boolean> => {
    const t = title.trim();
    if (!t || readOnly || !c) return false;
    const made = await c.agents<string | undefined>({ op: "addSubtask", rowID, title: t }).catch(() => undefined);
    load();
    return !!made;
  };
  const enter = async (title: string) => {
    const t = title.replace(/\s+/g, " ").trim();
    if (t && !readOnly && !(await add(t))) setLost([...latestLost.current, t]);
  };
  const without = (at: number) => setLost(latestLost.current.filter((_, i) => i !== at));
  const done = items?.filter((i) => i.done).length ?? 0;
  const rows = nativeRows();
  useNativePart("subtasks", drawn && items && (items.length || !readOnly) ? {
    page: rowID, done, ...(readOnly ? {} : { create: true as const }),
    rows: items.map((it) => rows.row({ id: it.id, title: it.title || "Untitled", lead: { state: it.done ? "done" : "open" } }, () => { location.hash = "page-" + it.id; })),
  } : undefined, { ...rows.on, add });
  if (!c || drawn) return null;
  if (!items) return failed ? <LoadProblem what="the sub-tasks" retry={load} /> : null;
  return (
    <section className="task-subtasks" aria-label="Sub-tasks" data-testid="task-subtasks">
      <h3 className="t-label">Sub-tasks{items.length ? <span className="t-meta"> {done}/{items.length}</span> : null}</h3>
      {items.length ? (
        <ul className="task-subtasks-list">
          {items.map((it) => (
            <li key={it.id} data-done={it.done ? "true" : undefined} data-testid="task-subtask">
              <StatusCircle state={it.done ? "done" : "open"} />
              <BasedButton label={it.title || "Untitled"} variant="ghost" ariaLabel={`Open sub-task: ${it.title || "Untitled"}`} onClick={() => { location.hash = "page-" + it.id; }} />
            </li>
          ))}
        </ul>
      ) : null}
      {failed ? <LoadProblem what="the latest sub-tasks" retry={load} /> : null}
      {readOnly ? null : lost.map((t, i) => (
        <div className="task-subtasks-lost" key={i} role="alert">
          <span className="t-desc">“{t}” was not added.</span>
          <BasedButton label="Retry" variant="ghost" ariaLabel={`Add “${t}” again`} onClick={() => { without(i); void enter(t); }} />
          <BasedButton label="Dismiss" variant="ghost" ariaLabel={`Dismiss “${t}”`} onClick={() => without(i)} />
        </div>
      ))}
      {readOnly ? null : (
        <BasedField label="New sub-task" labelHidden value={draft} onChange={setDraft} placeholder="Add a sub-task…" onEnter={() => { setDraft(""); void enter(draft); }} />
      )}
    </section>
  );
}
