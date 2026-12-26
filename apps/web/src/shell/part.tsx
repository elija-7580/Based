// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Nachgeladene Teile der Oberfläche. Anders als bei `lazy` allein zeichnet ein schon geladener Teil sofort (kein
// Zwischenbild), er lässt sich vorab holen (`preload`), und ein gescheitertes Laden wird beim nächsten Zeichnen neu
// versucht statt für immer gemerkt.
import { lazy, Suspense, useState, type ComponentType, type LazyExoticComponent } from "react";
import { ViewBoundary } from "./ViewBoundary.js";

export interface Part<P> {
  (props: P): React.ReactNode;
  /** Code holen, ohne etwas zu zeigen. Ein Fehler bleibt still; beim Zeichnen wird neu geladen. */
  preload: () => Promise<void>;
}

/** Ein Teil, der bis zum Laden an die nächste Suspense-Grenze abgibt (ganze Ansichten). */
export function part<P extends object>(load: () => Promise<ComponentType<P>>): Part<P> {
  let ready: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const fetchPart = () => (pending ??= load().then((c) => (ready = c), (e: unknown) => {
    pending = undefined;
    Waiting = wait();
    throw e;
  }));
  const wait = (): LazyExoticComponent<ComponentType<P>> => lazy(() => fetchPart().then((c) => ({ default: c })));
  let Waiting = wait();
  // Die Wahl gilt, solange der Teil steht: ein Wechsel von `Waiting` auf `ready` würde ihn neu aufbauen.
  const Part = (props: P) => {
    const [Shown] = useState<ComponentType<P>>(() => ready ?? (Waiting as unknown as ComponentType<P>));
    return <Shown {...props} />;
  };
  return Object.assign(Part, { preload: () => fetchPart().then(() => undefined, () => undefined) });
}

/** Dialoge und Hinweise neben der Ansicht: bis zum Laden steht nichts da, und ein Fehler trifft nur diesen Teil. */
export function sidePart<P extends object>(area: string, load: () => Promise<ComponentType<P>>): Part<P> {
  const Inner = part(load);
  const Side = (props: P) => {
    const { onClose } = props as { onClose?: () => void };
    return <ViewBoundary area={area} close={onClose}><Suspense fallback={null}><Inner {...props} /></Suspense></ViewBoundary>;
  };
  return Object.assign(Side, { preload: Inner.preload });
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
