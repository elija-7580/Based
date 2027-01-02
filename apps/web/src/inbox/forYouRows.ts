// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { inboxRows, type InboxEntry } from "@based/brain/inbox";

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

type Row = ReturnType<typeof inboxRows>[number];

export function hasDecision(row: Row) {
  return row.items.some(item => item.kind === "needsYou" || item.kind === "taskQuestion");
}

/** Match the personal inbox even when a later status update shares a question's source key. */
export function decisionRows(notifications: Parameters<typeof inboxRows>[0]) {
  return forYouRows(notifications).filter(hasDecision);
}

/** The number at Inbox (sidebar, phone bar): what waits for an answer, never how much there is. */
export const forYouCount = (notifications: Parameters<typeof inboxRows>[0]) => decisionRows(notifications).length;

/**
 * Tasks that failed for the same reason are one matter: one row instead of the same line once per task. The key is that
 * of the oldest, so the row keeps its place in the selection when another one fails.
 */
export function groupFailures(rows: readonly Row[]): Row[] {
  const alike = (row: Row) => row.head.kind === "runFailed" && row.items.length === 1 ? row.head.body : undefined;
  return rows.flatMap((row, at) => {
    const reason = alike(row);
    const same = reason ? rows.filter(r => alike(r) === reason) : [];
    if (same.length < 2) return [row];
    if (rows.indexOf(same[0]!) !== at) return [];
    const { subject: _s, target: _t, actor: _a, ...head } = row.head;
    return [{ ...row, key: same.at(-1)!.key, head: { ...head, title: `${same.length} tasks failed` },
      items: same.map(r => r.head), ids: same.flatMap(r => r.ids), unseen: same.some(r => r.unseen) }];
  });
}

/** The tasks behind a row of `groupFailures`. A single failure always has its own target. */
export const failedTasks = (row: Row): readonly InboxEntry[] | undefined =>
  row.head.kind === "runFailed" && !row.head.target && row.items.length > 1 ? row.items : undefined;
