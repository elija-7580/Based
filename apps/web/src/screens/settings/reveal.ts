// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá, 28.12.2026: ein Treffer der Einstellungssuche führt zur Zeile selbst, nicht nur auf ihre Seite. Die Zeile wird
// in die Mitte gerollt und bleibt markiert (`data-found`, settings.css) bis zum nächsten Klick oder Tastendruck.

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Was als eine Zeile gilt, von innen nach außen gesucht. */
const ROW = "[data-row], .settings-row, .settings-group > *, .settings-links > *, li, h2";

/** Höher ist keine einzelne Einstellung (px, gemessen: die Wahl des Themes mit Vorschau ist 113 hoch). */
const MAX_ROW = 160;

/** 4 = genau dieser Text, 3 = beginnt so, 2 = enthält die Wörter am Stück, 0 = etwas anderes. */
function fit(text: string, want: string): number {
  const t = norm(text);
  return t === want ? 4 : t.startsWith(want + " ") ? 3 : ` ${t} `.includes(` ${want} `) ? 2 : 0;
}

const visible = (el: Element) => typeof (el as HTMLElement).checkVisibility !== "function" || (el as HTMLElement).checkVisibility();

/** Die Zeile in `section`, die `label` nennt: im Text, sonst im Namen einer Bedienung (aria-label, Platzhalter). */
export function findSettingRow(section: HTMLElement, label: string): HTMLElement | undefined {
  const want = norm(label);
  if (!want) return undefined;
  let best: { el: Element; score: number } | undefined;
  const offer = (el: Element | null, text: string | null) => {
    if (!el || !text) return;
    const score = fit(text, want);
    if (score > (best?.score ?? 0) && visible(el)) best = { el, score };
  };
  const texts = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) offer(texts.currentNode.parentElement, texts.currentNode.nodeValue);
  if (!best) for (const el of section.querySelectorAll("[aria-label], [placeholder]")) offer(el, el.getAttribute("aria-label") ?? el.getAttribute("placeholder"));
  if (!best) return undefined;
  const tab = best.el.closest<HTMLElement>("[data-reveal-opens]");
  if (tab) return best.el.closest<HTMLElement>("button, [role=radio], [role=tab]") ?? tab;
  const row = best.el.closest<HTMLElement>(ROW);
  if (!row || row === section || !section.contains(row)) return undefined;
  if (row.hasAttribute("data-row") || row.offsetHeight <= MAX_ROW) return row;
  // Ein ganzer Block (Felder untereinander) ist keine Zeile: der größte Teil darin, der noch wie eine aussieht.
  let part = best.el as HTMLElement;
  while (part.parentElement && part.parentElement !== row && part.parentElement.offsetHeight <= MAX_ROW) part = part.parentElement;
  return part;
}

/** So lange rückt die Zeile nach, wenn die Seite noch lädt (Verbindungen, Stand des Servers). */
const SETTLE_MS = 1500;

/**
 * Rollt zu `to` in `section`, markiert die Zeile und gibt ihr den Fokus (Tab geht von dort zu ihrer Bedienung). Ohne
 * passende Zeile: der Anfang des Abschnitts. `focus` bekommt den Fokus statt der Zeile. Die Rückgabe räumt auf.
 */
export function reveal(section: HTMLElement, to: { row?: string; item?: string }, focus?: HTMLElement | null): () => void {
  let shown: HTMLElement | undefined;
  const place = () => {
    const row = to.item !== undefined ? section.querySelector<HTMLElement>(`[data-row="${CSS.escape(to.item)}"]`) ?? undefined
      : to.row !== undefined ? findSettingRow(section, to.row) : undefined;
    const next = row ?? section;
    if (next !== shown) {
      const held = document.activeElement;
      const free = !shown || held === shown || held === document.body || held === null;
      shown?.removeAttribute("data-found");
      // Nur ausgezeichnete Umschalter (Reiter einer Ansicht), nie eine Einstellung: ein Treffer ändert nichts.
      if (!shown && row?.closest("[data-reveal-opens]")) row.click();
      shown = next;
      if (row) {
        row.setAttribute("data-found", "");
        if (!row.hasAttribute("tabindex")) row.tabIndex = -1;
      }
      if (free) (focus ?? next).focus({ preventScroll: true });
    }
    next.scrollIntoView({ block: row && row.tagName !== "H2" ? "center" : "start" });
  };
  const watch = new MutationObserver(place);
  const settle = () => { clearTimeout(timer); watch.disconnect(); };
  const timer = setTimeout(settle, SETTLE_MS);
  const end = () => {
    settle();
    shown?.removeAttribute("data-found");
    for (const e of ["pointerdown", "keydown"]) window.removeEventListener(e, end, true);
    for (const e of ["wheel", "touchmove"]) window.removeEventListener(e, settle, true);
  };
  place();
  watch.observe(section, { childList: true, subtree: true });
  // Der Tastendruck, der den Treffer öffnete, ist hier schon vorbei; der nächste nimmt die Markierung weg.
  for (const e of ["pointerdown", "keydown"]) window.addEventListener(e, end, true);
  for (const e of ["wheel", "touchmove"]) window.addEventListener(e, settle, { capture: true, passive: true });
  return end;
}
