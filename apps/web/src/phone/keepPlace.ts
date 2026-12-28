// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Klappen und Drehen brechen jede Zeile neu um. Die Rollhöhe bleibt dabei gleich, die Stelle nicht: Auf einer langen Seite
// stand danach etwas ganz anderes da, auch wenn die Schreibmarke noch in der alten Zeile saß. Gemerkt wird deshalb die
// Zeile, nicht die Höhe: die, in der man schreibt, sonst die oberste, die man sieht.
const FIELD = ".bx2-field[data-editable-id]";
/** So lange darf die Seite nach dem Wechsel noch wachsen (Bilder, nachgeladene Blöcke). */
const SETTLE_MS = 600;
/** Platz unter der Schreibzeile, damit die Leiste am unteren Rand sie nicht verdeckt. */
const BELOW = 96;

interface Place { id: string; /** Abstand zur Oberkante des Panels. */ top: number; writing: boolean; /** Die Seite stand ganz oben, der Titel war zu sehen. */ start: boolean }

const panel = () => document.querySelector<HTMLElement>(".panel[data-active]") ?? document.querySelector<HTMLElement>(".main .panel:not([data-slide])");
const topIn = (el: Element, box: HTMLElement) => el.getBoundingClientRect().top - box.getBoundingClientRect().top;

function placeIn(box: HTMLElement): Place | undefined {
  const active = document.activeElement?.closest<HTMLElement>(FIELD);
  if (active && box.contains(active)) {
    const top = topIn(active, box);
    if (top > -active.offsetHeight && top < box.clientHeight) return { id: active.dataset.editableId!, top, writing: true, start: box.scrollTop < 1 };
  }
  // Ganz oben gibt es nichts zu halten: Titel und Kopf sollen dort bleiben.
  if (box.scrollTop < 1) return undefined;
  const fields = box.querySelectorAll<HTMLElement>(FIELD);
  let low = 0, high = fields.length;
  while (low < high) { const mid = (low + high) >> 1; if (topIn(fields[mid]!, box) < 0) low = mid + 1; else high = mid; }
  const first = fields[low];
  return first && { id: first.dataset.editableId!, top: topIn(first, box), writing: false, start: false };
}

/** Für die ganze App einmal einrichten; gibt das Aufräumen zurück. */
export function keepPlace(): () => void {
  let place: Place | undefined, width = window.innerWidth, frame = 0, timer = 0, until = 0;
  const note = () => { timer = 0; if (!frame && window.innerWidth === width) { const box = panel(); place = box ? placeIn(box) : undefined; } };
  const later = () => { if (!frame) { clearTimeout(timer); timer = window.setTimeout(note, 120); } };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; };
  const hands = () => { if (frame) { stop(); later(); } };
  const lineOf = (at: Place | undefined, box: HTMLElement | null) => (at && box?.querySelector<HTMLElement>(`.bx2-field[data-editable-id="${CSS.escape(at.id)}"]`)) ?? undefined;
  function hold() {
    const box = panel(), at = place, el = lineOf(at, box);
    if (box && at && el) {
      // Die Zeile der Schreibmarke bleibt ganz im Bild, auch wenn der Schirm jetzt niedriger ist.
      const most = Math.max(0, box.clientHeight / 2);
      const now = topIn(el, box);
      // Stand die Seite ganz oben und passt die Zeile auch so ins Bild, bleibt sie dort: Der Titel soll nicht hinausrutschen.
      const stays = at.start && now + box.scrollTop + el.offsetHeight + BELOW <= box.clientHeight;
      const off = stays ? -box.scrollTop : now - (at.writing ? Math.min(Math.max(at.top, 0), most) : at.top);
      if (Math.abs(off) >= 1) box.scrollTop += off;
    }
    if (performance.now() < until) frame = requestAnimationFrame(hold);
    else { stop(); later(); }
  }
  function resized() {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    clearTimeout(timer);
    // Liegt inzwischen etwas anderes da (Library, eine andere Seite), gilt die Stelle nicht mehr: Wer gleich zurückkommt,
    // landete sonst unterhalb des Titels.
    if (!lineOf(place, panel())) place = undefined;
    if (!place) { later(); return; }
    until = performance.now() + SETTLE_MS;
    if (!frame) frame = requestAnimationFrame(hold);
  }
  document.addEventListener("scroll", later, { capture: true, passive: true });
  document.addEventListener("selectionchange", later);
  window.addEventListener("resize", resized);
  // Wer selbst rollt oder tippt, hat Vorrang.
  for (const event of ["pointerdown", "wheel", "keydown"]) window.addEventListener(event, hands, { capture: true, passive: true });
  return () => {
    stop();
    clearTimeout(timer);
    document.removeEventListener("scroll", later, { capture: true });
    document.removeEventListener("selectionchange", later);
    window.removeEventListener("resize", resized);
    for (const event of ["pointerdown", "wheel", "keydown"]) window.removeEventListener(event, hands, { capture: true });
  };
}
