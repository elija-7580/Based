// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereiche als eigene Chunks, nach dem Start in Ruhe vorgeladen. `React.lazy` allein reicht dafür nicht: auch ein schon
// geladener Chunk hält beim ersten Zeichnen einmal an, und React zeigt dann mindestens 300 ms die leere Ladefläche.
// `lazyView` zeichnet einen vorgeladenen Bereich sofort.
import { lazy, useState, type ComponentType } from "react";

export interface LazyView<P> {
  (props: P): React.JSX.Element;
  /** Chunk laden, ohne zu zeichnen. Scheitert es (offline), bleibt es still: beim Öffnen lädt der Bereich selbst. */
  preload(): Promise<void>;
}

export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): LazyView<P> {
  let ready: ComponentType<P> | undefined;
  const get = async () => (ready = await load());
  // `lazy` merkt sich auch einen Fehler für immer: nach einem gescheiterten Laden steht für den nächsten Versuch ein neues bereit.
  const make = (): ComponentType<P> => lazy(async () => {
    try { return { default: await get() as ComponentType<object> }; } catch (e) { Later = make(); throw e; }
  }) as unknown as ComponentType<P>;
  let Later = make();
  function View(props: P) {
    // Einmal je Einhängen entschieden: wird der Chunk erst danach fertig, bleibt die gezeichnete Ansicht dieselbe.
    const [Screen] = useState<ComponentType<P>>(() => ready ?? Later);
    return <Screen {...props} />;
  }
  View.preload = () => (ready ? Promise.resolve() : get().then(() => undefined, () => undefined));
  return View;
}

type Idle = (fn: () => void) => () => void;
/** Wenn der Hauptthread frei ist. WebKit kennt `requestIdleCallback` nicht überall. */
const whenIdle: Idle | undefined = typeof requestIdleCallback === "function"
  ? (fn) => { const id = requestIdleCallback(fn, { timeout: 5000 }); return () => cancelIdleCallback(id); }
  : undefined;

const INPUT = ["keydown", "pointerdown", "wheel"] as const;

/**
 * Ansichten laden, sobald `delay` ms lang niemand etwas getan hat. Gibt das Abbrechen zurück.
 *
 * Mit `idle` nacheinander, jede in einer eigenen Pause. Ohne (WebKit) alle auf einmal: Jede Ansicht bringt ihr CSS mit, und
 * WebKit rechnet nach jedem Stylesheet die ganze App neu. Nacheinander stand sie so elfmal kurz hintereinander, auf
 * langsamen Rechnern über zwei Sekunden lang (26.12.2026). Es gibt nur den einen Zeitgeber bis zur Ruhe (BSD-596).
 */
export function preloadViews(views: readonly { preload(): Promise<void> }[], { delay = 2000, idle = whenIdle }: { delay?: number; idle?: Idle | undefined } = {}): () => void {
  let stopped = false, cancel: (() => void) | undefined, timer: ReturnType<typeof setTimeout>;
  const next = (i: number) => {
    if (stopped || i >= views.length) return;
    cancel = idle!(() => void views[i]!.preload().then(() => next(i + 1)));
  };
  const quiet = () => { for (const type of INPUT) removeEventListener(type, wait, true); };
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      quiet();
      if (idle) next(0);
      else for (const v of views) void v.preload();
    }, delay);
  };
  for (const type of INPUT) addEventListener(type, wait, { capture: true, passive: true });
  wait();
  return () => { stopped = true; clearTimeout(timer); quiet(); cancel?.(); };
}
