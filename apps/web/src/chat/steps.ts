// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Schritte eines Agenten im Chat in normaler Sprache (Elijá, 24.12.2026: „Die einzelnen Schritte, das schaut
// ganz schlimm aus“). Ein Werkzeug heißt, was es tut („Read mail“), nicht wie es im Protokoll steht
// („based: mail_list execute“); gleiche Schritte hintereinander stehen einmal mit Anzahl. Rein, ohne DOM.
import { createdPageID } from "./artifacts.js";
import { basedTool, BRAIN_TOOL_LABELS, toolOf, toolSummary, type ChatPart, type JSONValue, type ToolCall } from "@based/brain";

export { basedTool, toolOf };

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
  more_tools: "Look up tools", run_tool: "Work in Based",
  page_history: "Version history", read_version: "Read version", restore_version: "Restore version",
  // Websuche und Deep Research (nach Odysseus)
  web_search: "Search the web", web_fetch: "Read web page", browser_go: "Open web page", browser_page: "Work on web page", browser_type: "Fill in web page", browser_send: "Send from web page", browser_handoff: "Hand over the browser", research_plan: "Plan research", research_notes: "Take notes",
  get_workspace: "Read workspace", update_workspace: "Update workspace", create_teamspace: "Create teamspace", update_teamspace: "Update teamspace", delete_teamspace: "Delete teamspace",
  // Bereiche
  mail_list: "Read inbox", mail_read: "Read mail", mail_search: "Search mail", mail_send: "Send mail", mail_draft: "Draft mail", mail_reply: "Reply to mail",
  overview: "Read overview", get_project: "Read project", trash_project: "Ask to delete project", restore_project: "Restore project", open_link: "Open link", list_team: "List agents", list_suggestions: "List suggestions", add_suggestion: "Add suggestion",
  crm_search: "Search customers", crm_get: "Read customer", crm_summary: "Read customers",
  apps_list: "List apps", app_get: "Read app", app_create: "Create app", app_edit: "Change app", app_delete: "Delete app",
  drive_list: "List files", drive_read: "Read file", computer_list: "List folder", computer_read: "Read file",
  cloud_drive_list: "List cloud files", cloud_drive_read_text: "Read cloud file", cloud_drive_create_text: "Create cloud file", cloud_drive_edit_text: "Change cloud file",
  secret_list: "List saved sign-ins", secret_request: "Ask for a sign-in", secret_get: "Read from a service", secret_send: "Send to a service", secret_ssh: "Run on a server",
  ...BRAIN_TOOL_LABELS,
};

/** Wörter, die sagen, was ein Werkzeug tut; im Namen stehen sie vorn oder hinten („mail_list“, „list_pages“). */
const VERBS = new Set(["list", "read", "get", "search", "find", "query", "create", "add", "update", "edit", "delete", "remove", "send", "draft", "move", "open", "run", "set", "start", "stop", "assign", "save", "load", "recall"]);
/** Davon ändern diese nichts: solche Schritte dürfen eingeklappt und zusammengefasst werden. */
const READS = new Set(["list", "read", "get", "search", "find", "query", "load", "recall"]);
const READ_NAMES = new Set(["backlinks", "based_guide", "more_tools", "database_schema", "page_history", "overview", "web_search", "web_fetch", "research_plan", "research_notes", "calendar_events", "workspace_calendar_free", "semantic_search", "related_pages", "crm_summary"]);
/** Heißt wie Lesen, ändert aber etwas. */
const WRITE_NAMES = new Set(["find_replace"]);
/** ACP: Arten eines Schritts, die nur lesen. „execute“ sagt nichts: so heißt dort jeder Aufruf eines Based-Werkzeugs. */
const READ_KINDS = new Set(["read", "search", "fetch", "think"]);

const obj = (v: JSONValue | undefined): Record<string, JSONValue> | undefined => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : undefined);

/** „crm_pipeline_list“ → „List crm pipeline“; ohne erkennbares Tätigkeitswort bleibt die Reihenfolge. */
export function humanize(tool: string): string {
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

export const COMMAND_LABEL = "Run command";
/** Wie der Schritt für Menschen heißt. Ein Shell-Befehl heißt „Run command“, der Befehl selbst ist das Ziel. */
export function stepLabel(name: string, input?: JSONValue): string {
  if (isCommand({ toolName: name, input: input ?? null })) return COMMAND_LABEL;
  const { tool } = toolOf(name, input);
  if (tool) return LABELS[tool] ?? humanize(tool);
  const title = name.trim();
  // Codex prüft riskante Schritte selbst nach („Guardian Review“).
  if (/^guardian review$/i.test(title)) return "Safety review";
  return title || "Step";
}

/** Der Befehl aus dem rohen Aufruf. Der Titel eines Agenten kann ihn auch nur beschreiben. */
function rawCommand(input: JSONValue | undefined): string | undefined {
  const command = obj(obj(input)?.rawInput)?.command;
  const text = Array.isArray(command) ? command.filter((x) => typeof x === "string").join(" ") : command;
  return typeof text === "string" && text.trim() ? text.trim() : undefined;
}

const MAILS = new Set(["mail_send", "mail_draft"]);

/** Woran der Schritt arbeitet (Titel, Suchwort, Pfad, Befehl). Nie die Art aus dem Protokoll („execute“). */
export function stepTarget(part: Pick<ChatPart, "detail" | "input" | "toolName"> & Partial<Pick<ChatPart, "output" | "status">>): string {
  const asked = part.status ? requestOf(part as ChatPart) : undefined;
  if (asked) return asked.title;
  const input = obj(part.input);
  const kind = acpKind(part.input);
  if (basedTool(part.toolName) === "run_tool") {
    const { tool, args } = toolOf(part.toolName, part.input);
    if (!args) return "";
    return MAILS.has(tool ?? "") ? [args.subject, args.to].find((v): v is string => typeof v === "string" && !!v.trim()) ?? "" : toolSummary(args);
  }
  // Eine Mail heißt nach ihrem Betreff oder Empfänger, nie nach der Kennung der Mail, die sie beantwortet.
  if (input && MAILS.has(basedTool(part.toolName) ?? "") && !kind) return [input.subject, input.to].find((v): v is string => typeof v === "string" && !!v.trim()) ?? "";
  if (input && kind !== undefined && ("rawInput" in input || "path" in input || Object.keys(input).length === 1)) {
    // Schritt eines ACP-Agenten: `kind` ist die Art, das Ziel steht in `path` oder im rohen Aufruf.
    const raw = obj(input.rawInput);
    const args = obj(raw?.arguments) ?? raw;
    if (isCommand(part)) {
      // Wofür der Befehl da ist, sagt mehr als der Befehl. Wartet er auf ein Ja, steht immer der Befehl selbst da.
      if (part.status === "waiting") return rawCommand(part.input) ?? part.toolName.trim();
      return typeof raw?.description === "string" && raw.description.trim() ? raw.description.trim() : part.toolName.trim();
    }
    if (typeof input.path === "string" && input.path) return input.path;
    return args ? toolSummary(args) : "";
  }
  return part.detail;
}

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Das Ziel zum Lesen: Eine Seite heißt nach ihrem Titel. Eine Kennung, zu der es keinen gibt, sagt niemandem etwas. */
export const targetName = (target: string, title: (id: string) => string | undefined): string => (ID.test(target) ? title(target) ?? "" : target);

/** Woran gleiche Schritte einer Zeile arbeiteten, jedes einmal. Ein roher Befehl ist kein Ziel zum Lesen: Er steht aufgeklappt. */
export const groupTarget = (parts: readonly ChatPart[], name: (target: string) => string): string =>
  [...new Set(parts.map((p) => { const target = stepTarget(p); return isCommand(p) && target === p.toolName.trim() ? "" : name(target); }).filter(Boolean))].join(", ");

/** Liest der Schritt nur? Unbekanntes gilt als Änderung und bleibt sichtbar. */
export function isReadStep(part: Pick<ChatPart, "toolName" | "input">): boolean {
  if (isCommand(part)) return false;
  const { tool } = toolOf(part.toolName, part.input);
  if (tool) {
    if (WRITE_NAMES.has(tool)) return false;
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
  const { tool } = toolOf(part.toolName, part.input);
  if (tool !== "create_page" && tool !== "add_row" && tool !== "create_database") return undefined;
  const text = plainOutput(part.output);
  return text ? createdPageID(text) : undefined;
}

/** Die Antwort eines Werkzeugs als Text: ohne MCP-Umschlag und ohne den Codezaun, den manche Agenten darum setzen. */
export function plainOutput(output: string): string {
  let text = output.trim();
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const data = JSON.parse(text) as { content?: { text?: unknown }[] } | { text?: unknown }[];
      const first = (Array.isArray(data) ? data : data.content)?.[0]?.text;
      if (typeof first === "string") text = first.trim();
    } catch { /* kein Umschlag */ }
  }
  return /^(`{3,})[^\n`]*\n([\s\S]*?)\n?\1$/.exec(text)?.[2] ?? text;
}

/**
 * Hat der Schritt nichts getan, sondern den Menschen gefragt? Dann die Kennung der Rückfrage (tools/requests.ts). Nur
 * bei Based-Werkzeugen, die etwas ändern: in einer gelesenen Seite kann derselbe Satz von jemand anderem stehen. Was
 * wirklich gefragt ist, liest die Freigabe immer aus dem Record, nie aus diesem Text.
 */
export function requestOf(part: Pick<ChatPart, "output" | "toolName" | "input">): { id: string; title: string } | undefined {
  if (!part.output?.includes("(request ") || !basedTool(part.toolName) || isCommand(part) || isReadStep(part)) return undefined;
  const m = /^(?:Asked the user in [^\n(]{1,120}|Already asked) \(request ([\w-]{8,64})\)(?:: “([^\n]*?)”\. The request waits)?/.exec(plainOutput(part.output));
  return m ? { id: m[1]!, title: m[2] ?? "" } : undefined;
}

/** Bat der Schritt um einen Zugang (`secret_request`)? Dann die Kennung der Bitte; was gefragt ist, sagt der Server. */
export function secretAskOf(part: Pick<ChatPart, "output" | "toolName" | "input">): string | undefined {
  if (!part.output?.includes("(secret ") || toolOf(part.toolName, part.input).tool !== "secret_request") return undefined;
  return /^(?:Asked|Already asked) the user \(secret ([\w-]{36})\)/.exec(plainOutput(part.output))?.[1];
}

/** Ein Befehl in der Shell, kein Werkzeug von Based. */
export const isCommand = (part: Pick<ChatPart, "toolName" | "input">): boolean =>
  // Ein Befehl aus einem Wort („ls“) sieht aus wie ein Werkzeugname; im rohen Aufruf steht er als Befehl.
  acpKind(part.input) === "execute" && (!basedTool(part.toolName) || obj(obj(part.input)?.rawInput)?.command !== undefined);

/** Was eine Freigabe tun würde, wenn Based keine eigene Vorschau hat: der Befehl oder die Angabe des Agenten. */
export function approvalDetail(name: string, input: JSONValue | undefined): string | undefined {
  const o = obj(input);
  if (!o || typeof o.kind !== "string") return undefined;
  const tool = basedTool(name);
  // Zuerst, was wirklich liefe. Der Titel gilt nur ohne diese Angabe, auch bei einem Befehl aus einem Wort („ls“).
  const command = o.kind === "execute" ? [o.argument, rawCommand(input), tool === undefined || tool === name.trim() ? name : undefined] : [o.argument];
  for (const v of [...command, o.detail]) if (typeof v === "string" && v.trim()) return v.trim();
  return undefined;
}

/** Woran ein Schritt arbeitet, der vielleicht auf ein Ja wartet: Dann gilt der festgelegte Aufruf (bei einer Antwort steht erst dort der Betreff). */
export function waitingTarget(part: ChatPart, approval: { call: Pick<ToolCall, "name" | "arguments">; preview?: string } | undefined): string {
  if (!approval) return stepTarget(part);
  const { name, arguments: input } = approval.call;
  const command = isCommand(part) && !approval.preview ? approvalDetail(name, input) : undefined;
  return command ?? stepTarget(basedTool(name) && !acpKind(input) ? { ...part, input } : part);
}

/** Name der Zeile, wenn der Schritt um Erlaubnis bat statt zu handeln. */
export const ASKED = "Asked for approval";

export interface StepGroup {
  /** Kennung des ersten Schritts (Schlüssel der Zeile). */
  id: string;
  label: string;
  /** Die Schritte dieser Zeile, in ihrer Reihenfolge. */
  parts: ChatPart[];
}

/**
 * Schritte zu Zeilen: gleiche, fertige Leseschritte hintereinander werden eine Zeile mit Anzahl, ebenso Befehle (auch
 * gescheiterte: der Agent versucht es dann anders) und Rückfragen an den Menschen. Was wartet, läuft, sich
 * zurücknehmen lässt oder in Based etwas ändert, bleibt eine eigene Zeile. `keep` hält einzelne Schritte
 * getrennt (offene Freigaben).
 */
export function groupSteps(parts: readonly ChatPart[], keep: (p: ChatPart) => boolean = () => false): StepGroup[] {
  const out: StepGroup[] = [];
  const free = (p: ChatPart) => !p.undo && !keep(p) && (p.status === "done" || p.status === "failed");
  for (const p of parts) {
    if (p.kind !== "tool") continue;
    const label = requestOf(p) ? ASKED : stepLabel(p.toolName, p.input);
    const last = out.at(-1);
    const before = last?.parts.at(-1);
    // Zusammen: gleiche fertige Leseschritte, und derselbe Schritt, der am selben Ziel mehrmals scheitert.
    const same = !!last && !!before && last.label === label && free(p) && free(before) && (label === ASKED || (isCommand(p) && isCommand(before))
      || (before.status === p.status && (p.status === "done" ? isReadStep(p) && isReadStep(before) : stepTarget(p) === stepTarget(before))));
    if (same) last.parts.push(p);
    else out.push({ id: p.id, label, parts: [p] });
  }
  return out;
}
