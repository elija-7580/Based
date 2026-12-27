// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Platz in der Telefon-Leiste, an dem eine laufende Aufnahme und die Zeile der wartenden Notizen stehen. Die Leiste
// meldet ihn an; die Notiz selbst hängt daneben (PhoneCaptureHost.tsx), damit sie bleibt, wenn die Leiste geht.
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

export const captureSlot = {
  get: () => slot,
  /** Als `ref` am Element. */
  set(el: HTMLElement | null) {
    if (slot === el) return;
    slot = el;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
