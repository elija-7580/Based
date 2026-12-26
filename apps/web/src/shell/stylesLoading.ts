// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Lädt ein Bereich zum ersten Mal, hängt er sein CSS als `<link rel="stylesheet">` an. Steht in diesem Moment ein
// Tooltip oder Menü offen, das der Browser selbst an seinen Knopf setzt (`position-try-fallbacks`, Astryx), gerät
// WebKit in eine Endlosschleife: Fenster und Tasten stehen, bis die App neu geladen wird (26.12.2026, in WebKitGTK bei
// 4 von 4 Versuchen). Solange ein Stylesheet lädt, trägt `<html>` deshalb `data-styles-loading`; elements.css nimmt
// offenen Einblendungen so lange die Ausweichplätze. Andere Browser brauchen das nicht.

const LOADING = "data-styles-loading";

export function installStylesLoading(doc: Document = document): () => void {
  if (!navigator.vendor.startsWith("Apple")) return () => undefined;
  const root = doc.documentElement;
  const loading = new Set<Node>();
  const show = () => { root.toggleAttribute(LOADING, loading.size > 0); };
  const seen = new MutationObserver((records) => {
    for (const r of records) {
      for (const n of r.removedNodes) loading.delete(n);
      for (const n of r.addedNodes) {
        if (!(n instanceof HTMLLinkElement) || n.rel !== "stylesheet" || n.sheet) continue;
        loading.add(n);
        const done = () => { loading.delete(n); show(); };
        n.addEventListener("load", done, { once: true });
        n.addEventListener("error", done, { once: true });
      }
    }
    show();
  });
  seen.observe(doc.head, { childList: true });
  return () => { seen.disconnect(); loading.clear(); show(); };
}
