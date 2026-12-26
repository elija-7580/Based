// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sprachnotiz oder Meeting? Die Adresse einer Aufnahme nennt nur ihre Kennung; Pfad im Kopf und „Zurück zur Liste“
// brauchen ihre Art, sonst führte eine Sprachnotiz zu den Meetings (Astra, 26.12.2026, Befund 24). Die Liste weiß es
// schon beim Öffnen, sonst sagt es die Seite, sobald sie geladen ist.
import { useSyncExternalStore } from "react";
import type { CallListItem } from "../worker/calls.js";

type Kind = CallListItem["kind"];
const known = new Map<string, Kind>();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export function setCallKind(id: string, kind: Kind) {
  if (known.get(id) === kind) return;
  known.set(id, kind);
  listeners.forEach((f) => f());
}

/** Art der Aufnahme, `undefined` solange sie niemand kennt. */
export const useCallKind = (id: string | undefined): Kind | undefined => useSyncExternalStore(subscribe, () => (id ? known.get(id) : undefined));
