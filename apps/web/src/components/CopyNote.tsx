// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Kopieren mit Rückmeldung: jede Stelle ohne eigene Statuszeile (Menüs, Rechtsklick, Editor) kopiert über
// `copyWithNote`; dieser eine Hinweis sagt, ob es geklappt hat. Ohne ihn sah „Copy link“ aus wie ein toter Knopf.
import { BasedButton, BasedToast } from "@based/ui/astryx";
import { useCallback, useSyncExternalStore } from "react";
import { copyText } from "../shell/copyText.js";

interface Note { seq: number; text: string; name?: string; /** Wie oft „Copy“ schon gescheitert ist. */ tries?: number }
let seq = 0;
let note: Note | undefined;
/** Abgelehnte Namen: Ihr Feld ist schon zu, sie stehen nur noch hier. */
let kept: readonly Note[] = [];
const listeners = new Set<() => void>();
const tell = () => { for (const l of listeners) l(); };
const set = (text?: string) => {
  note = text === undefined ? undefined : { seq: ++seq, text };
  tell();
};

export async function copyWithNote(text: string, done = "Link copied."): Promise<boolean> {
  const ok = await copyText(text);
  set(ok ? done : "Could not copy. Try again.");
  return ok;
}

/** Derselbe Hinweis, wenn es nichts zu kopieren gibt. */
export const copyNote = (text: string) => set(text);

/** Ein Name, der nicht gespeichert werden konnte, bleibt stehen, bis er kopiert oder verworfen ist. */
export function keepName(name: string): void {
  if (!name) return set("This name can’t be edited now.");
  kept = [...kept.filter((k) => k.name !== name), { seq: ++seq, name, text: `Couldn’t rename to “${name}”. This name can’t be edited now.` }];
  tell();
}
const drop = (name: string) => { kept = kept.filter((k) => k.name !== name); tell(); };
const copyKept = async (name: string) => {
  if (await copyText(name)) { drop(name); set("Name copied."); return; }
  // Derselbe Eintrag mit anderem Text: So behält „Copy“ den Fokus für den nächsten Versuch.
  // Die Zahl macht jeden Versuch zu einer neuen Meldung; gleicher Text würde nicht noch einmal vorgelesen.
  kept = kept.map((k) => {
    if (k.name !== name) return k;
    const tries = (k.tries ?? 0) + 1;
    return { ...k, tries, text: `Couldn’t copy “${name}”${tries > 1 ? ` after ${tries} tries` : ""}. Try again.` };
  });
  tell();
};

export function CopyNote() {
  const current = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => note ?? kept.at(-1));
  const close = useCallback(() => set(), []);
  const name = current?.name;
  return (
    <BasedToast key={current?.seq} open={!!current} {...(name ? {} : { onClose: close })} testID={name ? "kept-name" : "copy-toast"}
      action={name && <><BasedButton variant="ghost" label="Copy" onClick={() => void copyKept(name)} /><BasedButton variant="ghost" label="Dismiss" onClick={() => drop(name)} /></>}>
      {current?.text}
    </BasedToast>
  );
}
