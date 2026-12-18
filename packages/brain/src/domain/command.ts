// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gemeinsame fachliche Befehle (Elija 12.12.2026, docs/architecture/domain-commands.md). Web, CLI, MCP und Agenten
// sollen dieselben Operationen benutzen, statt je eigene Wege zum Store zu bauen. Ein Befehl beschreibt sich selbst:
//
//   name            „task.assign“ – stabil, wird in Adaptern, Logs und Freigabelisten genannt
//   permission      welche Fähigkeit der Aufrufer braucht (der Adapter hat eine feste Liste, siehe `CommandContext`)
//   effect          was er höchstens bewirkt: nichts, den Workspace, einen Agenten-Lauf oder etwas außerhalb
//   repeat          was bei Mehrfachausführung passiert (gleiche Eingabe zweimal)
//   input           zod-Schema; Eingaben werden geprüft, bevor irgendetwas gelesen oder geschrieben wird
//   run             die Fachlogik – ruft die bestehenden Funktionen (assignTask, addTaskComment, setValue …) auf
//
// Ergebnisse sind Werte, keine Ausnahmen: `{ ok: true, value, changed }` oder `{ ok: false, error }` mit einem
// maschinenlesbaren `code` und einem Satz für Menschen. Ausnahmen gibt es nur bei unerwarteten Fehlern des Stores.
// Bewusst schlank: kein Bus, keine Middleware, kein Undo-System – das bleibt beim Store.
import { z } from "zod";
import type { WorkspaceStore } from "@based/core";
import type { AgentStore } from "../agents/store.js";

/**
 * Fähigkeiten, die ein Befehl verlangen kann. Ein Adapter (Web, CLI, MCP, Agent) bekommt eine feste Liste; ein
 * Tastenkürzel oder ein Prompt erteilt keine zusätzliche. Offene Aufzählung für spätere Bereiche.
 */
export type Permission =
  /** Aufgaben, Läufe, Projekte lesen. */
  | "tasks.read"
  /** Aufgaben ändern (Status, Kommentare). */
  | "tasks.write"
  /** Einen Agenten oder Squad an die Arbeit setzen (legt Läufe an, kann Kosten verursachen). */
  | "agents.assign";

/**
 * Höchste Außenwirkung eines Befehls. `agentRun`: es entsteht ein wartender Lauf; was der Agent darin tut, prüfen
 * weiterhin seine eigenen Regeln und Freigaben (permissions.ts, safety.ts). `external` (Mail senden, Kalender …)
 * kommt in diesem Satz noch nicht vor und ist immer freigabepflichtig.
 */
export type CommandEffect = "none" | "workspace" | "agentRun" | "external";

/**
 * Mehrfachausführung derselben Eingabe:
 * - `safe`: liest nur.
 * - `idempotent`: der zweite Aufruf ändert nichts und meldet `changed: false`.
 * - `deduplicated`: der Befehl erkennt eine schon bestehende Wirkung (z. B. einen Lauf) und gibt sie zurück.
 * - `keyed`: nur mit einer vom Aufrufer vergebenen Kennung (`id`) wiederholbar; ohne sie entsteht je Aufruf etwas Neues.
 */
export type RepeatRule = "safe" | "idempotent" | "deduplicated" | "keyed";

/** Wer den Befehl auslöst. Für Protokolle und Regeln (z. B. Erwähnungen durch Agenten), nicht für Rechte. */
export interface Actor {
  kind: "user" | "agent" | "mcp" | "cli" | "routine";
  /** Agent-ID, Client-Name … */
  id?: string;
}

export interface CommandContext {
  store: WorkspaceStore;
  agents: AgentStore;
  actor: Actor;
  /** Fähigkeiten dieses Aufrufers. Fehlt eine, antwortet der Befehl mit `forbidden`, ohne etwas zu lesen. */
  permissions: ReadonlySet<Permission>;
}

/** Maschinenlesbare Fehlergründe. Offen: Befehle können eigene ergänzen. */
export type CommandErrorCode =
  | "invalid-input"
  | "forbidden"
  | "read-only"
  | "not-found"
  | "not-a-task"
  | "untitled"
  | "task-closed"
  | "no-status"
  | "unknown-status"
  | "invalid-assignee"
  | "unknown-agent"
  | "unknown-squad"
  | "scope"
  | "empty"
  | "conflict"
  | (string & {});

export interface CommandError {
  code: CommandErrorCode;
  /** Ein Satz für Menschen (Englisch wie die übrigen Fehlertexte in der App). */
  message: string;
  /** Bei `invalid-input`: welches Feld. */
  field?: string;
}

export type CommandResult<T> = { ok: true; value: T; changed: boolean } | { ok: false; error: CommandError };

export interface CommandDef<I, O> {
  name: string;
  summary: string;
  permission: Permission;
  effect: CommandEffect;
  repeat: RepeatRule;
  input: z.ZodType<I>;
  run: (ctx: CommandContext, input: I) => CommandResult<O>;
}

/** Irgendein Befehl (für Listen und Adapter). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyCommand = CommandDef<any, any>;

export const ok = <T>(value: T, changed = true): CommandResult<T> => ({ ok: true, value, changed });
export const fail = <T = never>(code: CommandErrorCode, message: string, field?: string): CommandResult<T> => ({ ok: false, error: { code, message, ...(field ? { field } : {}) } });

/** Schreibschutz einheitlich: geteilter Workspace als Gast, Speicher voll … */
export const READ_ONLY_MESSAGE = "This workspace is read-only.";

export function defineCommand<I, O>(def: CommandDef<I, O>): CommandDef<I, O> {
  return def;
}

/**
 * Einen Befehl ausführen: Berechtigung, Eingabe, Schreibschutz (für alles mit Wirkung), dann `run`. Unbekannte
 * Felder in der Eingabe werden abgelehnt, damit Tippfehler in Adaptern auffallen.
 */
export function execute<I, O>(def: CommandDef<I, O>, ctx: CommandContext, raw: unknown): CommandResult<O> {
  if (!ctx.permissions.has(def.permission)) return fail("forbidden", `Not allowed: ${def.name} needs “${def.permission}”.`);
  const parsed = def.input.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail("invalid-input", issue?.message ?? "Invalid input.", issue?.path.join(".") || undefined);
  }
  if (def.effect !== "none" && ctx.store.isReadOnly) return fail("read-only", READ_ONLY_MESSAGE);
  return def.run(ctx, parsed.data);
}

/** Beschreibung für Adapter (MCP-Werkzeuglisten, ⌘K, CLI-Hilfe) ohne die Funktion selbst. */
export interface CommandInfo {
  name: string;
  summary: string;
  permission: Permission;
  effect: CommandEffect;
  repeat: RepeatRule;
  /** JSON-Schema der Eingabe (zod 4). */
  inputSchema: unknown;
}

export function describeCommand(def: AnyCommand): CommandInfo {
  return { name: def.name, summary: def.summary, permission: def.permission, effect: def.effect, repeat: def.repeat, inputSchema: z.toJSONSchema(def.input, { io: "input", unrepresentable: "any" }) };
}
