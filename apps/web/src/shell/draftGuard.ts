// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Audit A-R1 (14.12.2026): Ein Entwurf, der nicht gespeichert ist, hat einen Besitzer. Jeder Weg hinaus – Abbrechen,
// Esc, Zurück, Navigation, Tab schließen – fragt denselben Besitzer und bietet dieselben drei Wege: Save, Discard,
// Keep editing. Vorher verwarf „Cancel“ in Drive sofort, Esc warnte, Zurück ging ohne Frage.
import { useContext, useEffect, useRef } from "react";
import { askThree } from "./prompts.js";
import { ActivePane } from "./areaSidebar.js";

export interface DraftOwner {
  /** Wovon der Entwurf ist, für die Rückfrage („notes.txt“). */
  label: string;
  dirty(): boolean;
  /** Speichern; `false`, wenn es nicht geklappt hat (dann bleibt man). */
  save(): Promise<boolean>;
  discard(): void;
  /** Gehört zur aktiven Hälfte der geteilten Ansicht (nur deren Navigation fragt). */
  active?(): boolean;
}

const owners = new Set<DraftOwner>();
let asking: Promise<boolean> | undefined;

export function registerDraft(owner: DraftOwner): () => void {
  owners.add(owner);
  return () => { owners.delete(owner); };
}

/** Der Entwurf, der beim Verlassen der aktiven Ansicht verloren ginge. */
export function dirtyDraft(): DraftOwner | undefined {
  for (const o of owners) if ((o.active?.() ?? true) && o.dirty()) return o;
  return undefined;
}

/** Irgendein ungespeicherter Entwurf (für das Schließen des Fensters). */
export function anyDirtyDraft(): boolean {
  for (const o of owners) if (o.dirty()) return true;
  return false;
}

/**
 * Vor dem Verlassen fragen. `true`: weiter (nichts offen, gespeichert oder verworfen); `false`: bleiben.
 * `owner` fragt genau diesen Entwurf (Cancel-Knopf), sonst den der aktiven Ansicht (Navigation).
 */
export function confirmLeave(owner?: DraftOwner, ask = askThree): Promise<boolean> {
  const o = owner ?? dirtyDraft();
  if (!o || !o.dirty()) return Promise.resolve(true);
  // Zweimal schnell Zurück: eine Rückfrage, nicht zwei.
  if (asking) return asking;
  asking = (async () => {
    const a = await ask(`“${o.label}” has changes that aren't saved yet.`, { title: "Unsaved changes", okLabel: "Save", altLabel: "Discard", cancelLabel: "Keep editing" });
    if (a === "ok") return o.save();
    if (a === "alt") { o.discard(); return true; }
    return false;
  })().finally(() => { asking = undefined; });
  return asking;
}

/**
 * Entwurf einer Ansicht anmelden, solange sie offen ist. `owner` darf bei jedem Rendern neu sein; angemeldet bleibt
 * ein fester Stellvertreter, der immer die neueste Fassung fragt. Gibt diesen Stellvertreter zurück (für Cancel).
 */
export function useDraftOwner(owner: Omit<DraftOwner, "active">): DraftOwner {
  const latest = useRef(owner);
  latest.current = owner;
  const active = useContext(ActivePane);
  const activeRef = useRef(active);
  activeRef.current = active;
  const stable = useRef<DraftOwner>({
    get label() { return latest.current.label; },
    dirty: () => latest.current.dirty(),
    save: () => latest.current.save(),
    discard: () => latest.current.discard(),
    active: () => activeRef.current,
  });
  useEffect(() => registerDraft(stable.current), []);
  return stable.current;
}
