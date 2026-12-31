// BSD-160 / BSD-50 + BSD-98 (Swift `AgentPermissions`, `PermissionLayers`): Berechtigungen wie in Claude Code –
// ein Modus (Composer-Pille: Ask / Ask before edits / Work freely) plus Regeln `allow|ask|deny Tool(muster)`,
// geschichtet global → Projekt → Agent. Vorrang: deny > ask > allow > Modus.
// Werkzeugnamen: die Chat-Werkzeuge als `based.<name>` (z. B. `based.create_page`), die Aktionen des Hauptagenten
// ebenso (`based.spawn_agent`, `based.file_to_project` …); `based.*` trifft alle. Das Muster prüft das Hauptargument
// (Seiten-ID, Projektname, Titel) als Glob (`*`, `?`, ohne Groß/Klein).
// BSD-245: Pfad-Regeln `Tool(path:Projekte/**)` prüfen den Seitenpfad des Ziels (Titel der Vorfahren mit „/“,
// wahlweise mit dem Bereich davor: `Private/…` bzw. der Teamspace-Name); `*` innerhalb eines Abschnitts, `**` über
// Abschnitte. Vorrang bleibt deny > ask > allow (sicher zuerst); unter Treffern gleicher Wirkung nennt der Grund die
// spezifischste Regel. Modus `plan`: nur lesen, Schreiben wird als Planschritt gesammelt (engine.ts).
import type { PermissionMode } from "../engine.js";
import { companyAsksBeforeChanges, companyVerdict } from "./companyPolicy.js";
import { isPageLike, pageAncestors, sectionOf, titleOf, type JSONValue, type WorkspaceStore } from "@based/core";

export type PermissionEffect = "allow" | "ask" | "deny";

export interface PermissionRule {
  effect: PermissionEffect;
  tool: string;
  pattern?: string;
}

/** Art eines Aufrufs (wie Swift `ToolCategory`); ohne Angabe leitet `toolCategoryOf` sie aus Name und `write` ab. */
export type ToolCategory = "read" | "edit" | "destructive" | "shell" | "web" | "external";

export interface PermissionCall {
  tool: string;
  argument?: string | undefined;
  category?: ToolCategory | undefined;
  /** Shell: läuft in einer Sandbox (nur dann darf ein Modus sie ohne Rückfrage erlauben). */
  sandboxed?: boolean | undefined;
  /** BSD-245: Pfade der Zielseite (siehe `pagePathCandidates`); ohne: Pfad-Regeln greifen nicht. */
  paths?: readonly string[] | undefined;
  /** Weitere Namen desselben Aufrufs; nur die Regeln für alle (companyPolicy.ts) prüfen sie. */
  names?: readonly string[] | undefined;
  /** Alle Angaben, auf die ein Muster zielen kann; nur die Regeln für alle prüfen mehr als das Hauptargument. */
  args?: readonly string[] | undefined;
  /** Pfade bzw. Angaben ließen sich nicht ermitteln: einschränkende Regeln mit Muster gelten dann als getroffen. */
  pathsUnknown?: boolean | undefined;
  argsUnknown?: boolean | undefined;
}

export const PATH_PREFIX = "path:";

/** Pfad-Glob: `**` über Abschnitte, `*`/`?` innerhalb eines Abschnitts, ohne Groß/Klein, `/` am Rand egal. */
export function pathGlobMatch(pattern: string, path: string): boolean {
  const norm = (x: string) => x.trim().replace(/^\/+|\/+$/g, "").toLowerCase();
  let re = "";
  const pat = norm(pattern);
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i]!;
    if (ch === "*" && pat[i + 1] === "*") {
      // „a/**“ trifft auch „a“ selbst; „**/b“ auch „b“.
      if (pat[i + 2] === "/") { re += "(?:.*/)?"; i += 2; }
      else if (re.endsWith("/")) { re = re.slice(0, -1) + "(?:/.*)?"; i += 1; }
      else { re += ".*"; i += 1; }
    } else if (ch === "*") re += "[^/]*";
    else if (ch === "?") re += "[^/]";
    else re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + re + "$", "s").test(norm(path));
}

export interface PermissionVerdict {
  effect: PermissionEffect;
  reason: string;
}

export const ruleText = (r: PermissionRule) => `${r.effect} ${r.tool}${r.pattern !== undefined ? `(${r.pattern})` : ""}`;

/** `*`/`?`-Glob ohne Groß/Klein. */
export function globMatch(pattern: string, text: string): boolean {
  const re = new RegExp("^" + pattern.toLowerCase().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "s");
  return re.test(text.toLowerCase());
}

/** `Tool` oder `Tool(muster)`. */
export function parseRuleSpec(effect: PermissionEffect, spec: string): PermissionRule | undefined {
  const s = spec.trim();
  if (!s) return undefined;
  const open = s.indexOf("(");
  if (open >= 0) {
    if (!s.endsWith(")")) return undefined;
    const tool = s.slice(0, open).trim();
    const arg = s.slice(open + 1, -1).trim();
    if (!tool) return undefined;
    return arg === "" || arg === "*" ? { effect, tool } : { effect, tool, pattern: arg };
  }
  return s.includes(")") ? undefined : { effect, tool: s };
}

export function parseMode(s: string): PermissionMode | undefined {
  const k = s.toLowerCase().replace(/[\s_-]/g, "");
  if (["ask", "askpermissions", "askalways"].includes(k)) return "ask";
  if (["askedits", "askbeforeedits", "default", "acceptedits"].includes(k)) return "askEdits";
  if (["free", "workfreely", "bypass", "alloweverything", "bypasspermissions"].includes(k)) return "free";
  if (["plan", "planmode", "planfirst"].includes(k)) return "plan";
  return undefined;
}

/**
 * Regeltext: eine Regel je Zeile (`allow …`, `ask …`, `deny …`; Aufzählungszeichen, `#`-Kommentare und Backticks
 * werden ignoriert), optional `mode <modus>`; oder Claude-Code-JSON `{"permissions": {"allow": [...], ...}}`.
 * Unlesbare Zeilen kommen in `errors`, statt still wegzufallen.
 */
export function parseLayer(text: string): { mode?: PermissionMode; rules: PermissionRule[]; errors: string[] } {
  const rules: PermissionRule[] = [], errors: string[] = [];
  let mode: PermissionMode | undefined;
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try {
      const v = JSON.parse(trimmed) as { permissions?: Record<string, JSONValue> } & Record<string, JSONValue>;
      const p = (v.permissions === undefined ? v : v.permissions) as Record<string, JSONValue> | null;
      if (p === null || typeof p !== "object" || Array.isArray(p)) return { rules, errors: ["permissions must be an object"] };
      for (const e of ["deny", "ask", "allow"] as const) {
        const list = p[e];
        if (list === undefined) continue;
        if (!Array.isArray(list)) { errors.push(`${e} must be a list`); continue; }
        for (const s of list) {
          const r = typeof s === "string" ? parseRuleSpec(e, s) : undefined;
          if (r) rules.push(r);
          else errors.push(String(s));
        }
      }
      if (typeof p.defaultMode === "string") mode = parseMode(p.defaultMode);
      return { ...(mode ? { mode } : {}), rules, errors };
    } catch {
      return { rules, errors: ["invalid JSON"] };
    }
  }
  for (const raw of text.split("\n")) {
    let line = raw.trim().replace(/^(- \[[ x]\] |[-*•] )/, "").replace(/`/g, "").trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    const m = /^(\w+):?\s+(.+)$/.exec(line);
    const head = m?.[1]?.toLowerCase();
    if (head === "mode") {
      const md = parseMode(m![2]!);
      if (md) mode = md;
      else errors.push(line);
      continue;
    }
    line = m?.[2] ?? "";
    const r = head === "allow" || head === "ask" || head === "deny" ? parseRuleSpec(head, line) : undefined;
    if (r) rules.push(r);
    else errors.push(raw.trim());
  }
  return { ...(mode ? { mode } : {}), rules, errors };
}

const SHELL_TOOLS = new Set(["bash", "shell", "execute"]);
const WEB_TOOLS = new Set(["webfetch", "websearch", "fetch", "web"]);

/** BSD-403 (Swift `PermissionRule.aliases`): Datei-Werkzeuge teilen `Edit`/`Write`-Regeln, `Web` deckt Abruf und Suche, `Bash` die Shell. */
export const TOOL_ALIASES: Readonly<Record<string, ReadonlySet<string>>> = {
  edit: new Set(["edit", "write", "multiedit", "notebookedit"]),
  write: new Set(["edit", "write", "multiedit", "notebookedit"]),
  web: WEB_TOOLS,
  bash: SHELL_TOOLS,
};

/**
 * Mail (11.12.2026): Werkzeuge, die im Namen des Menschen nach außen handeln und sich nicht zurücknehmen lassen.
 * Sie fragen in jedem Modus, auch gegen eine allow-Regel (anders als `alwaysAsks`, das eine allow-Regel aufhebt).
 * Der Name kommt bloß (`mail_send`, engine.ts), als `based.mail_send` (Regeln) oder `mcp__based__mail_send` an.
 */
const MUST_ASK: ReadonlyMap<string, string> = new Map([["desktop_control", "controls a native application"], ["browser_control", "operates a browser session"], ["browser_send", "sends something from a web page"], ["browser_handoff", "hands you the browser"], ["device_run", "runs a command on a computer"], ["device_files", "accesses a connected folder"], ["mail_send", "sends an email"], ["calendar_invite", "sends calendar invitations"], ["calendar_delete_event", "deletes a calendar event"], ["update_project", "changes project settings"], ["trash_project", "deletes a project"],
  // GitHub (22. 12. 2026): nichts geht ohne ausdrückliche Bestätigung nach außen.
  ["github_comment", "posts a comment on GitHub"], ["github_set_labels", "changes labels on GitHub"], ["github_close_issue", "closes an issue on GitHub"]]);

const LOCAL_APPROVALS: ReadonlyMap<string, string> = new Map([
  ["manage_commitment", "changes a deadline decision or follow-up"],
  ["python", "uses the local Python sandbox or program library"],
  ["local_app_control", "interacts with a local application"],
  ["browser_open", "opens a site in the agent browser"],
  ["browser_click", "clicks in the agent browser"],
  ["browser_fill", "fills a field in the agent browser"],
  ["browser_select", "changes a selection in the agent browser"],
  ["browser_snapshot", "reads content from the agent browser"],
]);

/** Grund, warum dieses Werkzeug nie ohne Rückfrage läuft – sonst `undefined`. */
export function mustAsk(tool: string): string | undefined {
  const name = tool.toLowerCase().replace(/^(?:based\.|mcp__based__)/, "");
  return MUST_ASK.get(name) ?? LOCAL_APPROVALS.get(name);
}

/** Art eines Aufrufs: angegeben, sonst aus dem Werkzeugnamen (Shell, Web, MCP = extern) und ob er etwas ändert. */
export function toolCategoryOf(call: PermissionCall, write = true): ToolCategory {
  if (call.category) return call.category;
  if (mustAsk(call.tool)) return "external";
  const t = call.tool.toLowerCase();
  if (SHELL_TOOLS.has(t)) return "shell";
  if (WEB_TOOLS.has(t)) return "web";
  if (!write) return "read";
  if (t.startsWith("mcp__") && !t.startsWith("mcp__based__")) return "external";
  return "edit";
}

const FOREVER = ["permanent", "empty_trash", "purge", "destroy", "delete_forever"];
const SENDS = ["send", "post", "publish", "email", "mail", "message", "tweet", "reply", "share", "invite", "transfer", "pay"];

/**
 * BSD-403 (Swift `PermissionCall.alwaysAsks`): nie durch den Modus allein erlaubt, nur durch eine ausdrückliche
 * allow-Regel – endgültig löschen, eine Inbox-Frage beantworten (entscheidet für den Nutzer, BSD-58), etwas nach
 * außen senden, Shell ohne Sandbox. Gibt den Grund zurück, sonst `undefined`.
 */
export function alwaysAsks(call: PermissionCall, write = true): string | undefined {
  const t = call.tool.toLowerCase();
  const cat = toolCategoryOf(call, write);
  const must = mustAsk(call.tool);
  if (must) return must;
  if (t.endsWith("resolve_inbox")) return "answers an inbox item";
  if (FOREVER.some((w) => t.includes(w))) return "deletes for good";
  if (cat === "external" && SENDS.some((w) => t.includes(w))) return "sends something out";
  if (cat === "shell" && !call.sandboxed) return "shell outside a sandbox";
  return undefined;
}

// The agenda also includes Based events. Respect restrictive rules across
// overlapping read paths without ever extending an allow to another tool.
function restrictCalendarRead(name: string, want: string): boolean {
  const match = /^(based\.|mcp__based__)?(calendar_events|workspace_calendar_find|workspace_calendar_free)$/.exec(name);
  if (!match) return false;
  const names = match[2] === "calendar_events" ? ["workspace_calendar_find"] :
    match[2] === "workspace_calendar_free" ? ["calendar_events", "workspace_calendar_find"] : ["calendar_events"];
  return names.some((n) => globMatch(want, (match[1] ?? "") + n));
}

export function ruleMatches(r: PermissionRule, call: PermissionCall): boolean {
  const name = call.tool.toLowerCase(), want = r.tool.toLowerCase();
  if (!(TOOL_ALIASES[want]?.has(name) ?? false) && !globMatch(want, name)
    && (r.effect === "allow" || !restrictCalendarRead(name, want))) return false;
  if (r.pattern === undefined) return true;
  if (r.pattern.toLowerCase().startsWith(PATH_PREFIX)) {
    if (call.pathsUnknown && r.effect !== "allow") return true;
    const pat = r.pattern.slice(PATH_PREFIX.length);
    return (call.paths ?? []).some((p) => pathGlobMatch(pat, p));
  }
  if (call.argsUnknown && r.effect !== "allow") return true;
  if (call.argument === undefined) return false;
  if (SHELL_TOOLS.has(name)) {
    // Claude Code: `cmd:*` = Präfix des Befehls an einer Wortgrenze (`git status:*` trifft nicht `git statusx`).
    const cmd = call.argument.trim();
    // Einschränkende Regeln prüfen auch jeden Teil einer Befehlskette und lassen sich nicht mit Tabs oder doppelten
    // Leerzeichen umgehen. „allow“ bleibt wörtlich, sonst erlaubte `git status:*` auch, was hinter einem Umbruch steht.
    const pattern = r.pattern, prefix = pattern.endsWith(":*") ? pattern.slice(0, -2).trim() : undefined;
    const hit = (c: string) => (prefix === undefined ? globMatch(pattern, c) : c === prefix || c.startsWith(prefix + " "));
    return hit(cmd) || (r.effect !== "allow" && [cmd, ...cmd.split(/[;&|\r\n()`{}]+/)].some((c) => hit(c.trim().replace(/\s+/g, " "))));
  }
  return globMatch(r.pattern, call.argument);
}

const STRENGTH: Record<PermissionEffect, number> = { allow: 0, ask: 1, deny: 2 };
/** Das strengere Urteil; bei Gleichstand das persönliche. */
function stricter(own: PermissionVerdict | undefined, company: PermissionVerdict | undefined): PermissionVerdict | undefined {
  return company && (!own || STRENGTH[company.effect] > STRENGTH[own.effect]) ? company : own;
}

/** Wie genau eine Regel ist (für den Grund): feste Zeichen im Muster, dann im Werkzeugnamen. */
const specificity = (r: PermissionRule) => (r.pattern ?? "").replace(/[*?]/g, "").length * 1000 + r.tool.replace(/[*?]/g, "").length;

/**
 * Persönliche Berechtigungen. Die Regeln des Besitzers für alle (companyPolicy.ts) sind in jedem Urteil schon
 * enthalten, deshalb gelten sie an jeder Stelle, die hier fragt. Sie können ein Urteil nur verschärfen.
 */
export class Permissions {
  constructor(private readonly ownMode: PermissionMode = "askEdits", readonly rules: readonly PermissionRule[] = []) {}

  /** Der geltende Modus: „Work freely“ gibt es nicht, solange für alle „vor Änderungen fragen“ gilt. */
  get mode(): PermissionMode {
    return this.ownMode === "free" && companyAsksBeforeChanges() ? "askEdits" : this.ownMode;
  }

  static from(text: string, mode: PermissionMode = "askEdits"): Permissions {
    const l = parseLayer(text);
    return new Permissions(l.mode ?? mode, l.rules);
  }

  /** Eine genauere Schicht (Projekt, Agent): Regeln kommen dazu, ihr Modus gewinnt, wenn gesetzt. */
  layered(text: string | undefined): Permissions {
    if (!text?.trim()) return this;
    const l = parseLayer(text);
    return new Permissions(l.mode ?? this.ownMode, [...this.rules, ...l.rules]);
  }

  /**
   * Nur was die Regeln sagen (`undefined`: keine Regel greift). `write: false` nur, wenn der Aufruf sicher nichts
   * ändert oder danach noch einmal geprüft wird (`executeTool`); sonst zählt er für „vor Änderungen fragen“.
   */
  ruleVerdict(call: PermissionCall, write = true): PermissionVerdict | undefined {
    return stricter(this.ownRules(call), companyVerdict(call, write));
  }

  /** Nur die persönlichen Regeln, ohne die für alle (für Stellen, die beide getrennt behandeln: mcp.ts). */
  ownRules(call: PermissionCall): PermissionVerdict | undefined {
    const hits = this.rules.filter((r) => ruleMatches(r, call));
    for (const e of ["deny", "ask", "allow"] as const) {
      const same = hits.filter((h) => h.effect === e);
      if (same.length === 0) continue;
      const r = same.reduce((a, b) => (specificity(b) > specificity(a) ? b : a));
      // Eine allow-Regel hebt die Rückfrage vor dem Senden einer Mail nicht auf.
      const must = e === "allow" ? mustAsk(call.tool) : undefined;
      if (must) return { effect: "ask", reason: `always asks (${must})` };
      return { effect: e, reason: `rule “${ruleText(r)}”` };
    }
    return undefined;
  }

  /** Urteil für einen Werkzeugaufruf: Regeln, sonst Modus (`write` = ändert etwas). */
  decide(call: PermissionCall, write: boolean): PermissionVerdict {
    const own = this.ownDecision(call, write);
    return stricter(own, companyVerdict(call, write)) ?? own;
  }

  private ownDecision(call: PermissionCall, write: boolean): PermissionVerdict {
    const r = this.ownRules(call);
    if (r) return r;
    const must = mustAsk(call.tool);
    if (must && this.mode !== "plan") return { effect: "ask", reason: `always asks (${must})` };
    if (!write) return { effect: "allow", reason: `${this.mode} mode` };
    if (this.mode === "free") {
      const why = alwaysAsks(call, write);
      return why ? { effect: "ask", reason: `always asks (${why})` } : { effect: "allow", reason: `${this.mode} mode` };
    }
    if (this.mode === "plan") return { effect: "deny", reason: "plan mode (recorded as a plan step)" };
    return { effect: "ask", reason: this.mode === "ask" ? "ask mode" : "ask before edits" };
  }
}

/** Hauptargument eines Aufrufs (für Muster). */
export function mainArgument(input: JSONValue | Record<string, unknown>): string | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
  const o = input as Record<string, unknown>;
  for (const k of ["page_id", "database_id", "projectName", "projectID", "title", "query", "id"]) {
    if (typeof o[k] === "string") return o[k];
  }
  return undefined;
}

const PAGE_KEYS = ["page_id", "row_id", "taskID", "databaseID", "parent_id", "block_id", "id", "parent", "database_id", "view_id", "board"] as const;
const strings = (v: unknown): string[] => (typeof v === "string" && v !== "" ? [v] : Array.isArray(v) ? v.flatMap((x) => (typeof x === "string" && x !== "" ? [x] : [])) : []);
const asRecord = (v: unknown) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined);

/** Alle Seiten, die ein Aufruf nennt (Ziel, Elternseite, Nachbarseite, `ids`, einzelne Zeilen), für die Regeln des Besitzers. */
export function touchedPages(input: unknown): string[] {
  const o = asRecord(input);
  if (!o) return [];
  const rows = Array.isArray(o.rows) ? o.rows.flatMap((r) => { const row = asRecord(r); return row ? PAGE_KEYS.flatMap((k) => strings(row[k])) : []; }) : [];
  return [...new Set([...PAGE_KEYS.flatMap((k) => strings(o[k])), ...[o.before, o.after].flatMap(strings).filter((x) => !/^\d{4}-\d{2}/.test(x)), ...strings(o.ids), ...rows])];
}

/** Alle Angaben eines Aufrufs, auf die das Muster einer Regel zielen kann (nicht der Inhalt einer Seite). */
export function ruleArguments(input: unknown): string[] {
  const o = asRecord(input);
  if (!o) return [];
  // Empfänger stehen auch als Liste in einem Text („Ann <ann@x.org>, bob@y.org“): jede Adresse zählt für sich.
  const people = ["to", "cc", "bcc", "guests", "attendees"].flatMap((k) => strings(o[k])).flatMap((s) => [s, ...(s.match(/[^\s,;<>"]+@[^\s,;<>"]+/g) ?? [])]);
  return [...new Set([...["page_id", "database_id", "projectName", "projectID", "project_id", "project", "title", "name", "query", "id", "ids", "url", "command", "path"].flatMap((k) => strings(o[k])), ...people])];
}

/** Zielseite eines Aufrufs (für Pfad-Regeln): die Seite selbst oder die Elternseite, unter der etwas entsteht. */
export function targetPage(input: JSONValue | Record<string, unknown>): string | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
  const o = input as Record<string, unknown>;
  // `id`/`parent`: die Namen der einen Werkzeug-Schicht (docs/agent-parity.md); die älteren gehen weiter. Auch die ID
  // einer Datenbank oder Ansicht zählt – `pagePathCandidates` findet die Seite, auf der sie liegt.
  for (const k of PAGE_KEYS) if (typeof o[k] === "string" && o[k] !== "") return o[k];
  return undefined;
}

/**
 * Pfade einer Seite für Pfad-Regeln: Titel von oben nach unten mit „/“ (ohne Bereich) und dieselbe Kette mit dem
 * Bereich davor („Private/…“ oder der Teamspace-Name). Für einen Block die Seite, die ihn enthält. `[]` = unbekannt.
 */
export function pagePathCandidates(store: WorkspaceStore, id: string): string[] {
  // Datenbank oder Ansicht → der Block, an dem die Datenbank hängt
  const dbBlock = store.databases.get(id)?.blockID ?? store.views.get(id)?.blockID;
  let page = store.blocks.get(dbBlock ?? id);
  for (let n = 0; n < 10_000 && page && !isPageLike(page) && page.parent.startsWith("b:"); n++) page = store.blocks.get(page.parent.slice(2));
  if (!page) return [];
  const chain = [...pageAncestors(store, page.id), page.id];
  const path = chain.map((x) => titleOf(store, x).replaceAll("/", "∕") || "Untitled").join("/");
  const top = store.blocks.get(chain[0]!);
  const section = top ? sectionOf(store, top) : { kind: "private" as const };
  const sectionName = section.kind === "teamspace" ? (store.workspace.teamspaces ?? []).find((t) => t.id === section.id)?.name ?? "Teamspace" : "Private";
  return [path, `${sectionName}/${path}`];
}
