// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { inboxRows } from "@based/brain/inbox";

// A personal capture is a receipt, including failed and still processing Watch recordings.
// Routine successes and unknown technical events stay available in All.
const personal = new Set(["needsYou", "taskQuestion", "runFailed", "routineFailed", "due", "event",
  "runFinished", "mention", "comment", "ping", "capture"]);

export function forYouRows(notifications: Parameters<typeof inboxRows>[0]) {
  return inboxRows(notifications).flatMap(row => {
    const decision = row.items.find(item => item.kind === "needsYou" || item.kind === "taskQuestion");
    if (!decision) return personal.has(row.head.kind) ? [row] : [];
    if (decision === row.head) return [row];
    // Keep the open question actionable, even after a more recent update to the same task.
    return [{ ...row, head: decision, category: decision.category,
      items: [decision, ...row.items.filter(item => item !== decision)] }];
  });
}

export const forYouCount = (notifications: Parameters<typeof inboxRows>[0]) => forYouRows(notifications).length;

type Row = ReturnType<typeof inboxRows>[number];

export function hasDecision(row: Row) {
  return row.items.some(item => item.kind === "needsYou" || item.kind === "taskQuestion");
}

/** Match the personal inbox even when a later status update shares a question's source key. */
export function decisionRows(notifications: Parameters<typeof inboxRows>[0]) {
  return forYouRows(notifications).filter(hasDecision);
}
