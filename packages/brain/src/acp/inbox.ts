// BSD-223: Freigabe-Inbox für Coding-Agenten. ACP fragt per `session/request_permission`; Based prüft zuerst die
// Berechtigungen (Modus + Regeln wie im Chat, BSD-160/245), und nur was „ask“ ergibt, landet in der Inbox. Die
// Inbox ist geräteneutral: Einträge sind reine Daten, `resolve` kommt von irgendeinem Gerät (lokal oder über den
// Server); bis dahin wartet der Agent. Abbruch der Sitzung räumt ihre offenen Fragen ab.
import type { JSONValue } from "@based/core";
import { companyLimitsCli, companyVerdict } from "../agents/companyPolicy.js";
import { Permissions, type PermissionCall } from "../agents/permissions.js";

/** ACP-Werkzeugarten (`ToolKind`). */
export type AcpToolKind = "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "switch_mode" | "other";

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  /** `allow_once` | `allow_always` | `reject_once` | `reject_always` */
  kind: string;
}

export interface AcpPermissionRequest {
  sessionId: string;
  toolCallId: string;
  title: string;
  kind: string;
  /** Hauptargument (Pfad, Befehl, URL) für Regeln und Anzeige. */
  argument: string | undefined;
  /** Alle Pfade, Befehle und Adressen des Aufrufs, für die Regeln des Besitzers. */
  args?: readonly string[] | undefined;
  /** Eingabe gekürzt (2.000 Zeichen) für die Anzeige. */
  detail: string;
  options: AcpPermissionOption[];
}

export interface InboxItem extends AcpPermissionRequest {
  id: string;
  /** Anzeigename des Agenten („Claude Code“). */
  agent: string;
  createdAt: number;
}

/** Werkzeugarten, die nichts ändern. */
export const READ_ONLY_KINDS: ReadonlySet<string> = new Set(["read", "search", "think", "fetch"]);

/** Regel-Name einer ACP-Werkzeugart (Claude-Code-Stil: `Bash(npm *)`, `Edit(src/**)`, `Read`, `WebFetch`). */
export function ruleToolName(kind: string): string {
  switch (kind) {
    case "execute": return "Bash";
    case "edit": return "Edit";
    case "delete": return "Delete";
    case "move": return "Move";
    case "read": return "Read";
    case "search": return "Search";
    case "fetch": return "WebFetch";
    default: return kind === "" ? "Other" : kind[0]!.toUpperCase() + kind.slice(1);
  }
}

const str = (v: JSONValue | undefined) => (typeof v === "string" ? v : undefined);

/** Hauptargument aus `rawInput` bzw. `locations` eines ACP-Tool-Calls. */
export function toolCallArgument(toolCall: JSONValue | undefined): string | undefined {
  if (!toolCall || typeof toolCall !== "object" || Array.isArray(toolCall)) return undefined;
  const raw = toolCall.rawInput;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const k of ["command", "file_path", "path", "url", "pattern", "query"]) {
      const v = raw[k];
      if (typeof v === "string" && v !== "") return v;
      if (k === "command" && Array.isArray(v)) return v.filter((x): x is string => typeof x === "string").join(" ");
    }
  }
  const loc = Array.isArray(toolCall.locations) ? toolCall.locations[0] : undefined;
  if (loc && typeof loc === "object" && !Array.isArray(loc)) return str(loc.path);
  return undefined;
}

/** Alles, worauf eine Regel zielen kann: eine Änderung kann mehrere Dateien nennen. */
export function toolCallArguments(toolCall: JSONValue | undefined): string[] {
  if (!toolCall || typeof toolCall !== "object" || Array.isArray(toolCall)) return [];
  const raw = toolCall.rawInput && typeof toolCall.rawInput === "object" && !Array.isArray(toolCall.rawInput) ? toolCall.rawInput : {};
  const paths = (list: JSONValue | undefined) => (Array.isArray(list) ? list.flatMap((l) => (l && typeof l === "object" && !Array.isArray(l) ? [str(l.path)] : [])) : []);
  const all = [toolCallArgument(toolCall), ...["command", "file_path", "path", "url", "pattern", "query"].map((k) => str(raw[k])), ...paths(toolCall.locations), ...paths(toolCall.content)];
  return [...new Set(all.filter((x): x is string => x !== undefined && x !== ""))];
}

export type AutoDecision = { effect: "allow" | "deny"; optionId: string | undefined; reason: string } | { effect: "ask"; reason: string };

function permissionCall(req: AcpPermissionRequest, opts: { sandboxed?: boolean } = {}): PermissionCall {
  // Werkzeuge einer Verbindung melden sich mit der Art „other“; ihr Name steht im Titel.
  const name = /^mcp__[\w-]+/.exec(req.title)?.[0];
  return { tool: ruleToolName(req.kind), argument: req.argument, ...(req.args ? { args: req.args } : {}),
    // Nennt der Agent kein Ziel, das Based lesen kann, zählen einschränkende Regeln mit Muster als getroffen.
    ...(req.argument === undefined && !req.args?.length ? { argsUnknown: true } : {}), ...(name ? { names: [name] } : {}), ...(req.kind === "execute" && opts.sandboxed ? { sandboxed: true } : {}) };
}

/** Fragt hier eine Regel für alle, gilt die Antwort nur für diesen Aufruf: kein „immer erlauben“. */
export function askedOnce(req: AcpPermissionRequest): AcpPermissionRequest {
  const limited = companyVerdict(permissionCall(req), !READ_ONLY_KINDS.has(req.kind)) !== undefined
    // Ende des Plans: „immer“ schaltet die CLI in einen Modus, der nicht mehr fragt.
    || (req.kind === "switch_mode" && companyLimitsCli());
  return limited ? { ...req, options: req.options.filter((o) => o.kind !== "allow_always") } : req;
}

/**
 * Was die Berechtigungen ohne Rückfrage entscheiden. Bei „allow“/„deny“ wird die passende Option gewählt
 * (einmalig bevorzugt, „always“ nur, wenn es keine einmalige gibt) – fehlt eine passende, wird gefragt bzw.
 * abgebrochen.
 */
export function autoDecide(given: AcpPermissionRequest, permissions: Permissions, opts: { sandboxed?: boolean } = {}): AutoDecision {
  // Was die Regeln für alle nicht zulassen („immer erlauben“), darf auch ein Modus nicht von selbst wählen.
  const req = askedOnce(given);
  // BSD-411: Shell-Befehle einer Sitzung in einer Sandbox (Container) zählen als „sandboxed“ – nur dann darf ein Modus
  // sie ohne Rückfrage erlauben (Swift `PermissionCall.acp(…, sandboxed:)`); ohne Sandbox fragt „Work freely“ (BSD-403).
  const call = permissionCall(req, opts);
  let verdict = permissions.decide(call, !READ_ONLY_KINDS.has(req.kind));
  // Ein Aufruf kann mehrere Ziele nennen: eine einschränkende persönliche Regel gilt für jedes davon. Ändert er mehrere
  // Dateien, deckt eine Erlaubnis für die erste die anderen nicht mit. Bei Befehlen nennt der Agent berührte Dateien nur
  // zur Anzeige; dort zählt die Erlaubnis für den Befehl.
  const files = ["edit", "delete", "move"].includes(req.kind);
  for (const argument of req.args ?? []) {
    if (verdict.effect === "deny" || argument === req.argument) continue;
    const other = files ? permissions.decide({ ...call, argument }, true) : permissions.ownRules({ ...call, argument });
    if (other?.effect === "deny" || (other?.effect === "ask" && verdict.effect === "allow")) verdict = other;
  }
  if (verdict.effect === "ask") return { effect: "ask", reason: verdict.reason };
  const prefer = verdict.effect === "allow" ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  const opt = prefer.map((k) => req.options.find((o) => o.kind === k)).find((o) => o !== undefined);
  if (!opt && verdict.effect === "allow") return { effect: "ask", reason: verdict.reason };
  return { effect: verdict.effect, optionId: opt?.optionId, reason: verdict.reason };
}

type Listener = (items: readonly InboxItem[]) => void;

export class PermissionInbox {
  private readonly items = new Map<string, { item: InboxItem; settle: (optionId: string | undefined) => void }>();
  private readonly listeners = new Set<Listener>();
  private counter = 0;
  /** Je Start neu: eine verspätete Antwort von vor dem Neustart trifft sonst eine fremde Frage mit derselben Nummer. */
  private readonly boot = globalThis.crypto.randomUUID().slice(0, 8);

  constructor(private readonly now: () => number = Date.now) {}

  /** Offene Fragen, älteste zuerst. */
  pending(): InboxItem[] {
    return [...this.items.values()].map((e) => e.item).sort((a, b) => a.createdAt - b.createdAt);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.pending());
    return () => this.listeners.delete(fn);
  }

  /** Frage stellen; das Versprechen liefert die gewählte `optionId` oder `undefined` (abgebrochen). */
  ask(agent: string, req: AcpPermissionRequest, signal?: AbortSignal): Promise<string | undefined> {
    const id = `perm-${this.boot}-${++this.counter}`;
    return new Promise((resolve) => {
      if (signal?.aborted) { resolve(undefined); return; }
      const onAbort = () => this.settle(id, undefined);
      signal?.addEventListener("abort", onAbort, { once: true });
      this.items.set(id, {
        item: { ...req, id, agent, createdAt: this.now() },
        settle: (o) => { signal?.removeEventListener("abort", onAbort); resolve(o); },
      });
      this.emit();
    });
  }

  /** Antwort von einem Gerät. Unbekannte Option zählt als Abbruch (der Agent bekommt nie eine erfundene ID). */
  resolve(id: string, optionId: string | undefined): boolean {
    const e = this.items.get(id);
    if (!e) return false;
    const valid = optionId !== undefined && e.item.options.some((o) => o.optionId === optionId) ? optionId : undefined;
    return this.settle(id, valid);
  }

  /** Bequem: erste Option der Art („allow_once“, „reject_once“ …). */
  resolveKind(id: string, kind: string): boolean {
    const e = this.items.get(id);
    if (!e) return false;
    return this.resolve(id, e.item.options.find((o) => o.kind === kind)?.optionId);
  }

  /** Alle offenen Fragen einer Sitzung abbrechen (Sitzung beendet oder Turn gestoppt). */
  cancelSession(sessionId: string): void {
    for (const [id, e] of [...this.items]) if (e.item.sessionId === sessionId) this.settle(id, undefined);
  }

  private settle(id: string, optionId: string | undefined): boolean {
    const e = this.items.get(id);
    if (!e) return false;
    this.items.delete(id);
    e.settle(optionId);
    this.emit();
    return true;
  }

  private emit(): void {
    const list = this.pending();
    for (const l of this.listeners) l(list);
  }
}

