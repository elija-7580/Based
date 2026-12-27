// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Wie ein Werkzeug von Based im Verlauf heißt, hängt vom Agenten ab. Chat, Läufe und Ergebnis lesen es hier gleich.
import type { JSONValue } from "@based/core";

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

/**
 * Werkzeug und Angaben hinter einem Schritt. „run_tool“ ist nur die Tür zu allen weiteren Werkzeugen: gezeigt wird, was
 * dahinter läuft („Move to Trash“), nie die Tür selbst.
 */
export function toolOf(name: string, input?: JSONValue): { tool: string | undefined; args: Record<string, JSONValue> | undefined } {
  const tool = basedTool(name), given = obj(input), raw = obj(given?.rawInput);
  const args = typeof given?.kind === "string" ? obj(raw?.arguments) ?? raw : given;
  if (tool !== "run_tool" || typeof args?.name !== "string") return { tool, args };
  const inner = basedTool(args.name);
  return inner && inner !== "run_tool" ? { tool: inner, args: obj(args.args) } : { tool, args: undefined };
}
