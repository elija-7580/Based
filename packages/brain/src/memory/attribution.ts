// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Etappe 7 (Plan „Based benutzbar machen“, 12.12.2026): Gedächtnis je Agent. Merkt sich ein Agent in seinem Lauf etwas
// (`remember`, direkt oder über `run_tool`), trägt die Memory, wer es war („Saved by:“). Der Reiter „Memory“ am Agenten
// zeigt genau diese, mit Quelle, zum Bearbeiten und Löschen. Gilt für Läufe mit Werkzeugen von Based (App und Server);
// Läufe über ein CLI-Abo rufen Werkzeuge per MCP und bleiben ohne Zuordnung.
import type { JSONValue } from "@based/core";
import type { ToolHost } from "../engine.js";
import { RUN_TOOL } from "../tools/gateway.js";

type Obj = Record<string, JSONValue>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Setzt `saved_by` in jedem `remember`-Aufruf (überschreibt, was das Modell selbst angibt). */
export function withSavedBy(name: string, input: JSONValue, agent: { id: string; name: string }): JSONValue {
  const by = { id: agent.id, name: agent.name };
  if (name === "remember") return { ...(isObj(input) ? input : {}), saved_by: by };
  if (name !== RUN_TOOL || !isObj(input) || input.name !== "remember") return input;
  let args: JSONValue = input.args ?? {};
  if (typeof args === "string") { try { args = JSON.parse(args) as JSONValue; } catch { return input; } }
  return { ...input, args: { ...(isObj(args) ? args : {}), saved_by: by } };
}

export function attributeMemories(host: ToolHost, agent: { id: string; name: string }): ToolHost {
  return {
    specs: host.specs,
    ...(host.listed ? { listed: host.listed } : {}),
    isWrite: (n) => host.isWrite(n),
    call: (n, input, signal) => host.call(n, withSavedBy(n, input, agent), signal),
  };
}
