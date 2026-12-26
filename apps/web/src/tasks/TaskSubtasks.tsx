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
import { useCallback, useEffect, useState } from "react";
import { nativeRows, useNativePart } from "../mobile/nativeScreens.js";
import type { RowActivityProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";

let client: StoreClient | undefined;
export function connectTaskSubtasks(c: StoreClient) { client = c; }

export function TaskSubtasks({ rowID, readOnly, drawn }: RowActivityProps) {
  const c = client;
  const [items, setItems] = useState<SubtaskItem[] | undefined | null>(null);
  const [draft, setDraft] = useState("");
  const load = useCallback(() => {
    if (!c) return;
    void c.agents<SubtaskItem[] | undefined>({ op: "taskSubtasks", rowID }).then(setItems, () => setItems(undefined));
  }, [c, rowID]);
  useEffect(() => { load(); return c?.subscribe(load); }, [load, c]);
  /** Sagt, ob sie angelegt ist: Bis dahin bleibt der Name stehen, wo er geschrieben wurde. */
  const add = async (title = draft): Promise<boolean> => {
    const t = title.trim();
    if (!t || readOnly || !c) return false;
    setDraft("");
    const made = await c.agents<string | undefined>({ op: "addSubtask", rowID, title: t }).catch(() => undefined);
    load();
    if (!made) setDraft((now) => now || t);
    return !!made;
  };
  const done = items?.filter((i) => i.done).length ?? 0;
  const rows = nativeRows();
  useNativePart("subtasks", drawn && items && (items.length || !readOnly) ? {
    page: rowID, done, ...(readOnly ? {} : { create: true as const }),
    rows: items.map((it) => rows.row({ id: it.id, title: it.title || "Untitled", lead: { state: it.done ? "done" : "open" } }, () => { location.hash = "page-" + it.id; })),
  } : undefined, { ...rows.on, add });
  if (!c || !items || drawn) return null;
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
      {readOnly ? null : (
        <BasedField label="New sub-task" labelHidden value={draft} onChange={setDraft} placeholder="Add a sub-task…" onEnter={() => void add()} />
      )}
    </section>
  );
}
