// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was ein Agent für eine Antwort getan hat, in einem Satz („Read 3 pages, 2 searches, 6 commands“) statt „11 steps“
// (elements.md, „Schritte im Chat“). Vorbild: OpenCode fasst Schritte nach Art der Arbeit zusammen (Verhalten, kein
// Code). Rein, ohne DOM.
import type { ChatPart } from "@based/brain";
import { acpKind, isCommand, isReadStep, stepLabel, stepTarget, toolOf } from "./steps.js";

type Kind = "page" | "file" | "email" | "web" | "search" | "lookup" | "review" | "command";
/** Reihenfolge und Wörter; `read` steht hinter einem gemeinsamen „Read“ am Anfang. */
const KINDS: readonly { kind: Kind; one: string; many: string; read?: true }[] = [
  { kind: "page", one: "page", many: "pages", read: true },
  { kind: "file", one: "file", many: "files", read: true },
  { kind: "email", one: "email", many: "emails", read: true },
  { kind: "web", one: "web page", many: "web pages", read: true },
  { kind: "search", one: "search", many: "searches" },
  { kind: "lookup", one: "lookup", many: "lookups" },
  { kind: "review", one: "safety review", many: "safety reviews" },
  { kind: "command", one: "command", many: "commands" },
];
const PAGES = new Set(["read_page", "read_blocks", "read_version"]);
const FILES = new Set(["drive_read", "computer_read", "cloud_drive_read_text"]);

export interface WorkSummary {
  /** Alles Erledigte nach Art. Leer, wenn es nur Änderungen oder Offenes gab: Das steht in eigenen Zeilen. */
  phrase: string;
  /** Ging es nur um eine Sache, heißt sie beim Namen („Read page“, „Garden week“). */
  single?: { label: string; target: string };
  /** Gescheiterte Befehle, die kein späterer Versuch zum selben Zweck nachgeholt hat. */
  missed: number;
  /** Gescheiterte, die einer nachholte. Den Zweck schreibt der Agent selbst: Ganz verschwinden darf ein Fehlschlag nie. */
  retried: number;
}

const ended = (p: ChatPart) => p.status === "done" || p.status === "failed";

function kindOf(part: ChatPart): Kind {
  if (isCommand(part)) return "command";
  const { tool } = toolOf(part.toolName, part.input);
  if (!tool) return { read: "file", search: "search", fetch: "web" }[acpKind(part.input) ?? ""] as Kind | undefined ?? "review";
  if (PAGES.has(tool)) return "page";
  if (FILES.has(tool)) return "file";
  if (tool === "mail_read") return "email";
  if (tool === "web_fetch") return "web";
  return tool.split("_").includes("search") ? "search" : "lookup";
}

export function workSummary(steps: readonly ChatPart[]): WorkSummary {
  const work = steps.filter((p) => p.kind === "tool" && !p.undo && !p.provisional && (isCommand(p) ? ended(p) : p.status === "done" && isReadStep(p)));
  const failed = work.filter((p) => p.status === "failed").length;
  const retried = work.filter((p, i) => p.status === "failed" && work.slice(i + 1).some((later) => later.status === "done" && isCommand(later) && stepTarget(later) === stepTarget(p))).length;
  let reads = 0;
  const phrases = KINDS.flatMap(({ kind, one, many, read }) => {
    const own = work.filter((p) => kindOf(p) === kind);
    if (!own.length) return [];
    // Zweimal dieselbe Seite gelesen ist eine Seite. Ohne Ziel zählt jeder Schritt.
    const count = read ? new Set(own.map((p) => stepTarget(p) || p.id)).size : own.length;
    return [(read && !reads++ ? "Read " : "") + count + " " + (count === 1 ? one : many)];
  });
  const first = work[0], target = first ? stepTarget(first) : "";
  const named = !!target && !(isCommand(first!) && target === first!.toolName.trim());
  const same = named && work.every((p) => stepTarget(p) === target && stepLabel(p.toolName, p.input) === stepLabel(first!.toolName, first!.input));
  return { phrase: phrases.join(", "), missed: failed - retried, retried, ...(same ? { single: { label: stepLabel(first!.toolName, first!.input), target } } : {}) };
}
