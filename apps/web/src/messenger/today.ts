// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AgentSnapshot } from "@based/brain";
import { dayStart } from "@based/brain/home";
import { briefRows, type BriefRow, type Thread } from "./model.js";

/** Lines shown before "N more from Beeper" leads to the inbox. */
export const BRIEF_ROWS = 4;

/** Home and the main conversation show the same changes. Older news without an open need is left out. */
export function todaysBrief(threads: readonly Thread[], now: number, tasks: AgentSnapshot["tasks"]): BriefRow[] {
  return briefRows(threads, now, tasks).filter(({ thread, reason }) => reason || thread.at >= dayStart(now));
}
