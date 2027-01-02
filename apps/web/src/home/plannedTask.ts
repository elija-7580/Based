// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Stand der geplanten Aufgabe für die Checkliste (FirstDaysList.tsx), laufend aus dem Store gelesen.
import type { DueState } from "@based/brain/home";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ShellState, StoreClient } from "../worker/client.js";
import { reuse } from "../worker/reuse.js";

/** Pause zwischen einer Antwort und der nächsten Frage. */
const PAUSE_MS = 2000;

export interface PlannedTask {
  id: string;
  /** `null` = gibt es nicht mehr. */
  task: DueState | null;
  /** Seit wann sie erledigt ist, soweit dieses Fenster es gesehen hat. */
  doneAt?: number;
}

/**
 * Wann sie erledigt wurde, steht nicht in der Aufgabe, nur ihre letzte Änderung. Hat sich an der erledigten Aufgabe
 * sichtbar nur etwas anderes geändert, bleibt es beim ersten Zeitpunkt. Sonst kann sie dazwischen offen gewesen sein:
 * dann zählt der spätere, zugunsten der Person.
 */
function next(was: PlannedTask | undefined, id: string, task: DueState | null): PlannedTask {
  if (!task?.done) return reuse(was, { id, task });
  const before = was?.id === id && was.task?.done ? was.task : undefined;
  const same = before && (before.changedMs === task.changedMs || before.title !== task.title || before.dueMs !== task.dueMs || before.draft !== task.draft);
  return reuse(was, { id, task, doneAt: (same ? was?.doneAt : undefined) ?? Math.min(Date.now(), task.changedMs) });
}

interface Planned {
  read: PlannedTask | undefined;
  /** Sofort nachlesen. `undefined`: Ein älteres Based-Fenster führt den Store und kennt die Frage nicht. */
  refresh: () => Promise<DueState | null | undefined>;
}

/** `visible`: Steht die Liste gerade da? Sonst wird nur gelesen, wenn sich im Workspace etwas ändert. */
export function usePlannedTask(client: StoreClient, taskID: string | undefined, { titles, outline, agents }: ShellState, visible: { readonly current: boolean }): Planned {
  const [read, setRead] = useState<PlannedTask>();
  const asked = useRef(0), answered = useRef(0);
  const refresh = useCallback(async () => {
    if (!taskID) return undefined;
    const mine = ++asked.current;
    const task = await client.agents<DueState | null | undefined>({ op: "taskState", rowID: taskID });
    // Eine spätere Frage ist schon beantwortet: Diese Antwort ist die ältere.
    if (task === undefined || mine < answered.current) return task;
    answered.current = mine;
    setRead((was) => next(was, taskID, task));
    return task;
  }, [client, taskID]);

  // Steht vor dem Takt: Beim ersten Mal und für eine neue Aufgabe fragt schon er.
  const news = useRef<() => void>(undefined);
  useEffect(() => news.current?.(), [titles, outline, agents]);
  useEffect(() => {
    if (!taskID) return;
    let live = true, running = false, stale = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      if (live && !document.hidden) timer = setTimeout(() => { if (visible.current) void ask(); else wait(); }, PAUSE_MS);
    };
    // Immer nur eine Frage zugleich. Was sich währenddessen ändert, liest sie gleich danach noch einmal.
    const ask = async () => {
      clearTimeout(timer);
      stale = true;
      if (running) return;
      running = true;
      while (live && stale) {
        stale = false;
        await refresh().catch(() => undefined); // der nächste Takt versucht es wieder
      }
      running = false;
      wait();
    };
    const wake = () => { clearTimeout(timer); if (!document.hidden) void ask(); };
    news.current = () => void ask();
    document.addEventListener("visibilitychange", wake);
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
      news.current = undefined;
      document.removeEventListener("visibilitychange", wake);
    };
  }, [refresh, taskID, visible]);
  return { read, refresh };
}
