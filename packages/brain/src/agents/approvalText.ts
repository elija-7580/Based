// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Werkzeugnamen, die mit einem Verb beginnen, lesen sich als Satz („trash_page“ → „trash page“). */
const VERBS = new Set(["add", "append", "archive", "assign", "ask", "cancel", "capture", "create", "delegate", "delete", "duplicate", "edit", "empty", "find", "get", "list", "load", "merge", "move", "notify", "open", "prepare", "query", "read", "rename", "replace", "resolve", "restore", "run", "save", "search", "send", "set", "settle", "start", "trash", "undo", "update", "write"]);

/** Werkzeuge, deren Name mit dem Bereich beginnt: in Worten, was dann geschieht (Elijá, 24.12.2026, iPhone: Klartext statt „use mail send“). */
const PLAIN: Readonly<Record<string, string>> = {
  mail_send: "send a mail", mail_reply: "answer a mail", mail_draft: "write a mail draft", mail_archive: "archive a mail", mail_trash: "move a mail to the trash", mail_move: "move a mail",
  calendar_create_event: "add a calendar event", calendar_update_event: "change a calendar event", calendar_delete_event: "delete a calendar event",
  drive_add_file: "add a file", drive_create_folder: "create a folder", drive_move: "move a file", drive_rename: "rename a file",
  drive_trash: "move a file to the trash", drive_restore: "restore a file", drive_delete_forever: "delete a file forever", task_assign: "assign a task",
};

/** Kennung der einen Freigabe, in der ein Lauf am Ende seine Merksätze vorlegt (22.12.2026). */
export const MEMORIES_CALL = "memories:";

/** Die Sätze eines `remember`-Aufrufs: ein einzelner (`fact`) oder gesammelte (`facts`). Sonst nichts. */
export function memoryFacts(args: unknown): string[] {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return [];
  const o = args as { fact?: unknown; facts?: unknown };
  const list = Array.isArray(o.facts) ? o.facts : typeof o.fact === "string" ? [o] : [];
  return list.map((f) => (typeof f === "string" ? f : f !== null && typeof f === "object" && typeof (f as { fact?: unknown }).fact === "string" ? (f as { fact: string }).fact : ""))
    .map((f) => f.trim()).filter(Boolean);
}

/** Was ein Agent darf, wenn man zustimmt. Eine Formulierung für Home, Eingang, Agents und Runs. */
export function approvalText(tool: string, args?: unknown): string {
  if (tool === "remember") {
    const n = memoryFacts(args).length;
    return n > 1 ? `Wants to save ${n} memories` : "Wants to save a memory";
  }
  if (PLAIN[tool]) return `Wants to ${PLAIN[tool]}`;
  const words = tool.replace(/_+/g, " ").trim();
  return VERBS.has(words.split(" ")[0]!) ? `Wants to ${words}` : `Wants to use ${words}`;
}
