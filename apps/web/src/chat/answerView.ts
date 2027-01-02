// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was von einer Antwort zu sehen ist, ohne zu zeichnen: für den Verlauf im Web (ChatMessages.tsx) und für die
// iPhone-App (mobile/NativeChat.tsx).
import type { ChatPart, ChatTurnBuilder, TranscriptItem } from "@based/brain";
import type { CircleState } from "@based/ui";
import { groupSteps, isCommand, isReadStep, requestOf, secretAskOf, stepLabel, stepTarget, type StepGroup } from "./steps.js";
import { workSummary } from "./workSummary.js";

export const STEP_STATE: Record<string, CircleState> = { running: "running", waiting: "needs", failed: "failed", done: "done" };

const LABEL_OF_VARIANT: Record<string, string> = { again: "Regenerated", shorter: "Shorter", simpler: "Simpler" };
/** Wie eine Fassung heißt; `viewing` ist eine frühere, sonst gilt die neueste. */
export const versionLabel = (turn: ChatTurnBuilder, viewing?: { label?: string }) =>
  viewing ? `${viewing.label ? LABEL_OF_VARIANT[viewing.label] ?? viewing.label : "Original"} · earlier version` : turn.variantLabel ? LABEL_OF_VARIANT[turn.variantLabel] ?? turn.variantLabel : undefined;

/** Teile einer Antwort in ihrer Reihenfolge; Schritte hintereinander bilden eine Liste. */
export function blocksOf(parts: readonly ChatPart[]): (ChatPart | ChatPart[])[] {
  const out: (ChatPart | ChatPart[])[] = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (p.kind !== "tool") out.push(p);
    else if (Array.isArray(last)) last.push(p);
    else out.push([p]);
  }
  return out;
}

/**
 * Eingeklappt bleiben nur fertige Leseschritte weg; was wartet, scheiterte oder etwas änderte, steht da. Zusammengefasst
 * wird, was danach nebeneinander steht: Befehle, zwischen denen der Agent nur las, sind eine Zeile.
 */
export const shownSteps = (block: readonly ChatPart[], all: boolean, waits: (p: ChatPart) => boolean): StepGroup[] =>
  groupSteps(all ? block : block.filter((p) => p.status !== "done" || !!p.undo || !isReadStep(p) || waits(p)), waits);

/** Der Schritt lief noch, als die Antwort abbrach: ob er etwas getan hat, weiß hier niemand. */
export const NOT_CONFIRMED = "Not confirmed";
/** Auch ein Schritt, der zuletzt auf ein Ja wartete: Ob es noch kam, steht nicht im Verlauf. */
export const unfinished = (p: ChatPart): boolean => p.status === "running" || p.status === "waiting";
/** Der Satz über „Retry“ an einer Antwort ohne Ende. Blieb ein Schritt offen, der etwas ändert oder verschickt, steht er dabei. */
export function cutOffText(turn: ChatTurnBuilder): string {
  const open = turn.parts.find((p) => p.kind === "tool" && unfinished(p) && !isReadStep(p));
  return "Based was closed or lost the connection while answering." + (open ? ` “${stepLabel(open.toolName, open.input)}” may already be done. Check before you retry.` : "");
}

/** Fertig, ohne Fehler und ohne ein Wort: Dann sagt die Antwort, dass es am Modell lag (Astra, 27.12.2026, M221). */
export const emptyAnswer = (turn: ChatTurnBuilder): boolean => turn.done && !turn.error && !turn.stopped && !turn.notices.length
  && turn.parts.every((p) => p.kind === "thinking" || (p.kind === "text" && !p.text.trim()));

/** Die Rückfragen, die eine Antwort gestellt hat, jede einmal und in ihrer Reihenfolge. */
export const requestIDs = (turn: ChatTurnBuilder): string[] =>
  [...new Set(turn.parts.flatMap((p) => (p.kind === "tool" ? requestOf(p)?.id ?? [] : [])))];

/** Die Zugänge, um die eine Antwort gebeten hat (`secret_request`). */
export const secretAskIDs = (turn: ChatTurnBuilder): string[] =>
  [...new Set(turn.parts.flatMap((p) => (p.kind === "tool" ? secretAskOf(p) ?? [] : [])))];

/** Rückfragen je Nachricht. Fragt eine spätere Antwort dasselbe noch einmal („Already asked“), steht die Freigabe nur dort. */
export function requestsByTurn(items: readonly TranscriptItem[], ids: (turn: ChatTurnBuilder) => string[] = requestIDs): string[][] {
  const claimed = new Set<string>(), all = items.map((item) => (item.kind === "assistant" ? ids(item.turn) : []));
  for (let i = all.length - 1; i >= 0; i--) all[i] = all[i]!.filter((id) => !claimed.has(id) && !!claimed.add(id));
  return all;
}

/** Die eine Zeile über einer Antwort: was gerade geschieht, danach was er dafür getan hat (`workSummary`). */
export function activityOf(turn: ChatTurnBuilder, active: boolean, reconnecting: boolean, meta: string) {
  const steps = turn.parts.filter((p) => p.kind === "tool");
  const pending = steps.some((p) => p.status === "waiting");
  const working = steps.findLast((p) => p.status === "running");
  const thinking = turn.parts.some((p) => p.kind === "thinking");
  const phase = reconnecting ? "Waiting for your server" : pending ? "Needs approval" : working ? stepLabel(working.toolName, working.input)
    : turn.parts.at(-1)?.kind === "text" ? "Writing" : turn.isThinking || turn.parts.at(-1)?.kind === "thinking" ? "Thinking" : "Working";
  if (!active && !steps.length && !thinking) return undefined;
  const { phrase, single, missed, retried } = workSummary(steps);
  return {
    /** Woran er arbeitet oder gearbeitet hat, und wie viele Befehle offen scheiterten oder erst später klappten: Ihre Zeilen sind eingeklappt. */
    target: active ? working ? stepTarget(working) : "" : single?.target ?? "", missed, retried,
    phase, pending, label: active ? phase : single?.label ?? (phrase || (thinking && !steps.length ? "Thought" : "Details")),
    /** Was bis jetzt erledigt ist, neben dem laufenden Schritt. */
    done: active && phrase ? phrase : undefined,
    canExpand: !!meta || thinking || steps.some((step) => (isReadStep(step) && step.status === "done") || (isCommand(step) && ended(step)) || !!requestOf(step)),
  };
}

const ended = (p: ChatPart) => p.status === "done" || p.status === "failed";

/**
 * Collapsed, only what needs or concerns the reader stays (#690): decisions, changes, undo, failed tools. Commands and
 * reads are counted in the activity line, requests stand below the answer. Expanded, every entry is there, in order. `live`: the answer is being written.
 */
export type ConversationStep = StepGroup & { technical?: true };
export function conversationSteps(block: readonly ChatPart[], all: boolean, waits: (p: ChatPart) => boolean, live = false): ConversationStep[] {
  const folded = (p: ChatPart) => !p.undo && !p.provisional && !waits(p)
    && ((isCommand(p) && ended(p)) || (p.status === "done" && !!requestOf(p)) || (live && p.status === "running" && (isCommand(p) || isReadStep(p))));
  if (!all) return shownSteps(block.filter((p) => !folded(p)), false, waits);
  const rows: ConversationStep[] = [];
  // Pure command groups already display their failure count. Only pending approvals must stand alone.
  const technical = (p: ChatPart) => p.kind === "tool" && p.status === "done" && !p.undo && !p.provisional
    && !waits(p) && (isCommand(p) || /^guardian review$/i.test(p.toolName.trim()));
  let start = 0;
  for (let i = 0; i < block.length;) {
    if (!technical(block[i]!)) { i++; continue; }
    const first = i;
    let commands = 0;
    while (i < block.length && technical(block[i]!)) {
      if (isCommand(block[i]!)) commands++;
      i++;
    }
    if (!commands || commands === i - first) continue;
    rows.push(...shownSteps(block.slice(start, first), all, waits));
    rows.push({ id: block[first]!.id, label: "Checks and commands", technical: true, parts: block.slice(first, i) });
    start = i;
  }
  rows.push(...shownSteps(block.slice(start), all, waits));
  return rows;
}
