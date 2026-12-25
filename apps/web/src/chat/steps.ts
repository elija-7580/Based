// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Schritte eines Agenten im Chat in normaler Sprache (Elijá, 24.12.2026: „Die einzelnen Schritte, das schaut
// ganz schlimm aus“). Ein Werkzeug heißt, was es tut („Read mail“), nicht wie es im Protokoll steht
// („based: mail_list execute“); gleiche Schritte hintereinander stehen einmal mit Anzahl. Rein, ohne DOM.
import { createdPageID } from "./artifacts.js";
import { BRAIN_TOOL_LABELS, toolSummary, type ChatPart, type JSONValue } from "@based/brain";

const LABELS: Record<string, string> = {
  search: "Search", calendar_events: "Read calendar", workspace_calendar_find: "Find events", workspace_calendar_free: "Find free times",
  workspace_calendar_create_event: "Create event", workspace_calendar_update_event: "Edit event", workspace_calendar_delete_event: "Request event deletion",
  booking_link_list: "List scheduling links", booking_link_create: "Create scheduling link", booking_link_delete: "Remove scheduling link", read_page: "Read page", list_pages: "List pages", create_page: "Create page", append_markdown: "Append to page",
  replace_page_content: "Rewrite page", find_replace: "Edit text", update_page: "Update page", list_databases: "List databases",
  query_database: "Query database", add_row: "Add row", update_row: "Update row",
  // Agent-Parität: dieselben Werkzeuge wie über MCP
  read_blocks: "Read blocks", edit_blocks: "Edit blocks", move_page: "Move page", duplicate_page: "Duplicate page", trash_page: "Move to Trash", restore_page: "Restore page",
  list_trash: "List Trash", backlinks: "Backlinks", set_favorite: "Favorite", undo_last: "Undo", based_guide: "Read guide", read_board: "Read board", draw_board: "Draw on board",
  list_files: "List files", database_schema: "Read schema", create_database: "Create database", update_database: "Update database", list_views: "List views",
  create_view: "Create view", update_view: "Update view", delete_view: "Delete view",
  add_rows: "Add rows", update_rows: "Update rows", delete_forever: "Ask to delete forever", empty_trash: "Ask to empty Trash",
  list_meetings: "List meetings", read_meeting: "Read meeting", update_meeting: "Update meeting",
  more_tools: "Look up tools", run_tool: "Run tool",
  page_history: "Version history", read_version: "Read version", restore_version: "Restore version",
  // Websuche und Deep Research (nach Odysseus)
  web_search: "Search the web", web_fetch: "Read web page", research_plan: "Plan research", research_notes: "Take notes",
  get_workspace: "Read workspace", update_workspace: "Update workspace", create_teamspace: "Create teamspace", update_teamspace: "Update teamspace", delete_teamspace: "Delete teamspace",
  // Bereiche
  mail_list: "Read inbox", mail_read: "Read mail", mail_search: "Search mail", mail_send: "Send mail", mail_draft: "Draft mail", mail_reply: "Reply to mail",
  overview: "Read overview", open_link: "Open link", list_team: "List agents", list_suggestions: "List suggestions", add_suggestion: "Add suggestion",
  crm_search: "Search customers", crm_get: "Read customer", crm_summary: "Read customers",
  drive_list: "List files", drive_read: "Read file", computer_list: "List folder", computer_read: "Read file",
  cloud_drive_list: "List cloud files", cloud_drive_read_text: "Read cloud file",
  ...BRAIN_TOOL_LABELS,
};

/** Wörter, die sagen, was ein Werkzeug tut; im Namen stehen sie vorn oder hinten („mail_list“, „list_pages“). */
const VERBS = new Set(["list", "read", "get", "search", "find", "query", "create", "add", "update", "edit", "delete", "remove", "send", "draft", "move", "open", "run", "set", "start", "stop", "assign", "save", "load", "recall"]);
/** Davon ändern diese nichts: solche Schritte dürfen eingeklappt und zusammengefasst werden. */
const READS = new Set(["list", "read", "get", "search", "find", "query", "load", "recall"]);
const READ_NAMES = new Set(["backlinks", "based_guide", "more_tools", "database_schema", "page_history", "overview", "web_search", "web_fetch", "research_plan", "research_notes", "calendar_events", "workspace_calendar_free", "semantic_search", "related_pages", "crm_summary"]);
/** ACP: Arten eines Schritts, die nur lesen. „execute“ sagt nichts: so heißt dort jeder Aufruf eines Based-Werkzeugs. */
const READ_KINDS = new Set(["read", "search", "fetch", "think"]);

const obj = (v: JSONValue | undefined): Record<string, JSONValue> | undefined => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : undefined);

/**
 * Der Name des Based-Werkzeugs hinter dem, was ein Agent meldet: „based: mail_list“ (Codex), „mcp__based__mail_list“
 * (Claude Code), „based.mail_list“. `undefined`, wenn es kein Based-Werkzeug ist (dann ist der Titel schon ein Satz).
 */
export function basedTool(name: string): string | undefined {
  const m = /^(?:based\s*[:./]\s*|mcp__based__)([a-z][a-z0-9_]*)$/i.exec(name.trim());
  if (m) return m[1]!.toLowerCase();
  return /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(name) ? name : undefined;
}

/** „crm_pipeline_list“ → „List crm pipeline“; ohne erkennbares Tätigkeitswort bleibt die Reihenfolge. */
function humanize(tool: string): string {
  const words = tool.split("_").filter(Boolean);
  const at = VERBS.has(words[0]!) ? 0 : VERBS.has(words.at(-1)!) ? words.length - 1 : -1;
  const ordered = at > 0 ? [words[at]!, ...words.slice(0, at)] : words;
  const text = ordered.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const acpKind = (input: JSONValue | undefined): string | undefined => {
  const kind = obj(input)?.kind;
  return typeof kind === "string" ? kind : undefined;
};

/** Wie der Schritt für Menschen heißt. Ein Shell-Befehl heißt „Run command“, der Befehl selbst ist das Ziel. */
export function stepLabel(name: string, input?: JSONValue): string {
  const tool = basedTool(name);
  if (tool) return LABELS[tool] ?? humanize(tool);
  const title = name.trim();
  if (acpKind(input) === "execute") return "Run command";
  // Codex prüft riskante Schritte selbst nach („Guardian Review“).
  if (/^guardian review$/i.test(title)) return "Safety review";
  return title || "Step";
}

const MAILS = new Set(["mail_send", "mail_draft"]);

/** Woran der Schritt arbeitet (Titel, Suchwort, Pfad, Befehl). Nie die Art aus dem Protokoll („execute“). */
export function stepTarget(part: Pick<ChatPart, "detail" | "input" | "toolName">): string {
  const input = obj(part.input);
  const kind = acpKind(part.input);
  // Eine Mail heißt nach ihrem Betreff oder Empfänger, nie nach der Kennung der Mail, die sie beantwortet.
  if (input && MAILS.has(basedTool(part.toolName) ?? "") && !kind) return [input.subject, input.to].find((v): v is string => typeof v === "string" && !!v.trim()) ?? "";
  if (input && kind !== undefined && ("rawInput" in input || "path" in input || Object.keys(input).length === 1)) {
    // Schritt eines ACP-Agenten: `kind` ist die Art, das Ziel steht in `path` oder im rohen Aufruf.
    const raw = obj(input.rawInput);
    const args = obj(raw?.arguments) ?? raw;
    if (kind === "execute" && !basedTool(part.toolName)) return part.toolName.trim();
    if (typeof input.path === "string" && input.path) return input.path;
    return args ? toolSummary(args) : "";
  }
  return part.detail;
}

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Das Ziel zum Lesen: Eine Seite heißt nach ihrem Titel. Eine Kennung, zu der es keinen gibt, sagt niemandem etwas. */
export const targetName = (target: string, title: (id: string) => string | undefined): string => (ID.test(target) ? title(target) ?? "" : target);

/** Liest der Schritt nur? Unbekanntes gilt als Änderung und bleibt sichtbar. */
export function isReadStep(part: Pick<ChatPart, "toolName" | "input">): boolean {
  const tool = basedTool(part.toolName);
  if (tool) {
    if (READ_NAMES.has(tool)) return true;
    const words = tool.split("_");
    return READS.has(words[0]!) || READS.has(words.at(-1)!);
  }
  const kind = obj(part.input)?.kind;
  return typeof kind === "string" && READ_KINDS.has(kind);
}

/**
 * Die Seite oder Zeile, die ein schreibender Schritt angelegt hat (aus der Quittung „… (id: …)“ am Ende). Agenten vom
 * Server melden sie im MCP-Umschlag. Eine Kennung mitten im Text zählt nicht: sie könnte aus fremdem Inhalt stammen.
 */
export function stepPage(part: Pick<ChatPart, "output" | "status" | "toolName" | "input">): string | undefined {
  if (part.status !== "done" || !part.output || isReadStep(part)) return undefined;
  const tool = basedTool(part.toolName);
  if (tool !== "create_page" && tool !== "add_row" && tool !== "create_database") return undefined;
  let text = part.output.trim();
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const data = JSON.parse(text) as { content?: { text?: unknown }[] } | { text?: unknown }[];
      const first = (Array.isArray(data) ? data : data.content)?.[0]?.text;
      if (typeof first !== "string") return undefined;
      text = first;
    } catch { return undefined; }
  }
  return createdPageID(text);
}

/** Was eine Freigabe tun würde, wenn Based keine eigene Vorschau hat: der Befehl oder die Angabe des Agenten. */
export function approvalDetail(name: string, input: JSONValue | undefined): string | undefined {
  const o = obj(input);
  if (!o || typeof o.kind !== "string") return undefined;
  if (o.kind === "execute" && !basedTool(name)) return name.trim();
  for (const v of [o.argument, o.detail]) if (typeof v === "string" && v.trim()) return v.trim();
  return undefined;
}

export interface StepGroup {
  /** Kennung des ersten Schritts (Schlüssel der Zeile). */
  id: string;
  label: string;
  /** Die Schritte dieser Zeile, in ihrer Reihenfolge; mehr als einer nur bei gleichen Leseschritten. */
  parts: ChatPart[];
}

/**
 * Schritte zu Zeilen: gleiche, fertige Leseschritte hintereinander werden eine Zeile mit Anzahl. Was wartet, läuft,
 * scheiterte, sich zurücknehmen lässt oder etwas ändert, bleibt eine eigene Zeile. `keep` hält einzelne Schritte
 * getrennt (offene Freigaben).
 */
export function groupSteps(parts: readonly ChatPart[], keep: (p: ChatPart) => boolean = () => false): StepGroup[] {
  const out: StepGroup[] = [];
  const free = (p: ChatPart) => !p.undo && !keep(p) && (p.status === "done" || p.status === "failed");
  for (const p of parts) {
    if (p.kind !== "tool") continue;
    const label = stepLabel(p.toolName, p.input);
    const last = out.at(-1);
    const before = last?.parts.at(-1);
    // Zusammen: gleiche fertige Leseschritte, und derselbe Schritt, der am selben Ziel mehrmals scheitert.
    const same = !!last && !!before && last.label === label && free(p) && free(before) && before.status === p.status
      && (p.status === "done" ? isReadStep(p) && isReadStep(before) : stepTarget(p) === stepTarget(before));
    if (same) last.parts.push(p);
    else out.push({ id: p.id, label, parts: [p] });
  }
  return out;
}
