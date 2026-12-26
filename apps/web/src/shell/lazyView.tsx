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
  const Later = lazy(async () => ({ default: await get() as ComponentType<object> })) as unknown as ComponentType<P>;
  function View(props: P) {
    // Einmal je Einhängen entschieden: wird der Chunk erst danach fertig, bleibt die gezeichnete Ansicht dieselbe.
    const [Screen] = useState<ComponentType<P>>(() => ready ?? Later);
    return <Screen {...props} />;
  }
  View.preload = () => (ready ? Promise.resolve() : get().then(() => undefined, () => undefined));
  return View;
}

type Idle = (fn: () => void) => () => void;
/**
 * Wenn der Hauptthread frei ist. WebKit kennt `requestIdleCallback` nicht überall: dort gleich weiter, denn jeder Chunk
 * kommt ohnehin in einer eigenen Aufgabe an, Eingaben passen dazwischen. Ein Zeitgeber je Bereich liefe sonst noch,
 * wenn die App längst im Leerlauf ist (BSD-596, e2e/hangs.spec.ts).
 */
const whenIdle: Idle = (fn) => {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(fn, { timeout: 5000 });
    return () => cancelIdleCallback(id);
  }
  fn();
  return () => undefined;
};

/** Ansichten nacheinander laden, jede in einer eigenen Pause. Gibt das Abbrechen zurück. */
export function preloadViews(views: readonly { preload(): Promise<void> }[], { delay = 2000, idle = whenIdle }: { delay?: number; idle?: Idle } = {}): () => void {
  let stopped = false, cancel: (() => void) | undefined;
  const next = (i: number) => {
    if (stopped || i >= views.length) return;
    cancel = idle(() => void views[i]!.preload().then(() => next(i + 1)));
  };
  const t = setTimeout(() => next(0), delay);
  return () => { stopped = true; clearTimeout(t); cancel?.(); };
}
