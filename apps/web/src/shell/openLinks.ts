// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Links von außen (Etappe 1, 12.12.2026): Die Mac-App bekommt `based://<art>/<id>` vom System (Klick in Mail, Notizen,
// Browser). Sie kommen an, bevor die Oberfläche steht – darum eine kleine Warteschlange, die App.tsx abarbeitet.
type Listener = (link: string) => void;
const pending: string[] = [];
let listener: Listener | undefined;

export function pushOpenLinks(links: readonly string[]): void {
  for (const l of links) {
    if (listener) listener(l);
    else pending.push(l);
  }
}

/** Ein Zuhörer (die App); Wartendes bekommt er sofort. */
export function onOpenLinks(fn: Listener): () => void {
  listener = fn;
  for (const l of pending.splice(0)) fn(l);
  return () => { if (listener === fn) listener = undefined; };
}
