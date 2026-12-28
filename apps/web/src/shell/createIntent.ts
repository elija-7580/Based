// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Neu…“ (⌘N, Plus in der Icon-Leiste) legt jede Objektart an, nicht nur Seiten (Elijá, 13.12.2026). Das Anlegen
// selbst bleibt beim Bereich, der die Art kennt (Dialog, Upload, neue Zeile): Die Hülle öffnet den Bereich und
// meldet hier, was angelegt werden soll. Ist der Bereich schon offen, hört er das Ereignis; öffnet er erst, holt er
// sich den Wunsch beim Einhängen ab. So braucht keine Hülle die Dialoge der Bereiche zu kennen.

import { useEffect, useRef } from "react";

export type CreateKind = "task" | "person" | "company" | "event" | "file" | "agent" | "squad" | "routine" | "plan" | "project";
/** Dazu, was die Hülle selbst anbietet: einen leeren Chat, eine eigene App. */
export type CreateWish = CreateKind | "chat" | "app";

const EVENT = "based:create";
let pending: CreateWish | undefined;

/** Wunsch ablegen und melden. Vorher den Bereich öffnen (navigate), damit er ihn abholen kann. */
export function requestCreate(kind: CreateWish) {
  pending = kind;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: kind }));
}

/** Für Tests: offenen Wunsch lesen und vergessen. */
export function takePending(kind: CreateWish): boolean {
  if (pending !== kind) return false;
  pending = undefined;
  return true;
}

/**
 * Der Bereich legt `kind` an, sobald er bereit ist (`ready`, z. B. Liste geladen): offener Wunsch beim Einhängen
 * oder Ereignis, solange er offen ist.
 */
export function useCreateIntent(kind: CreateWish, run: () => void, ready = true) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!ready) return;
    if (takePending(kind)) latest.current();
    const on = (e: Event) => {
      if ((e as CustomEvent).detail === kind && takePending(kind)) latest.current();
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [kind, ready]);
}
