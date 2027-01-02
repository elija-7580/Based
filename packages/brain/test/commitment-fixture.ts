// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Invented tasks and messages for deadline decisions and follow-ups. No mailbox, no network.
import { addRow, ensureWorkspaceTasks, MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { fromMs } from "../src/agents/records.js";
import type { BriefingItem, BriefingSource } from "../src/home/sourceState.js";
import { openTask } from "../src/memory/commitmentRecord.js";
import { day } from "../src/memory/commitmentScope.js";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** Wednesday, two days before the saved deadline. */
export const WEDNESDAY = +new Date(2026, 11, 30, 11);
export const FRIDAY = +new Date(2027, 0, 1);

export function commitmentWorkspace(start = WEDNESDAY) {
  const persistence = new MemoryPersistence();
  const open = () => new WorkspaceStore({ node: "device", persistence, now: () => fromMs(start) });
  const store = open();
  const dbID = ensureWorkspaceTasks(store)!.databaseID;
  const date = store.databases.get(dbID)!.properties.find(p => p.type === "date" && /due/i.test(p.name))!;
  /** An open task, by default with Friday, Jan 1, 2027 as its deadline. */
  const task = (title: string, dueMs = FRIDAY): string => {
    const id = addRow(store, dbID, { title })!;
    setValue(store, id, date.id, pv("date", { start: fromMs(dueMs), includeTime: false, remind: true }));
    return id;
  };
  const message = (id: string, title: string, over: Partial<BriefingItem> = {}): BriefingItem =>
    ({ id, title, href: "based://chat/" + id, direction: "in", atMs: start - HOUR, ...over });
  const channel = (source: "mail" | "chat", items: BriefingItem[], over: Partial<BriefingSource> = {}): BriefingSource =>
    ({ source, account: "account", fromMs: start - 7 * DAY, toMs: start + 14 * DAY, items, ...over });
  const dueDay = (taskRowID: string, s: WorkspaceStore = store): string => day(openTask(s, taskRowID)!.currentMs!);
  return { store, open, dbID, task, message, channel, dueDay };
}
