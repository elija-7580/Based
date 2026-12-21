// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Werkzeugnamen, die mit einem Verb beginnen, lesen sich als Satz („trash_page“ → „trash page“). */
const VERBS = new Set(["add", "append", "archive", "assign", "ask", "cancel", "capture", "create", "delegate", "delete", "duplicate", "edit", "empty", "find", "get", "list", "load", "merge", "move", "notify", "open", "prepare", "query", "read", "rename", "replace", "resolve", "restore", "run", "save", "search", "send", "set", "settle", "start", "trash", "undo", "update", "write"]);

/** Was ein Agent darf, wenn man zustimmt. Eine Formulierung für Home, Eingang, Agents und Runs. */
export function approvalText(tool: string): string {
  const words = tool.replace(/_+/g, " ").trim();
  return VERBS.has(words.split(" ")[0]!) ? `Wants to ${words}` : `Wants to use ${words}`;
}
