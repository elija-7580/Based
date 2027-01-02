// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { copyText } from "./copyText.js";
import { changeGuestRoles, type GuestMe } from "./guest.js";
import { askThree } from "./prompts.js";
import { leaveNow } from "./safeReload.js";

/**
 * Der Zugang des Gastes hat sich geändert, und mit dem Neuladen geht sein Speicher. Was der Server nicht angenommen hat,
 * bietet der Tab vorher zum Kopieren an. `true`: Es ist kopiert, oder der Gast verzichtet darauf. `false`: abgebrochen,
 * die Seite bleibt.
 */
export async function offerUnsent(text: string, copy: (text: string) => Promise<boolean> = copyText): Promise<boolean> {
  if (!text) return true;
  const rest = { altLabel: "Don’t copy", cancelLabel: "Cancel" };
  let answer = await askThree("Your access changed before it reached the server. Copy it to keep it.", { title: "Some of your text wasn’t sent", okLabel: "Copy text", ...rest });
  while (answer === "ok" && !await copy(text)) {
    answer = await askThree("Couldn’t copy your text. Without a copy it’s gone when this page reloads.", { title: "Your text isn’t copied yet", okLabel: "Try again", ...rest });
  }
  return answer !== "cancel";
}

/** Abgebrochen: der Text, den der Server nicht angenommen hat. Er steht über der Seite, bis der Tab neu lädt. */
export interface LeftText { text: string; leave: () => void }

let left: LeftText | undefined;
const listeners = new Set<() => void>();
const keep = (next: LeftText | undefined) => {
  if (next === left) return;
  left = next;
  for (const fn of [...listeners]) fn();
};
export const guestLeftText = {
  get: (): LeftText | undefined => left,
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
  _reset: () => keep(undefined),
};

/** Der Server-Abgleich vergisst abgelehnten Text nach einer Weile. Was der Gast behalten hat, bleibt deshalb dabei. */
const joined = (kept: string, now: string): string =>
  kept.includes(now) ? kept : now.includes(kept) ? now : `${kept}\n\n${now}`;

export interface ChangedAccess {
  /** Was jetzt noch geteilt ist; `[]`, wenn der Link widerrufen ist. */
  pages: GuestMe["pages"];
  unsent: () => Promise<string>;
  go: () => void;
  copy?: (text: string) => Promise<boolean>;
}

/** Zugang, der während der offenen Frage zuletzt galt. `undefined`: Es ist keine offen. */
let asking: { pages: GuestMe["pages"] } | undefined;

/**
 * Der Zugang hat sich geändert, der Tab lädt neu, und mit ihm geht der Speicher des Gastes. Was der Server bis dahin
 * nicht angenommen hat, bietet der Tab vorher zum Kopieren an. Bricht der Gast ab, bleibt die Seite stehen, zeigt den
 * Text weiter (GuestLeftText) und lässt sich nur noch so bearbeiten, wie es der neue Zugang erlaubt.
 */
export async function leaveChangedAccess(change: ChangedAccess): Promise<void> {
  if (asking) { asking.pages = change.pages; return; }
  const now = asking = { pages: change.pages };
  let leaves = false;
  try {
    const text = joined(left?.text ?? "", await change.unsent());
    leaves = await offerUnsent(text, change.copy);
    // Erst nach der Antwort: Bis dahin verliert der Editor nichts.
    changeGuestRoles(now.pages);
    keep(leaves ? undefined : { text, leave: () => void leaveChangedAccess({ ...change, pages: now.pages }) });
  } finally {
    asking = undefined;
  }
  if (leaves) leaveNow(change.go);
}
