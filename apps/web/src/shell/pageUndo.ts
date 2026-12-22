// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-619 (Elija 20.11.): Nach „Move to Trash“ erscheint der Hinweis „Moved to Trash · Undo“ (BasedToast, 4 s); Undo
// und ⌘Z außerhalb eines Textfelds holen die Seiten zurück (Worker-Op `restore`) und öffnen die Seite wieder, wenn sie
// beim Löschen offen war. Seit 22.12.2026 gilt dasselbe für Verschieben und Umbenennen in Seitenleiste und Bibliothek
// (eine Seite rutscht beim Ziehen leicht in eine andere) und ⌘Z geht mehrere Schritte zurück, den letzten zuerst.
// Personen, Firmen, Aufnahmen und Dateien benutzen dieselbe Liste: ⌘Z nimmt sonst das Falsche zurück (eine früher
// gelöschte Seite statt der eben gelöschten Datei) oder tut nichts, obwohl die Rückfrage „You can undo this“ sagt.
import type { EventChange } from "@based/brain/calendar";
import type { StoreClient } from "../worker/client.js";
import type { UndoableCommand } from "../worker/protocol.js";

export interface PageStep {
  /** Satz im Hinweis; ohne ihn bleibt der Schritt still und nur ⌘Z nimmt ihn zurück (Umsortieren, Umbenennen). */
  text?: string | undefined;
  undo: { op: "restore"; ids: string[] } | { op: "undoStep"; step: string } | (() => Promise<unknown>);
  /** Diese Seite war offen und wird nach dem Zurückholen wieder geöffnet. */
  reopen?: string | undefined;
  /** Nach dem Zurückholen (gelöschter Chat: ihn wieder öffnen). */
  after?: (() => void) | undefined;
  /** Zählt hoch, damit derselbe Hinweis bei erneutem Löschen neu startet. */
  seq: number;
}

const MAX_STEPS = 20;
let steps: readonly PageStep[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const set = (next: readonly PageStep[]) => { steps = next; listeners.forEach((l) => l()); };
const add = (s: Omit<PageStep, "seq">) => set([...steps, { ...s, seq: ++seq }].slice(-MAX_STEPS));

/** Seiten wurden in den Papierkorb gelegt (nachdem der Worker-Befehl abgeschickt ist). */
export function movedToTrash(ids: readonly string[], reopen?: string): void {
  if (ids.length) add({ text: trashedText(ids.length), undo: { op: "restore", ids: [...ids] }, reopen });
}

/** Ein Chat wurde gelöscht (Chats kommen nicht in den Papierkorb): `step` holt ihn zurück. */
export function chatDeleted(step: string, after?: () => void): void {
  add({ text: "Chat deleted", undo: { op: "undoStep", step }, after });
}

/**
 * Eine Änderung, die ihr Bereich selbst zurücknimmt (Drive schreibt ohne Undo-Schritte im Store). Antwort: genau diesen
 * Schritt zurücknehmen, einmal – für einen eigenen Hinweis mit „Undo“; dann ohne `text`.
 */
export function offerUndo(text: string | undefined, undo: () => Promise<unknown>): () => void {
  add({ text, undo });
  const mine = seq;
  return () => {
    if (!steps.some((s) => s.seq === mine)) return;
    set(steps.filter((s) => s.seq !== mine));
    void undo().catch(() => undefined);
  };
}

/** Befehl ausführen und merken, wie er zurückgeht. `false`: es gab nichts zu tun (Seite in sich selbst). */
export async function runUndoable(client: StoreClient, command: UndoableCommand, text?: string): Promise<boolean> {
  const done = await client.command<{ ok: boolean; step?: string }>({ op: "undoable", command });
  if (done.step) add({ text, undo: { op: "undoStep", step: done.step } });
  return done.ok;
}

/** Wie `runUndoable`, mit dem Ergebnis des Befehls; der Satz im Hinweis entsteht daraus. `undoable: false`: es gab nichts zu tun, kein Hinweis. */
export async function runUndoableResult<T>(client: StoreClient, command: UndoableCommand, text: (value: T) => string): Promise<{ value: T; undoable: boolean }> {
  const done = await client.command<{ value: T; step?: string }>({ op: "undoable", command });
  if (done.step) add({ text: text(done.value), undo: { op: "undoStep", step: done.step } });
  return { value: done.value, undoable: !!done.step };
}

/**
 * Termin des Based-Kalenders löschen oder verschieben. Ohne Schrittkennung hat ein älteres Based-Fenster geantwortet,
 * das den Befehl nicht kennt (wie `receiptWrites` in worker/client.ts): dann ist nichts geschehen.
 */
export async function changeEventUndoable(client: StoreClient, change: EventChange, text: string): Promise<void> {
  const done = await client.command<{ step?: string } | undefined>({ op: "undoable", command: { op: "calendar", change } });
  if (!done?.step) throw new Error("An older Based window is managing this workspace. Save your work, close the other Based windows and reload.");
  add({ text, undo: { op: "undoStep", step: done.step } });
}

/** Der letzte Schritt (noch nicht zurückgenommen), sonst `undefined`. */
export const lastStep = (): PageStep | undefined => steps[steps.length - 1];

/** Den letzten Schritt herausnehmen, um ihn zurückzunehmen. */
export function takeStep(): PageStep | undefined {
  const last = lastStep();
  if (last) set(steps.slice(0, -1));
  return last;
}

export function subscribeSteps(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Satz im Hinweis: „Moved to Trash“, bei mehreren Seiten „Moved 3 pages to Trash“. */
export const trashedText = (n: number): string => movedText(n, "Trash");
export const movedText = (n: number, to: string): string => n === 1 ? `Moved to ${to}` : `Moved ${n} pages to ${to}`;
