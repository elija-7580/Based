// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useSyncExternalStore } from "react";

/** Was der Nutzer mit „Decide later“ zurückgestellt hat, gilt für dieses Fenster; Settings → Sync öffnet die Frage wieder. */
let later: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const set = (next: ReadonlySet<string>) => {
  later = next;
  for (const l of listeners) l();
};

export const goneReview = {
  open: () => set(new Set()),
  postpone: (keys: readonly string[]) => set(new Set(keys)),
};

export function usePostponed(): ReadonlySet<string> {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => later);
}
