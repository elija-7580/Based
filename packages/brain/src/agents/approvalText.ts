// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Werkzeugnamen, die mit einem Verb beginnen, lesen sich als Satz („trash_page“ → „trash page“). */
const VERBS = new Set(["add", "append", "archive", "assign", "ask", "cancel", "capture", "create", "delegate", "delete", "duplicate", "edit", "empty", "find", "get", "list", "load", "merge", "move", "notify", "open", "prepare", "query", "read", "rename", "replace", "resolve", "restore", "run", "save", "search", "send", "set", "settle", "start", "trash", "undo", "update", "write"]);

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

/** Die Werkzeuge von Based als Satzteil. Was hier fehlt (Werkzeuge anderer Server), liest sich aus dem Namen. */
const PHRASES: Record<string, string> = {
  create_page: "create a page", update_page: "change a page", append_markdown: "add text to a page", edit_blocks: "edit a page",
  replace_page_content: "replace the text of a page", find_replace: "find and replace text", move_page: "move a page", duplicate_page: "duplicate a page",
  trash_page: "move a page to the Trash", restore_page: "restore a page", restore_version: "restore an older version of a page",
  delete_forever: "delete a page forever", empty_trash: "empty the Trash", set_favorite: "change Favorites",
  create_database: "create a database", update_database: "change a database", add_row: "add a row", add_rows: "add rows", update_row: "change a row", update_rows: "change rows",
  create_view: "create a view", update_view: "change a view", delete_view: "delete a view",
  create_project: "create a project", update_project: "change a project", update_project_status: "post a project update",
  create_teamspace: "create a teamspace", update_teamspace: "change a teamspace", delete_teamspace: "delete a teamspace", update_workspace: "change the workspace settings",
  create_schedule: "create a routine", update_schedule: "change a routine", create_plan: "create a plan", update_plan: "change a plan", start_plan: "start a plan", cancel_plan: "cancel a plan",
  assign_task: "assign a task", delegate_task: "hand on a task", create_issue: "create an issue", save_skill: "save a skill", update_meeting: "change a meeting",
  send_mail: "send an email", mail_send: "send an email", mail_draft: "draft an email", calendar_create: "create an event",
  workspace_calendar_create_event: "create an event", workspace_calendar_update_event: "change an event", workspace_calendar_delete_event: "delete an event",
  drive_add_file: "add a file", drive_create_folder: "create a folder", drive_move: "move a file", drive_rename: "rename a file", drive_trash: "move a file to the Trash", drive_delete_forever: "delete a file forever",
  crm_save: "save a contact", crm_merge: "merge contacts", crm_link: "link a contact", crm_deal: "change a deal", undo_last: "undo the last change",
};

/** Was ein Agent darf, wenn man zustimmt. Eine Formulierung für Home, Eingang, Tasks, Agents und Runs. */
export function approvalText(tool: string, args?: unknown): string {
  if (tool === "remember") {
    const n = memoryFacts(args).length;
    return n > 1 ? `Wants to save ${n} memories` : "Wants to save a memory";
  }
  if (Object.hasOwn(PHRASES, tool)) return `Wants to ${PHRASES[tool]!}`;
  const words = tool.replace(/_+/g, " ").trim();
  return VERBS.has(words.split(" ")[0]!) ? `Wants to ${words}` : `Wants to use ${words}`;
}

/** Derselbe Text als ganzer Satz über den Knöpfen: „Writer wants to create a page.“ */
export const approvalSentence = (who: string, tool: string, args?: unknown): string => `${who} w${approvalText(tool, args).slice(1)}.`;
