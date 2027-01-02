// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachweise für die unabhängige Prüfung (ADR 0020, #793/#918): Befehle, die Based im Lauf selbst beobachtet hat, mit
// Ausgabe und Ausgang. Was ein Schritt nur erzählt, steht nicht hier. Based ruft dafür weder Git noch das Netz auf und
// sucht nicht nach Wörtern: Der Prüfer nennt die Art seines Belegs, und Based kontrolliert, ob es ihn wirklich gibt.
import type { JSONValue } from "@based/core";
import { isKnownChatEvent, type StoredChatEvent } from "../events.js";
import { toolOf } from "../tools/toolNames.js";
import { TOOL_ALIASES } from "./permissions.js";
import type { ReviewItem, RunLookup } from "./planReview.js";

/** Ein beendeter Befehl eines geprüften Schritts. */
export interface RunReceipt {
  /** Kennung innerhalb des Laufs („r1“). */
  id: string;
  command: string;
  /** Ende der Ausgabe. */
  output: string;
  /** Ohne Fehler beendet, und die Ausgabe zeigt etwas. */
  ok: boolean;
  /** Anfang der Ausgabe fehlt. */
  cut?: true;
  /** Nach dem Beginn des Befehls hat der Lauf Dateien geändert: Er belegt den Endstand nicht. */
  changed?: true;
}

/** Nachweise am Lauf. Schreibt nur der Runner, nie ein Modell oder ein Gerät. */
export interface RunReceipts {
  v: 1;
  calls: RunReceipt[];
  [key: string]: unknown;
}

const CALLS_MAX = 8;
const COMMAND_MAX = 400;
const OUTPUT_MAX = 1_200;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const CHANGING_KINDS: ReadonlySet<unknown> = new Set(["edit", "delete", "move"]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// MARK: Aufzeichnen

interface StartedCall {
  name: string;
  input: JSONValue;
  /** Stelle im Verlauf, an der der Aufruf begann. */
  start: number;
}

interface FinishedCall extends StartedCall {
  end: number;
  output: string;
  failed: boolean;
}

/** Beendete Werkzeugaufrufe. Ein Aufruf kann seine Angaben nachreichen; ein späteres Ergebnis ersetzt das frühere. */
function finishedCalls(events: readonly StoredChatEvent[]): FinishedCall[] {
  const open = new Map<string, StartedCall>();
  const last = new Map<string, number>();
  const finished: FinishedCall[] = [];
  for (const [at, event] of events.entries()) {
    if (!isKnownChatEvent(event)) continue;
    if (event.type === "toolUse") open.set(event.id, { name: event.name, input: event.input, start: open.get(event.id)?.start ?? at });
    if (event.type !== "toolResult") continue;
    const place = last.get(event.id);
    const call = open.get(event.id) ?? (place === undefined ? undefined : finished[place]);
    if (!call) continue;
    const { name, input, start } = call;
    const done: FinishedCall = { name, input, start, end: at, output: event.output, failed: event.isError };
    if (open.delete(event.id) || place === undefined) last.set(event.id, finished.push(done) - 1);
    else finished[place] = done;
  }
  return finished;
}

/** Art des Werkzeugs, wie ein Coding-Agent sie meldet („execute“, „edit“). */
const kindOf = (input: JSONValue): unknown => isObject(input) ? input["kind"] : undefined;

/** Der ausgeführte Befehl. Nur aus den Angaben des Aufrufs: Ein Titel ist ein Satz, kein Befehl. */
function commandOf({ name, input }: FinishedCall): string | undefined {
  const { tool, args } = toolOf(name, input);
  const kind = kindOf(input);
  const shell = typeof kind === "string" ? kind === "execute" : TOOL_ALIASES["bash"]?.has(name.trim().toLowerCase()) === true;
  // Werkzeuge mit Unterstrich gehören Based oder einem MCP-Server. Nur `device_run` führt davon einen Befehl aus.
  if (tool !== "device_run" && (!shell || tool?.includes("_"))) return undefined;
  const command: unknown = args?.["command"];
  const text = Array.isArray(command) ? command.filter((part) => typeof part === "string").join(" ") : command;
  return typeof text === "string" && text.trim() ? text.trim() : undefined;
}

function changesFiles({ name, input, failed }: FinishedCall): boolean {
  if (failed) return false;
  const diffs: unknown = isObject(input) ? input["diffs"] : undefined;
  if (CHANGING_KINDS.has(kindOf(input)) || (Array.isArray(diffs) && diffs.length > 0)) return true;
  const { tool, args } = toolOf(name, input);
  return TOOL_ALIASES["edit"]?.has(name.trim().toLowerCase()) === true || (tool === "device_files" && args?.["op"] === "create");
}

/** Die letzten Befehle eines Laufs aus seinem Verlauf. `undefined`, wenn er keinen ausgeführt hat. */
export function recordedCalls(events: readonly StoredChatEvent[]): RunReceipts | undefined {
  const finished = finishedCalls(events);
  const lastChange = Math.max(-1, ...finished.filter(changesFiles).map((call) => call.end));
  const commands = finished.flatMap((call) => {
    const command = commandOf(call);
    return command === undefined ? [] : [{ call, command }];
  });
  if (!commands.length) return undefined;
  return { v: 1, calls: commands.slice(-CALLS_MAX).map(({ call, command }, i): RunReceipt => {
    const output = call.output.trim();
    return {
      id: `r${i + 1}`, command: command.slice(0, COMMAND_MAX), output: output.slice(-OUTPUT_MAX), ok: !call.failed && output.length > 0,
      ...(output.length > OUTPUT_MAX ? { cut: true as const } : {}), ...(lastChange > call.start ? { changed: true as const } : {}),
    };
  }) };
}

// MARK: Lesen

const isReceipt = (v: unknown): v is RunReceipt =>
  isObject(v) && typeof v["id"] === "string" && v["id"].length > 0 && typeof v["command"] === "string" && v["command"].length > 0
  && typeof v["output"] === "string" && typeof v["ok"] === "boolean";

/** Nachweise aus einem abgeglichenen Record. Unlesbares gilt als fehlend. */
export function validReceipts(value: unknown): RunReceipt[] {
  if (!isObject(value) || value["v"] !== 1) return [];
  const calls: unknown[] = Array.isArray(value["calls"]) ? value["calls"] : [];
  if (!calls.every(isReceipt)) return [];
  return new Set(calls.map((c) => c.id)).size === calls.length ? calls : [];
}

/** Warum der Beleg eines Urteils nicht trägt. `undefined`, wenn Based ihn bestätigen kann oder der Text selbst genügt. */
export function proofProblem(item: ReviewItem, runs: RunLookup): string | undefined {
  const { basis, commit } = item;
  const calls = item.calls ?? [];
  if (basis === "page") return "Based doesn't record which version of the page was reviewed. Check it yourself.";
  if (basis !== "text" && basis !== "test" && basis !== "code") return "The review doesn't say what kind of evidence it used.";
  if (basis !== "text" && calls.length === 0) return "No command that Based recorded was cited.";
  const cited = calls.flatMap(({ runID, id }) => validReceipts(runs.get(runID)?.data.receipts).filter((r) => r.id === id));
  if (cited.length !== calls.length) return "A cited command isn't on record.";
  if (cited.some((r) => !r.ok)) return "The cited command failed or printed nothing.";
  if (cited.some((r) => r.changed)) return "Files changed after the cited command ran.";
  if (commit === undefined) return basis === "code" ? "No commit was cited." : undefined;
  const shown = COMMIT.test(commit) && cited.some((r) => r.output.toLowerCase().includes(commit.toLowerCase()));
  return shown ? undefined : "The commit doesn't appear in the output of a cited command.";
}
