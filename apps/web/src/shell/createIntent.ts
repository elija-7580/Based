// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Neu…“ (⌘N, Plus in der Icon-Leiste) legt jede Objektart an, nicht nur Seiten (Elijá, 13.12.2026). Das Anlegen
// selbst bleibt beim Bereich, der die Art kennt (Dialog, Upload, neue Zeile): Die Hülle öffnet den Bereich und
// meldet hier, was angelegt werden soll. Ist der Bereich schon offen, hört er das Ereignis; öffnet er erst, holt er
// sich den Wunsch beim Einhängen ab. So braucht keine Hülle die Dialoge der Bereiche zu kennen.

import { useContext, useEffect, useRef } from "react";
import { PaneTab } from "./areaSidebar.js";

export type CreateKind = "task" | "person" | "company" | "event" | "file" | "agent" | "squad" | "routine" | "plan" | "project";
/** Dazu, was die Hülle selbst anbietet: einen leeren Chat, eine eigene App. */
export type CreateWish = CreateKind | "chat" | "app";

const EVENT = "based:create";
/** `tab`: die Ansicht, die gemeint ist. In der geteilten Ansicht können zwei dieselbe Art anlegen (Astra, E15-009). */
let pending: { kind: CreateWish; tab?: string | undefined; until: number } | undefined;
/** Öffnet der Bereich nicht (nur lesen, abgebrochen), gilt der Wunsch nicht noch beim nächsten Besuch. */
const WISH_MS = 60_000;

/** Wunsch ablegen und melden. Vorher den Bereich öffnen (navigate), damit er ihn abholen kann. */
export function requestCreate(kind: CreateWish, tab?: string) {
  pending = { kind, tab, until: Date.now() + WISH_MS };
  window.dispatchEvent(new CustomEvent(EVENT, { detail: kind }));
}

/** Für Tests: offenen Wunsch lesen und vergessen. */
export function takePending(kind: CreateWish, tab?: string): boolean {
  if (pending?.kind !== kind || (pending.tab !== undefined && tab !== undefined && pending.tab !== tab)) return false;
  const late = Date.now() > pending.until;
  pending = undefined;
  return !late;
}

/**
 * Der Bereich legt `kind` an, sobald er bereit ist (`ready`, z. B. Liste geladen): offener Wunsch beim Einhängen
 * oder Ereignis, solange er offen ist.
 */
export function useCreateIntent(kind: CreateWish, run: () => void, ready = true) {
  const latest = useRef(run);
  latest.current = run;
  const tab = useContext(PaneTab);
  useEffect(() => {
    if (!ready) return;
    if (takePending(kind, tab)) latest.current();
    const on = (e: Event) => {
      if ((e as CustomEvent).detail === kind && takePending(kind, tab)) latest.current();
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [kind, ready, tab]);
}
