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
export function withSavedBy(name: string, input: JSONValue, agent: { id: string; name: string; runID?: string | undefined }): JSONValue {
  const by = { id: agent.id, name: agent.name };
  const attributed = (args: JSONValue) => {
    const data = isObj(args) ? args : {};
    const detail = agent.runID ? [typeof data.detail === "string" ? data.detail : "", `Run: [Open run](based://run/${encodeURIComponent(agent.runID)})`].filter(Boolean).join("\n\n") : undefined;
    return { ...data, ...(detail ? { detail } : {}), saved_by: by };
  };
  if (name === "remember") return attributed(input);
  if (name !== RUN_TOOL || !isObj(input) || input.name !== "remember") return input;
  let args: JSONValue = input.args ?? {};
  if (typeof args === "string") { try { args = JSON.parse(args) as JSONValue; } catch { return input; } }
  return { ...input, args: attributed(args) };
}

export function attributeMemories(host: ToolHost, agent: { id: string; name: string; runID?: string | undefined }): ToolHost {
  return {
    specs: host.specs,
    ...(host.listed ? { listed: host.listed } : {}),
    isWrite: (n) => host.isWrite(n),
    asks: (n) => host.asks?.(n) ?? false,
    preapproved: (n, input) => host.preapproved?.(n, input) ?? false,
    recordsWrites: (n) => host.recordsWrites?.(n) ?? false,
    parallel: (n) => host.parallel?.(n) ?? false,
    settle: async (n, input, signal) => await host.settle?.(n, input, signal) ?? input,
    call: (n, input, signal) => host.call(n, withSavedBy(n, input, agent), signal),
  };
}
