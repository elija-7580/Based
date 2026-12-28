// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Aufgaben im Kalender erledigen, einzeln oder viele auf einmal (Elijá 25.12.2026: „bulk actions wie ⌘A und dann alle
// tun“). Wie auf Home gehört, was kurz nacheinander erledigt wird (Auswahl, E gehalten), zu einer Folge mit einer
// Meldung und einem Undo für alles; ⌘Z und ⇧⌘Z laufen über shell/pageUndo.ts.
import { useMemo, useRef, useState } from "react";
import { offerUndo } from "../shell/pageUndo.js";
import type { StoreClient } from "../worker/client.js";
import type { DayTask } from "./dayTasks.js";

interface Batch { ids: string[]; step?: string | undefined }
interface Streak { batches: Batch[]; work: Promise<unknown>; undo?: () => Promise<void> }

const OLD_WINDOW = "An older Based window is managing this workspace. Save your work, close the other Based windows and reload.";

/** `changed`: die Liste neu holen. `say`: Hinweis des Kalenders (Fehler). */
export function useFinishTasks(client: StoreClient, changed: () => void, say: (text: string) => void) {
  const gone = useRef(new Set<string>());
  /** Vom Workspace bestätigt: ausgeblendet nur noch, bis eine Abfrage kommt, die danach begonnen hat. */
  const confirmed = useRef(new Set<string>());
  const [finished, setFinished] = useState<ReadonlySet<string>>(gone.current);
  /** Zahl der eben erledigten Aufgaben, solange ihre Meldung steht. */
  const [count, setCount] = useState(0);
  const streak = useRef<Streak | undefined>(undefined);
  const now = useRef({ client, changed, say });
  now.current = { client, changed, say };
  const act = useMemo(() => {
    const mark = (ids: readonly string[], done: boolean) => {
      for (const id of ids) { confirmed.current.delete(id); if (done) gone.current.add(id); else gone.current.delete(id); }
      setFinished(new Set(gone.current));
    };
    const total = (s: Streak) => s.batches.reduce((n, b) => n + b.ids.length, 0);
    const run = async (b: Batch) => {
      const r = await now.current.client.command<{ value?: { marked: number }; step?: string } | undefined>({ op: "undoable", command: { op: "completeDueMany", rowIDs: b.ids } });
      if (!r?.value) throw new Error(OLD_WINDOW);
      if (!r.value.marked) throw new Error("This list has no status or checkbox to mark it done.");
      b.step = r.step;
      for (const id of b.ids) confirmed.current.add(id);
    };
    /** Zu Beginn einer Abfrage rufen; mit ihrer Antwort gilt für das bis dahin Bestätigte, was sie liefert (auch wieder Geöffnetes). */
    const asking = () => {
      const ids = [...confirmed.current];
      return () => { const known = ids.filter((id) => confirmed.current.has(id)); if (known.length) mark(known, false); };
    };
    const close = () => { streak.current = undefined; setCount(0); };
    const finish = (tasks: readonly DayTask[]) => {
      const ids = tasks.map((t) => t.rowID).filter((id) => !gone.current.has(id));
      if (!ids.length) return;
      const s: Streak = streak.current ?? { batches: [], work: Promise.resolve() };
      streak.current = s;
      const batch: Batch = { ids };
      s.batches.push(batch);
      mark(ids, true);
      setCount(total(s));
      s.work = s.work.then(() => run(batch)).catch((error: unknown) => {
        s.batches = s.batches.filter((b) => b !== batch);
        mark(ids, false);
        if (streak.current === s) { if (s.batches.length) setCount(total(s)); else close(); }
        now.current.say(error instanceof Error ? error.message : "Could not mark the task done.");
      }).finally(() => now.current.changed());
      const all = () => s.batches.flatMap((b) => b.ids);
      // Sofort angemeldet: ⌘Z direkt danach geht nicht verloren.
      s.undo ??= offerUndo(undefined, async () => {
        if (streak.current === s) close();
        await s.work;
        for (const b of [...s.batches].reverse()) {
          if (b.step && await now.current.client.command<boolean>({ op: "undoStep", step: b.step }) === false) throw new Error("It has changed since.");
          b.step = undefined;
        }
        mark(all(), false);
        now.current.changed();
      }, {
        label: "Tasks marked done", valid: () => s.batches.length > 0,
        redo: async () => {
          mark(all(), true);
          try { for (const b of s.batches) await run(b); }
          // Was nicht wieder erledigt wurde, ist offen und steht auch so da.
          catch (error) { mark(s.batches.filter((b) => !b.step).flatMap((b) => b.ids), false); throw error; }
          finally { now.current.changed(); }
        },
      });
    };
    return { finish, asking, close, undo: () => void streak.current?.undo?.() };
  }, []);
  return { ...act, finished, count };
}
