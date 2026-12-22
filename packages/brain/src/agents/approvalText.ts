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

/** Was ein Agent darf, wenn man zustimmt. Eine Formulierung für Home, Eingang, Agents und Runs. */
export function approvalText(tool: string, args?: unknown): string {
  if (tool === "remember") {
    const n = memoryFacts(args).length;
    return n > 1 ? `Wants to save ${n} memories` : "Wants to save a memory";
  }
  const words = tool.replace(/_+/g, " ").trim();
  return VERBS.has(words.split(" ")[0]!) ? `Wants to ${words}` : `Wants to use ${words}`;
}
