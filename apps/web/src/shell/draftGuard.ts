// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Audit A-R1 (14.12.2026): Ein Entwurf, der nicht gespeichert ist, hat einen Besitzer. Jeder Weg hinaus – Abbrechen,
// Esc, Zurück, Navigation, Tab schließen – fragt denselben Besitzer und bietet dieselben drei Wege: Save, Discard,
// Keep editing. Vorher verwarf „Cancel“ in Drive sofort, Esc warnte, Zurück ging ohne Frage.
import { useContext, useEffect, useRef } from "react";
import { askThree, showMessage } from "./prompts.js";
import { ActivePane, PaneTab } from "./areaSidebar.js";

export interface DraftOwner {
  /** Wovon der Entwurf ist, für die Rückfrage („notes.txt“). */
  label: string;
  /** Welches Ding: Zeigt dieselbe Ansicht bei der Antwort ein anderes, gilt die Antwort nicht dafür. Ohne `id` zählt `label`. */
  id?: string | undefined;
  dirty(): boolean;
  /** Speichern; `false`, wenn es nicht geklappt hat (dann bleibt man). */
  save(): Promise<boolean>;
  discard(): void;
  /** Gehört zur aktiven Hälfte der geteilten Ansicht; zählt für einen Entwurf ohne Tab. */
  active?(): boolean;
  /** Der Tab, dessen Ansicht den Entwurf zeigt. */
  tab?(): string | undefined;
}

/** So lange darf ein Speichern dauern. Danach gilt es als nicht geschafft, und der Nutzer entscheidet wieder. */
const LIMIT_MS = 10_000;

/** Wartet auf `work`, höchstens `LIMIT_MS`; `undefined`: bis dahin keine Antwort. */
export async function inTime<T>(work: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), LIMIT_MS); })]);
  } finally { clearTimeout(timer); }
}

/**
 * Was außerhalb der Ansichten noch nicht auf dem Gerät liegt (ein Mailentwurf, eine Datei, die gerade gelesen wird). Ein
 * Wechsel der Seite nimmt davon nichts weg und fragt nicht danach, das Ende des Fensters schon.
 */
export interface Unwritten {
  holds(): boolean;
  /** Jetzt schreiben; erfüllt, sobald feststeht, ob es geklappt hat. */
  flush?(): Promise<unknown>;
}
const unwritten = new Set<Unwritten>();
export function registerUnwritten(part: Unwritten): () => void {
  unwritten.add(part);
  return () => { unwritten.delete(part); };
}
export const flushUnwritten = (): Promise<unknown> => Promise.all([...unwritten].map((part) => part.flush?.()));

const owners = new Set<DraftOwner>();
/** Das letzte Speichern je Entwurf, solange es läuft. Manche Ansicht meldet sich dabei schon als sauber. */
const saving = new Map<DraftOwner, Promise<boolean>>();
/** Offene Rückfragen je Entwurf; `line` reiht die verschiedener Entwürfe hintereinander. */
const asking = new Map<DraftOwner, Promise<boolean>>();
let line: Promise<unknown> = Promise.resolve();

export function registerDraft(owner: DraftOwner): () => void {
  owners.add(owner);
  return () => { owners.delete(owner); saving.delete(owner); };
}

/** Liegt der Entwurf in einer der Ansichten `tabs`? Ohne `tabs` (und ohne eigenen Tab) zählt die aktive Hälfte. */
function lies(o: DraftOwner, tabs: readonly string[] | undefined): boolean {
  const tab = tabs && o.tab?.();
  return tab === undefined ? o.active?.() ?? true : tabs!.includes(tab);
}

/** Der Entwurf, der verloren ginge, wenn die Ansichten `tabs` verschwinden (sonst: die aktive). */
export function dirtyDraft(tabs?: readonly string[]): DraftOwner | undefined {
  for (const o of owners) if (lies(o, tabs) && o.dirty()) return o;
  return undefined;
}

/** Irgendetwas Ungespeichertes (für das Schließen des Fensters), auch ein Entwurf, dessen Speichern noch läuft. */
export function anyDirtyDraft(): boolean {
  if (saving.size) return true;
  for (const o of owners) if (o.dirty()) return true;
  for (const part of unwritten) if (part.holds()) return true;
  return false;
}

/**
 * Vor dem Verlassen fragen. `true`: weiter (nichts offen, gespeichert oder verworfen); `false`: bleiben.
 * `owner` fragt genau diesen Entwurf (Cancel-Knopf), sonst nacheinander jeden in `tabs` (Navigation).
 */
export async function confirmLeave(owner?: DraftOwner, ask = askThree, tabs?: readonly string[]): Promise<boolean> {
  if (owner) return !owner.dirty() || askOwner(owner, ask);
  // Nach jeder Antwort neu nachsehen: während der Frage kann eine Ansicht dazugekommen sein. Jeder Stand wird einmal
  // gefragt; `asked` hält nur Entwürfe, die nach ihrer Antwort gar nicht sauber wurden (Astra, E15-008).
  const asked = new Set<DraftOwner>();
  for (;;) {
    const next = [...owners].find((o) => !asked.has(o) && lies(o, tabs) && o.dirty());
    if (!next) return true;
    if (!(await askOwner(next, ask))) return false;
    if (!(await settled(next))) asked.add(next);
  }
}

/** Ist der Entwurf nach „Save“ oder „Discard“ sauber? Die Ansicht erfährt es erst mit dem nächsten Zeichnen. */
async function settled(o: DraftOwner): Promise<boolean> {
  for (let n = 0; n < 10; n++) {
    if (!o.dirty()) return true;
    await new Promise((r) => setTimeout(r, 0));
  }
  return !o.dirty();
}

/** Speichern mit Frist. Abgelehnt oder zu langsam: `false`, man bleibt beim Entwurf und kann es noch einmal versuchen. */
async function saveInTime(o: DraftOwner): Promise<boolean> {
  const run = (async () => o.save())().catch(() => false).finally(() => { if (saving.get(o) === run) saving.delete(o); });
  saving.set(o, run);
  const saved = await inTime(run);
  if (saved === undefined) void showMessage(`Saving “${o.label}” takes longer than usual. Try again in a moment.`, { title: "Not saved yet" });
  return saved ?? false;
}

function askOwner(o: DraftOwner, ask: typeof askThree): Promise<boolean> {
  // Zweimal schnell Zurück: eine Rückfrage, nicht zwei. Die Antwort gilt aber nur für diesen Entwurf.
  const pending = asking.get(o);
  if (pending) return pending;
  const answer = line.then(async () => {
    for (;;) {
      if (!o.dirty()) return true;
      const about = o.id ?? o.label;
      const a = await ask(`“${o.label}” has changes that aren't saved yet.`, { title: "Unsaved changes", okLabel: "Save", altLabel: "Discard", cancelLabel: "Keep editing" });
      if (a !== "ok" && a !== "alt") return false;
      // Die Ansicht zeigt inzwischen ein anderes Ding: neu fragen, mit seinem Namen (Astra, E15-006).
      if ((o.id ?? o.label) !== about) continue;
      if (a === "ok") return saveInTime(o);
      saving.delete(o);
      o.discard();
      return true;
    }
  }).finally(() => { asking.delete(o); });
  asking.set(o, answer);
  line = answer.catch(() => undefined);
  return answer;
}

/**
 * Entwurf einer Ansicht anmelden, solange sie offen ist. `owner` darf bei jedem Rendern neu sein; angemeldet bleibt
 * ein fester Stellvertreter, der immer die neueste Fassung fragt. Gibt diesen Stellvertreter zurück (für Cancel).
 */
export function useDraftOwner(owner: Omit<DraftOwner, "active" | "tab">): DraftOwner {
  const latest = useRef(owner);
  latest.current = owner;
  const active = useContext(ActivePane);
  const activeRef = useRef(active);
  activeRef.current = active;
  const tab = useContext(PaneTab);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const stable = useRef<DraftOwner>({
    get label() { return latest.current.label; },
    get id() { return latest.current.id; },
    dirty: () => latest.current.dirty(),
    save: () => latest.current.save(),
    discard: () => latest.current.discard(),
    active: () => activeRef.current,
    tab: () => tabRef.current,
  });
  useEffect(() => registerDraft(stable.current), []);
  return stable.current;
}
