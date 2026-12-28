// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Eine volle Platte meldet jede Schicht anders: der Browser mit „QuotaExceededError“ oder „No space available for this
// operation“, SQLite mit „database or disk is full“ – und auf OPFS nur als „disk I/O error“, das auch anderes heißen kann.

export type DiskFull = "full" | "maybe" | undefined;

export function diskFull(e: unknown): DiskFull {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e ?? "");
  if (/quota|disk is full|SQLITE_FULL|no space (?:available|left)/i.test(text)) return "full";
  return /SQLITE_IOERR|disk I\/O error/i.test(text) ? "maybe" : undefined;
}

/** Was Menschen lesen, wenn etwas nicht ging: bei voller Platte ein Satz, sonst die Meldung, wie sie ist. */
export function plainError(e: unknown): string {
  const full = diskFull(e);
  if (full === "full") return "The disk is full. Free up some space, then try again.";
  if (full === "maybe") return "Based couldn't write to this device. The disk may be full. Free up some space, then try again.";
  return e instanceof Error ? e.message : String(e);
}
