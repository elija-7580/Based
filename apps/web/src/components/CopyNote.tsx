// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Kopieren mit Rückmeldung: jede Stelle ohne eigene Statuszeile (Menüs, Rechtsklick, Editor) kopiert über
// `copyWithNote`; dieser eine Hinweis sagt, ob es geklappt hat. Ohne ihn sah „Copy link“ aus wie ein toter Knopf.
import { BasedToast } from "@based/ui/astryx";
import { useCallback, useSyncExternalStore } from "react";
import { copyText } from "../shell/copyText.js";

let note: { seq: number; text: string } | undefined;
const listeners = new Set<() => void>();
const set = (text?: string) => {
  note = text === undefined ? undefined : { seq: (note?.seq ?? 0) + 1, text };
  for (const l of listeners) l();
};

export async function copyWithNote(text: string, done = "Link copied."): Promise<boolean> {
  const ok = await copyText(text);
  set(ok ? done : "Could not copy. Try again.");
  return ok;
}

/** Derselbe Hinweis, wenn es nichts zu kopieren gibt. */
export const copyNote = (text: string) => set(text);

export function CopyNote() {
  const current = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => note);
  const close = useCallback(() => set(), []);
  return <BasedToast key={current?.seq} open={!!current} onClose={close} testID="copy-toast">{current?.text}</BasedToast>;
}
