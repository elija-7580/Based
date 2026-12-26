// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Stand der Sicherungen am eigenen Server (apps/server/src/backup-status.ts): lesen und in einen Satz fassen.
import type { SyncConfig } from "../worker/protocol.js";
import { call } from "./account.js";
import { relative } from "./format.js";

export type BackupState = "ok" | "waiting" | "failed" | "overdue";
export interface BackupReport { source: string; state: BackupState; ageMs?: number; checked?: boolean; reason?: string }

const STATES: readonly unknown[] = ["ok", "waiting", "failed", "overdue"];

/** `undefined`: ein älterer Server, dieses Gerät darf es nicht sehen, oder der Server antwortet gerade nicht. */
export async function readBackupStatus(server: SyncConfig): Promise<BackupReport[] | undefined> {
  try {
    const r = await call(server.url, "/backup-status/v1", { token: server.token });
    if (!r.ok) return undefined;
    const { backups } = await r.json() as { backups?: unknown };
    if (!Array.isArray(backups)) return undefined;
    return (backups as Record<string, unknown>[]).filter((b) => b && typeof b === "object" && STATES.includes(b.state)).map((b) => ({
      source: String(b.source ?? ""), state: b.state as BackupState, checked: b.checked === true,
      ...(typeof b.ageMs === "number" ? { ageMs: b.ageMs } : {}), ...(typeof b.reason === "string" ? { reason: b.reason } : {}),
    }));
  } catch { return undefined; }
}

const REASON: Record<string, string> = {
  disk_full: "The disk is full.",
  folder_missing: "The backup folder can't be found. Connect the drive or choose another folder.",
  not_allowed: "The server is not allowed to write to the backup folder.",
  workspace: "The workspace could not be copied, or its copy was damaged.",
  text: "The text of pages could not be copied.",
  files: "Files and images could not be copied.",
  setup: "The backup service is not set up correctly.",
};
/** „12 min“ und „3 h“ brauchen im Satz ein „ago“, „Yesterday“ und ein Datum nicht. */
function ago(ms: number, now: number): string {
  const t = relative(new Date(now - ms), new Date(now));
  return /^\d+ (min|h)$/.test(t) ? `${t} ago` : t === "Yesterday" ? "yesterday" : /^\d/.test(t) ? `on ${t}` : t;
}

export interface BackupText { text: string; /** Kurzes Wort neben dem Kreis; nur, wenn etwas zu tun ist. */ problem?: string }

export function backupText(b: BackupReport, now = Date.now()): BackupText {
  const last = b.ageMs === undefined ? undefined : `Last good backup ${ago(b.ageMs, now)}`;
  const next = "Check the backup on the server.";
  switch (b.state) {
    case "ok": return { text: `${last ?? "Backed up"}${b.checked ? ", copy checked" : ""}.` };
    case "waiting": return { text: "The first backup has not finished yet." };
    case "failed": return { problem: "Last backup failed", text: [last ? `${last}.` : "There is no good backup yet.", REASON[b.reason ?? ""] ?? "The server log says why.", ...(b.reason === "folder_missing" ? [] : [next])].join(" ") };
    case "overdue": return { problem: "Backup overdue", text: last ? `${last}. Backups should run every day. ${next}` : `There has been no backup for more than two days. ${next}` };
  }
}
