// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import {
  calendarDayStart, databaseOfRow, isTaskTracker, isTrashed, localDay, pv, resolveDate, setValue, stampDay,
  type DateValue, type WorkspaceStore,
} from "@based/core";
import { fromMs, toMs } from "../agents/basics.js";
import { getRecord, RUN_TYPE, type RunData } from "../agents/records.js";
import { linkObjects, objectLinkID, OBJECT_LINK_TYPE, type ObjectLinkData } from "../domain/links.js";
import { dueRule } from "./due.js";

interface DeadlineChange {
  taskRowID: string;
  /** A main conversation turn, never an address, an opaque mail ID or a guessed title. */
  runID?: string;
  expectedDay: string | null;
  day: string;
}

function moveDate(old: DateValue | undefined, day: string): DateValue {
  const start = calendarDayStart(day);
  if (start === undefined) throw new Error("Choose a valid calendar day.");
  if (!old?.includeTime) return stampDay({ ...old, start, includeTime: false });
  const date = new Date(toMs(start)), clock = new Date(toMs(old.start));
  date.setHours(clock.getHours(), clock.getMinutes(), clock.getSeconds(), clock.getMilliseconds());
  if (date.getHours() !== clock.getHours() || date.getMinutes() !== clock.getMinutes())
    throw new Error("This time is unavailable on the chosen day. Edit the time in Tasks.");
  return { ...old, start: fromMs(date.getTime()) };
}

/**
 * Called only after approval. Re-read the same row, keep its time and reminder, and record the
 * originating turn in the same undo step. Only the mail server can attach a verified mail link.
 */
export function confirmDeadline(store: WorkspaceStore, { taskRowID, runID, expectedDay, day }: DeadlineChange): { changed: boolean } {
  const row = store.blocks.get(taskRowID), db = databaseOfRow(store, taskRowID), rule = db && dueRule(db);
  if (!row || !db || !rule || !isTaskTracker(store.blocks.get(db.blockID)) || db.locked || store.isReadOnly
    || row.props?.isTemplate || isTrashed(store, taskRowID) || rule.isDone(row))
    throw new Error("Choose an open, editable task.");
  const cell = row.values?.[rule.date.id];
  const old = (cell as { date?: { _0?: DateValue } } | undefined)?.date?._0;
  if ((cell && (!old || !Number.isFinite(old.start))) || old?.end !== undefined)
    throw new Error("Review this date in Tasks before changing it.");
  const current = old ? localDay(resolveDate(old).start) : null;
  const next = moveDate(old, day);
  let linked = false;
  if (runID !== undefined) {
    const run = getRecord<RunData>(store, RUN_TYPE, runID)?.data;
    if (run?.kind !== "chat" || run.conversation !== "main") throw new Error("Choose a message from the main conversation.");
    const id = objectLinkID(taskRowID, runID);
    const link = getRecord<ObjectLinkData>(store, OBJECT_LINK_TYPE, id)?.data;
    linked = !!link && ((link.a?.id === runID && link.b?.id === taskRowID) || (link.a?.id === taskRowID && link.b?.id === runID));
    if (store.blocks.has(id) && !linked) throw new Error("The source link changed. Review it in Tasks.");
  }
  if (current === day && (runID === undefined || linked)) return { changed: false };
  if (current !== expectedDay) throw new Error("The deadline changed. Check the task and confirm the new date again.");
  return store.atomic("Confirm task deadline", () => {
    if (current !== day) setValue(store, taskRowID, rule.date.id, pv("date", next));
    if (runID !== undefined && !linked) {
      const result = linkObjects(store, runID, taskRowID, "Deadline: " + (current ?? "undated") + " → " + day);
      if ("error" in result) throw new Error("Could not link the message to this task.");
    }
    return { changed: true };
  });
}
