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

/** `null` = gibt es nicht mehr. `undefined` = nicht zu lesen, oder ein älteres Based-Fenster führt den Store und kennt die Frage nicht. */
type Answer = DueState | null | undefined;
const nothing = async (): Promise<Answer> => undefined;

interface Planned {
  /** Zuletzt gelesen, samt der Aufgabe, für die es gilt. */
  read: { id: string; task: DueState | null } | undefined;
  /** Jetzt nachlesen: Eine laufende Frage wird abgewartet, denn sie kann den Stand von vorher bringen. */
  refresh: () => Promise<Answer>;
}

/** `visible`: Steht die Liste gerade da? Sonst wird nur gelesen, wenn sich im Workspace etwas ändert. */
export function usePlannedTask(client: StoreClient, taskID: string | undefined, { titles, outline, agents }: ShellState, visible: { readonly current: boolean }): Planned {
  const [read, setRead] = useState<Planned["read"]>();
  const asking = useRef(nothing);
  // Steht vor dem Takt: Beim ersten Mal und für eine neue Aufgabe fragt schon er.
  useEffect(() => void asking.current(), [titles, outline, agents]);
  useEffect(() => {
    if (!taskID) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<Answer> | undefined, queued: Promise<Answer> | undefined;
    const wait = () => {
      if (live && !document.hidden) timer = setTimeout(() => { if (visible.current) void ask(); else wait(); }, PAUSE_MS);
    };
    // Immer nur eine Frage zugleich; was währenddessen dazukommt, teilt sich die nächste.
    const ask = (): Promise<Answer> => {
      if (!live) return nothing();
      if (running) return queued ??= running.then(() => { queued = undefined; return ask(); });
      clearTimeout(timer);
      // Scheitert eine, versucht es der nächste Takt wieder.
      return running = client.agents<Answer>({ op: "taskState", rowID: taskID }).catch(() => undefined).then((task) => {
        running = undefined;
        if (live && task !== undefined) setRead((was) => reuse(was, { id: taskID, task }));
        wait();
        return task;
      });
    };
    const wake = () => { clearTimeout(timer); if (!document.hidden) void ask(); };
    asking.current = ask;
    document.addEventListener("visibilitychange", wake);
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
      asking.current = nothing;
      document.removeEventListener("visibilitychange", wake);
    };
  }, [client, taskID, visible]);
  return { read, refresh: useCallback(() => asking.current(), []) };
}
