// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Lange Listen in Etappen zeichnen: zuerst, was ins Fenster passt, der Rest nach dem ersten Bild in kleinen Stücken.
// Eine Seite mit 2 000 Blöcken stand in WebKit sonst erst nach gut einer Sekunde da. Am Ende steht alles im DOM – Suchen
// in der Seite, Auswahl, Sprungmarken, Drucken und Vorleser brauchen das. Wer vorher schon alles braucht, ruft
// `drawEverything()`; das zeichnet den Rest sofort – aus einem Ereignis oder Bild heraus. In einem Effekt darf React nicht
// sofort zeichnen, dort hilft `whole`.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** So viele Blöcke stehen im ersten Bild. Kürzere Listen (bis zum Doppelten) werden am Stück gezeichnet. */
export const FIRST_DRAWN = 60;
/**
 * So lange soll ein Stück samt seinem Bild dauern (ms); daran wächst oder schrumpft das nächste. Kleiner lohnt nicht:
 * WebKit rechnet bei jedem Einfügen einen festen Teil der Seite neu, viele kleine Stücke dauern zusammen viel länger.
 */
const SLICE_MS = 150;
/** Nach einer Eingabe wartet der Rest so lange (ms), damit die nächste Taste frei ist … */
const QUIET_MS = 300;
/** … aber nicht länger als so (ms): Auch wer ohne Pause tippt, soll bald in der ganzen Seite suchen können. */
const PATIENCE_MS = 3000;

/** Größe des nächsten Stücks nach der Dauer des letzten. */
export function nextSlice(size: number, took: number, first = FIRST_DRAWN): number {
  return Math.round(Math.min(first * 6, Math.max(first / 2, size * Math.min(2, Math.max(0.5, SLICE_MS / Math.max(1, took))))));
}

const waiting = new Set<() => void>();
/** Zeichnet alles, was noch aussteht, jetzt. Ohne Ausstehendes kostet der Aufruf nichts. */
export function drawEverything(): void {
  if (!waiting.size) return;
  const all = [...waiting];
  waiting.clear();
  flushSync(() => { for (const finish of all) finish(); });
}

let lastInput = -Infinity;
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  for (const type of ["keydown", "pointerdown", "wheel"]) window.addEventListener(type, () => { lastInput = performance.now(); }, { capture: true, passive: true });
  window.addEventListener("beforeprint", drawEverything);
}

interface Slices {
  /** Neuer Inhalt (andere Seite, anderer Chat) beginnt wieder mit dem ersten Stück. */
  list: string | undefined;
  /** So viele stehen im ersten Bild. */
  first?: number;
  /** Alle auf einmal, z. B. für ein Sprungziel; gilt auch, wenn es erst später wahr wird. */
  whole?: boolean;
  /** Läuft vor jedem Stück; was es zurückgibt, läuft danach vor dem Bild. Hält z. B. die Rollstelle. */
  hold?: () => (() => void) | undefined;
}

/** Wie viele von `count` Einträgen gerade gezeichnet werden; `Infinity`, sobald alle stehen. */
export function useSlices(count: number, { list, first = FIRST_DRAWN, whole = false, hold }: Slices): number {
  const start = () => (whole || count <= first * 2 ? Infinity : first);
  const [state, setState] = useState(() => ({ list, empty: count === 0, drawn: start() }));
  let { drawn } = state;
  if (state.list !== list || state.empty !== (count === 0)) {
    // Beim ersten Mal und nach „leer“ (noch am Laden) neu anfangen; wird die Liste nur leer, bleibt es, wie es ist.
    drawn = count === 0 ? Infinity : start();
    setState({ list, empty: count === 0, drawn });
  } else if (whole && drawn < count) {
    // Ein Sprungziel auf der schon offenen Liste: alles steht, bevor jemand danach sucht.
    drawn = Infinity;
    setState({ ...state, drawn });
  }
  const open = drawn < count;
  const size = useRef(first);
  const holding = useRef(hold);
  holding.current = hold;
  const after = useRef<(() => void) | undefined>(undefined);
  const grow = useCallback((by: number) => {
    after.current = holding.current?.();
    setState((s) => ({ ...s, drawn: s.drawn + by }));
  }, []);
  // Einmal fertig, bleibt es dabei: Was danach dazukommt, steht sofort da.
  useLayoutEffect(() => {
    if (!open) {
      if (drawn !== Infinity) setState((s) => ({ ...s, drawn: Infinity }));
      return;
    }
    listen();
    const finish = () => grow(Infinity);
    waiting.add(finish);
    return () => { waiting.delete(finish); };
  }, [open, drawn, grow]);
  useLayoutEffect(() => { after.current?.(); after.current = undefined; }, [drawn]);
  useEffect(() => {
    if (!open) return;
    const since = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const draw = () => {
      const now = performance.now(), quiet = now - lastInput;
      if (quiet < QUIET_MS && now - since < PATIENCE_MS) { timer = setTimeout(draw, QUIET_MS - quiet); return; }
      // Bis nach dem nächsten Bild gemessen: Stil und Layout des Stücks zählen mit.
      requestAnimationFrame(() => setTimeout(() => { size.current = nextSlice(size.current, performance.now() - now, first); }, 0));
      grow(size.current);
    };
    // Erst das Bild, dann das nächste Stück. Ein Fenster im Hintergrund hat keine Bilder: dann nach kurzer Zeit.
    const later = () => { cancelAnimationFrame(frame); clearTimeout(timer); timer = setTimeout(draw, 0); };
    frame = requestAnimationFrame(later);
    timer = setTimeout(later, 100);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [open, drawn, first, grow]);
  return drawn;
}
