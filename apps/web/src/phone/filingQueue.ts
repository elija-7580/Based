// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Notizen, die auf ihre Ablage warten. Das Blatt dazu gehört der schnellen Notiz (PhoneCapture.tsx); in der iPhone-App
// ist der Weg dorthin eine Zeile der Inbox. Über der Liste schwebend verdeckte er ihren Text (Astra, 26.12.2026).
import { useSyncExternalStore } from "react";

export interface FilingQueue { title: string; count: number; open: () => void }
let queue: FilingQueue | undefined;
const listeners = new Set<() => void>();
export function setFilingQueue(next: FilingQueue | undefined) {
  if (next === queue) return;
  // Sieht die Zeile gleich aus, zeichnet niemand neu. Geöffnet wird trotzdem, was zuletzt gemeint war.
  if (next && queue && next.title === queue.title && next.count === queue.count) { queue.open = next.open; return; }
  queue = next;
  listeners.forEach((x) => x());
}
const listen = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useFilingQueue = () => useSyncExternalStore(listen, () => queue);
