// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Nachgeladene Teile der Oberfläche. Anders als bei `lazy` allein zeichnet ein schon geladener Teil sofort (kein
// Zwischenbild), und er lässt sich vorab holen (`preload`). Der Kern steht in lateView.tsx, samt der Regel, wann ein
// gescheiterter Teil neu lädt.
import { Suspense, type ComponentType, type ReactNode, type RefObject } from "react";
import { useBeside } from "./beside.js";
import { lateView, type LateView } from "./lateView.js";
import { ViewBoundary } from "./ViewBoundary.js";

export type Part<P> = LateView<P>;

/** Ein Teil, der bis zum Laden an die nächste Suspense-Grenze abgibt (ganze Ansichten). */
export const part = lateView;

/** Dauert das Laden, steht nach kurzer Zeit „Opening…“ da (styles.css). */
export function PartLoading() {
  const { ref, place } = useBeside();
  return place(<div ref={ref as RefObject<HTMLDivElement | null>} className="part-loading" role="status" aria-label="Loading" />);
}

/** Dialoge und Teile neben oder in der Ansicht: Ein Fehler trifft nur diesen Teil. `waiting` steht da, solange er lädt. */
export function sidePart<P extends object>(area: string, load: () => Promise<ComponentType<P>>, waiting: ReactNode = <PartLoading />): Part<P> {
  const Inner = part(load);
  const Side = (props: P) => {
    const { onClose } = props as { onClose?: () => void };
    return <ViewBoundary area={area} close={onClose}><Suspense fallback={waiting}><Inner {...props} /></Suspense></ViewBoundary>;
  };
  return Object.assign(Side, { preload: Inner.preload });
}

/** Teile, die still mitlaufen, ohne dass sie jemand geöffnet hat: Ein Fehler nimmt der App keinen Platz weg, und sie versuchen es selbst wieder. */
export function backgroundPart<P extends object>(area: string, load: () => Promise<ComponentType<P>>): Part<P> {
  const Inner = part(load);
  const Quiet = (props: P) => <ViewBoundary area={area} quiet><Suspense fallback={null}><Inner {...props} /></Suspense></ViewBoundary>;
  return Object.assign(Quiet, { preload: Inner.preload });
}

/** Nach dem ersten Bild, wenn der Hauptthread Luft hat (WebKit kennt `requestIdleCallback` nicht). */
export function whenIdle(run: () => void): void {
  const g = globalThis as { requestIdleCallback?: (fn: () => void, o: { timeout: number }) => number };
  if (g.requestIdleCallback) g.requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 200);
}

/** Teile nacheinander im Leerlauf holen, damit keiner den anderen und das Tippen aufhält. */
export function preloadIdle(parts: readonly { preload: () => Promise<void> }[]): void {
  const [next, ...rest] = parts;
  if (next) whenIdle(() => void next.preload().then(() => preloadIdle(rest)));
}
