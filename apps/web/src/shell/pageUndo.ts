// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-619 (Elija 20.11.): Nach „Move to Trash“ erscheint der Hinweis „Moved to Trash · Undo“ (BasedToast, 4 s); Undo
// und ⌘Z außerhalb eines Textfelds holen die Seiten zurück (Worker-Op `restore`) und öffnen die Seite wieder, wenn sie
// beim Löschen offen war. Seit 22.12.2026 gilt dasselbe für Verschieben und Umbenennen in Seitenleiste und Bibliothek
// (eine Seite rutscht beim Ziehen leicht in eine andere) und ⌘Z geht mehrere Schritte zurück, den letzten zuerst.
// Personen, Firmen, Aufnahmen und Dateien benutzen dieselbe Liste: ⌘Z nimmt sonst das Falsche zurück (eine früher
// gelöschte Seite statt der eben gelöschten Datei) oder tut nichts, obwohl die Rückfrage „You can undo this“ sagt.
//
// Elijá 24.12.2026 („überall Command Z ist zurück“): die eine Liste für die ganze App. Was ein Bereich löscht, archiviert,
// erledigt, verschiebt oder zuweist, meldet er hier an; ⌘Z (components/PageUndo.tsx) nimmt den jüngsten Schritt zurück,
// auch wenn der Hinweis schon weg ist oder ein anderer Bereich offen steht, ⇧⌘Z wiederholt ihn. Im Text bleibt ⌘Z beim
// Text, Seiten und Datenbanken behalten ihr eigenes Undo für alles, was jünger ist als der letzte Schritt hier.
import type { EventChange } from "@based/brain/calendar";
import type { StoreClient } from "../worker/client.js";
import type { UndoableCommand } from "../worker/protocol.js";

export type WayBack = { op: "restore"; ids: string[] } | { op: "undoStep"; step: string } | (() => Promise<unknown>);

export type Redone = Partial<Pick<PageStep, "undo" | "text" | "reopen">>;

export interface PageStep {
  /** Satz im Hinweis; ohne ihn bleibt der Schritt still und nur ⌘Z nimmt ihn zurück (Umsortieren, Umbenennen). */
  text?: string | undefined;
  /** Was geschah, wenn der Bereich seinen eigenen Hinweis zeigt: steht nach einem späten ⌘Z hinter „Undone“. */
  label?: string | undefined;
  undo: WayBack;
  /** Dasselbe noch einmal tun (⇧⌘Z). Antwort: was sich am Schritt geändert hat (Weg zurück, Anzahl im Satz). Geschah nichts, scheitert es. */
  redo?: (() => Promise<Redone | void>) | undefined;
  /** `false`: der Schritt lässt sich nicht mehr zurücknehmen (die Mail ist inzwischen gesendet). */
  valid?: (() => boolean) | undefined;
  /** Zeitpunkt in ms: ein jüngerer Schritt in der offenen Datenbank geht vor. */
  at: number;
  /** Diese Seite war offen und wird nach dem Zurückholen wieder geöffnet. */
  reopen?: string | undefined;
  /** Nach dem Zurückholen (gelöschter Chat: ihn wieder öffnen; Kommentare: neu laden). */
  after?: (() => void) | undefined;
  /** Der Schritt kam aus einem offenen Dialog (die Rückfrage vor dem Löschen), der danach erst noch zugeht. */
  inDialog?: boolean | undefined;
  /** Zählt hoch, damit derselbe Hinweis bei erneutem Löschen neu startet. */
  seq: number;
}

/** ⌘Z → undo, ⇧⌘Z oder Strg+Y → redo (Strg statt ⌘ außerhalb von Apple). */
export function undoKey(e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): "undo" | "redo" | undefined {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return undefined;
  const k = e.key.toLowerCase();
  return k === "z" ? (e.shiftKey ? "redo" : "undo") : k === "y" && e.ctrlKey && !e.shiftKey ? "redo" : undefined;
}

const MAX_STEPS = 20;
let steps: readonly PageStep[] = [];
let undone: readonly PageStep[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const failListeners = new Set<() => void>();
/** Ein „Undo“ im Hinweis eines Bereichs ging nicht: PageUndo sagt es (der Bereich selbst erfährt es nicht). */
export const onUndoFailed = (l: () => void): (() => void) => { failListeners.add(l); return () => { failListeners.delete(l); }; };
const set = (next: readonly PageStep[]) => { steps = next; listeners.forEach((l) => l()); };
const dialogOpen = () => typeof document !== "undefined" && document.querySelector("dialog[open]") !== null;
const push = (s: Omit<PageStep, "seq" | "at" | "inDialog">) => set([...steps, { ...s, inDialog: dialogOpen(), at: Date.now(), seq: ++seq }].slice(-MAX_STEPS));
/** Ein neuer Schritt: was davor zurückgenommen wurde, lässt sich danach nicht mehr wiederholen (wie überall am Mac). */
const add = (s: Omit<PageStep, "seq" | "at" | "inDialog">) => { undone = []; actions += 1; push(s); };
/** Zählt neue Handlungen: Was davor zurückging und erst danach fertig wird, lässt sich nicht mehr wiederholen (Astra, E16-003). */
let actions = 0;
const nothing = () => new Error("Nothing to redo.");

/** Seiten wurden in den Papierkorb gelegt (nachdem der Worker-Befehl abgeschickt ist). */
export function movedToTrash(ids: readonly string[], reopen?: string, client?: StoreClient): void {
  if (ids.length) add({ text: trashedText(ids.length), undo: { op: "restore", ids: [...ids] }, reopen,
    // Nur was diesmal wirklich ging, geht mit dem nächsten ⌘Z zurück (Astra, E16-001).
    ...(client ? { redo: async () => {
      const again = await client.command<unknown>({ op: "trash", ids: [...ids] }), moved = Array.isArray(again) ? again as string[] : [...ids];
      if (!moved.length) throw nothing();
      return { undo: { op: "restore", ids: moved }, text: trashedText(moved.length), reopen: reopen && moved.includes(reopen) ? reopen : undefined };
    } } : {}) });
}

/**
 * Seiten in den Papierkorb legen und erst dann den Hinweis zeigen: „Moved to Trash“ stand sonst auch da, wenn der Befehl
 * scheiterte oder nichts wegnehmen durfte (geschützte Seite; das sagt der Worker selbst). `false`: es blieb alles, wie es war.
 */
export async function trashPages(client: StoreClient, ids: readonly string[], reopen?: string): Promise<boolean> {
  return (await trashedOf(client, ids, reopen)).length > 0;
}

/** Wie `trashPages`; Antwort: was wirklich in den Papierkorb ging (für eine Meldung mit Anzahl). */
export async function trashedOf(client: StoreClient, ids: readonly string[], reopen?: string): Promise<readonly string[]> {
  let moved: unknown;
  try { moved = await client.command({ op: "trash", ids: [...ids] }); }
  catch { client.showNotice("Couldn’t move to Trash. Try again."); return []; }
  const done = Array.isArray(moved) ? moved as string[] : ids;
  movedToTrash(done, reopen, client);
  return done;
}

/** Ein Chat wurde gelöscht (Chats kommen nicht in den Papierkorb): `step` holt ihn zurück. */
export function chatDeleted(step: string, after?: () => void, again?: () => Promise<string | undefined>): void {
  add({ text: "Chat deleted", undo: { op: "undoStep", step }, after, ...(again ? { redo: async () => {
    // Ohne neue Kennung zeigte der Rückweg auf das erste Löschen (Astra, E16-004).
    const undo = wayBack(await again());
    if (!undo) throw nothing();
    return { undo };
  } } : {}) });
}

export interface UndoOptions extends Pick<PageStep, "label" | "valid"> {
  /** ⇧⌘Z; ohne das lässt sich der Schritt nur zurücknehmen. */
  redo?: (() => Promise<unknown>) | undefined;
}

/**
 * Eine Änderung, die ihr Bereich selbst zurücknimmt (Drive, Mail, Eingang schreiben ohne Undo-Schritte im Store).
 * Antwort: genau diesen Schritt zurücknehmen, einmal – für einen eigenen Hinweis mit „Undo“; dann ohne `text`, mit `label`.
 */
export function offerUndo(text: string | undefined, undo: () => Promise<unknown>, { label, valid, redo }: UndoOptions = {}): () => Promise<void> {
  add({ text, undo, label, valid, redo: redo && (async () => { await redo(); }) });
  const mine = seq;
  // In die Reihe wie ⌘Z: Läuft dort noch etwas, kommt dieser danach, und ⇧⌘Z meint zuerst ihn (Astra, E16-012).
  return () => inLine(async () => {
    const step = steps.find((s) => s.seq === mine);
    if (!step) return;
    set(steps.filter((s) => s.seq !== mine));
    const failed = () => failListeners.forEach((l) => l());
    // Inzwischen nicht mehr zurückzunehmen (die Mail ist unterwegs): wie bei ⌘Z nichts mehr ausführen (Astra, E16-011).
    if (!(step.valid?.() ?? true)) return failed();
    const at = actions;
    await undo().then(() => tookBack(step, at), () => { putBack(step); failed(); });
  });
}

const wayBack = (step: string | undefined): WayBack | undefined => (step ? { op: "undoStep", step } : undefined);

/** Schritt eines Befehls im Store merken; ⇧⌘Z führt denselben Befehl noch einmal aus. */
function addCommand(client: StoreClient, command: UndoableCommand, step: string, text: string | undefined, after?: () => void, label?: string, redone?: (value: unknown) => void) {
  add({ text, label, undo: { op: "undoStep", step }, after, redo: async () => {
    const again = await client.command<{ step?: string; value?: unknown } | undefined>({ op: "undoable", command });
    const back = wayBack(again?.step);
    if (!back) throw nothing();
    after?.();
    redone?.(again?.value);
    return { undo: back };
  } });
}

/** Befehl ausführen und merken, wie er zurückgeht. `false`: es gab nichts zu tun (Seite in sich selbst). `after`: nach ⌘Z und ⇧⌘Z (neu laden). */
export async function runUndoable(client: StoreClient, command: UndoableCommand, text?: string, after?: () => void): Promise<boolean> {
  const done = await client.command<{ ok: boolean; step?: string }>({ op: "undoable", command });
  if (done.step) addCommand(client, command, done.step, text, after);
  // Ein älteres Based-Fenster führt den Store und kennt den Befehl nicht: auf dem alten Weg löschen, ohne ⌘Z.
  else if (command.op === "agents") await client.agents(command.q);
  return done.ok;
}

/** Wie `runUndoable`, mit dem Ergebnis des Befehls; der Satz im Hinweis entsteht daraus. `undoable: false`: es gab nichts zu tun, kein Hinweis. `redone`: Ergebnis nach ⇧⌘Z, Angelegtes hat dann eine neue Kennung. */
export async function runUndoableResult<T>(client: StoreClient, command: UndoableCommand, text: (value: T) => string, redone?: (value: T) => void): Promise<{ value: T; undoable: boolean }> {
  const done = await client.command<{ value: T; step?: string }>({ op: "undoable", command });
  if (done.step) addCommand(client, command, done.step, text(done.value), undefined, undefined, redone as (value: unknown) => void);
  return { value: done.value, undoable: !!done.step };
}

/**
 * Termin des Based-Kalenders anlegen, löschen oder verschieben. `own`: der Kalender zeigt seinen eigenen Hinweis. Ohne Schrittkennung hat ein älteres Based-Fenster geantwortet,
 * das den Befehl nicht kennt (wie `receiptWrites` in worker/client.ts): dann ist nichts geschehen.
 * Antwort: was der Befehl zurückgab (beim Anlegen die Kennung des Termins).
 */
export async function changeEventUndoable(client: StoreClient, change: EventChange, text: string, own = false): Promise<unknown> {
  const command: UndoableCommand = { op: "calendar", change };
  const done = await client.command<{ step?: string; value?: unknown } | undefined>({ op: "undoable", command });
  if (!done?.step) throw new Error("An older Based window is managing this workspace. Save your work, close the other Based windows and reload.");
  addCommand(client, command, done.step, own ? undefined : text, undefined, own ? text : undefined);
  return done.value;
}

/**
 * Mehrere Termine auf einmal, ein ⌘Z nimmt alle zurück. `also`: was zugleich in verbundenen Kalendern geschah
 * (`undo`/`redo` dafür); der Kalender zeigt seinen eigenen Hinweis.
 */
export async function changeEventsUndoable(client: StoreClient, changes: EventChange[], label: string, also?: { undo: () => Promise<unknown>; redo: () => Promise<unknown> }): Promise<void> {
  const command: UndoableCommand = { op: "calendarBatch", changes };
  const run = async () => {
    const done = await client.command<{ step?: string } | undefined>({ op: "undoable", command });
    if (!done?.step) throw new Error("An older Based window is managing this workspace. Save your work, close the other Based windows and reload.");
    return done.step;
  };
  if (!also) { addCommand(client, command, await run(), undefined, undefined, label); return; }
  let step = changes.length ? await run() : undefined;
  offerUndo(undefined, async () => {
    if (step && await client.command<boolean>({ op: "undoStep", step }) === false) throw new Error("It has changed since.");
    step = undefined;
    await also.undo();
  }, { label, redo: async () => {
    if (changes.length && !step) step = await run();
    try { await also.redo(); }
    catch (e) {
      // Der verbundene Kalender nahm es nicht: auch hier zurück, sonst stünde die Hälfte ohne Rückweg da (Astra, E16-002).
      if (step && await client.command<boolean>({ op: "undoStep", step }).catch(() => false) !== false) step = undefined;
      throw e;
    }
  } });
}

/** Der letzte Schritt (noch nicht zurückgenommen), sonst `undefined`. Was inzwischen nicht mehr geht, zählt nicht. */
export const lastStep = (): PageStep | undefined => {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]!.valid?.() ?? true) return steps[i];
  return undefined;
};

/**
 * Kam der Schritt eben erst aus der Rückfrage, die noch zugeht? Sie bleibt stehen, bis die nächste Fläche gezeichnet ist;
 * ⌘Z meint dann schon den Schritt, dessen „Undo“ zu sehen ist, und ginge sonst verloren.
 */
export const fromClosingDialog = (step: PageStep | undefined, now = Date.now()): boolean => !!step?.inDialog && now - step.at < 1500;

/** Den letzten Schritt herausnehmen, um ihn zurückzunehmen. */
export function takeStep(): PageStep | undefined {
  const last = lastStep();
  if (last) set(steps.slice(0, steps.indexOf(last)));
  return last;
}

/** So oft darf ein Schritt scheitern; danach fällt er weg, sonst käme ⌘Z nie an ihm vorbei. */
const MAX_FAILURES = 3;
const failures = new Map<number, number>();
const mayRetry = (step: PageStep) => {
  const n = (failures.get(step.seq) ?? 0) + 1;
  if (n < MAX_FAILURES) failures.set(step.seq, n); else failures.delete(step.seq);
  return n < MAX_FAILURES;
};
/** Das Zurücknehmen ging gerade nicht (Netz weg): wieder an seine Stelle, sonst nähme das nächste ⌘Z etwas anderes zurück. */
function putBack(step: PageStep): void {
  if (mayRetry(step)) set([...steps, step].sort((a, b) => a.seq - b.seq).slice(-MAX_STEPS));
}

// Schnelles ⌘Z ⌘Z ⇧⌘Z ⌘Z: eins nach dem anderen. Welcher Schritt gemeint ist, entscheidet sich erst, wenn er dran ist;
// vorher fehlte der, den ein laufendes ⇧⌘Z gerade erst zurücklegt.
let line: Promise<unknown> = Promise.resolve();
let running = 0;
function inLine<T>(job: () => Promise<T>): Promise<T> {
  running += 1;
  // Läuft gerade nichts, beginnt er sofort: Der Schritt ist weg, bevor ein zweiter Klick ihn noch einmal nimmt.
  const p = (running > 1 ? line.then(job) : job()).finally(() => { running -= 1; });
  line = p.catch(() => undefined);
  return p;
}
/** Ein Schritt läuft noch, auch aus dem „Undo“ eines Bereichs: ⌘Z und ⇧⌘Z gelten dem, was danach dran ist. */
export const undoBusy = (): boolean => running > 0;

/**
 * Den jüngsten Schritt zurücknehmen. `run` führt ihn aus; `false`: es hat sich seither geändert, der Schritt ist erledigt.
 * Antwort: der Schritt und was daraus wurde, oder nichts, wenn es keinen gibt.
 */
export const undoNext = (run: (step: PageStep) => Promise<boolean>): Promise<{ step: PageStep; result: "done" | "changed" | "failed" } | undefined> => inLine(async () => {
  const step = takeStep();
  if (!step) return undefined;
  const at = actions;
  try {
    if (!(await run(step))) return { step, result: "changed" };
    tookBack(step, at);
    return { step, result: "done" };
  } catch { putBack(step); return { step, result: "failed" }; }
});
export const redoNext = (): Promise<PageStep | undefined> => inLine(redoStep);

/** Zurückgenommen: ab jetzt lässt er sich wiederholen, außer es geschah seit `at` etwas Neues. */
export function tookBack(step: PageStep, at = actions): void {
  if (step.redo && at === actions) undone = [...undone, step].slice(-MAX_STEPS);
}

export const nextRedo = (): PageStep | undefined => undone[undone.length - 1];

/** Den zuletzt zurückgenommenen Schritt noch einmal tun. Antwort: der Schritt, oder nichts, wenn es keinen gibt. */
export async function redoStep(): Promise<PageStep | undefined> {
  const step = nextRedo();
  if (!step?.redo) return undefined;
  const before = undone = undone.slice(0, -1);
  let now: Redone | void;
  // Gescheitert: ⇧⌘Z meint beim nächsten Mal wieder diesen, außer es kam inzwischen etwas Neues dazu.
  try { now = await step.redo(); } catch (e) { if (undone === before && mayRetry(step)) undone = [...before, step]; throw e; }
  const { seq: _seq, at: _at, inDialog: _inDialog, ...rest } = step;
  // Der Bereich zeigt beim Wiederholen keinen eigenen Hinweis: dann sagt ihn der gemeinsame.
  push({ ...rest, text: step.text ?? step.label, ...now });
  return lastStep();
}

export function subscribeSteps(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Satz im Hinweis: „Moved to Trash“, bei mehreren Seiten „Moved 3 pages to Trash“. */
export const trashedText = (n: number): string => movedText(n, "Trash");
export const movedText = (n: number, to: string): string => n === 1 ? `Moved to ${to}` : `Moved ${n} pages to ${to}`;
