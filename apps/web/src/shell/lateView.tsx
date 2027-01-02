// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Gemeinsamer Kern von lazyView.tsx und part.tsx: ein Teil der Oberfläche, dessen Code und Stile nachkommen. Rohes
// `React.lazy` gibt es sonst nirgends (rawLazy.test.ts prüft das).
//
// Regel: Ein gezeichneter Teil lädt höchstens `TRIES`-mal, jeder Versuch mit Zeitgrenze (loadLimits.ts). Danach steht die
// Fehlerseite (ViewBoundary.tsx), und neu geladen wird erst, wenn jemand den Teil wieder öffnet. React verwirft den Zustand
// einer nie fertig gezeichneten Ansicht; läge dann schon ein neuer Versuch bereit, lüde sie ohne Ende (bis 980 Anfragen je
// Sekunde). Deshalb gibt erst die Fehlerseite den nächsten Versuch frei (`renew`).
import { lazy, useState, type ComponentType } from "react";
import { backgroundRetry, type BackgroundRetry } from "./backgroundRetry.js";
import { ATTEMPT_MS, TRIES } from "./loadLimits.js";

/** Ging jemand weg, bevor der Fehler kam, zeigt ihn keine Fehlerseite. So lange danach lädt das nächste Öffnen trotzdem neu. */
const UNSEEN_MS = 1000;

/** Code oder Stile eines Teils kamen nicht an (anders als ein Teil, der beim Zeichnen abstürzt). */
export class PartLoadError extends Error {
  /** `renew`: Der nächste, der den Teil zeichnet, lädt neu. `retry`: gemeinsamer Takt aller stillen Stellen dieses Teils. */
  constructor(cause: unknown, readonly renew: () => void, readonly retry: BackgroundRetry) {
    super("Part did not load", { cause });
  }
}

export interface LateView<P> {
  (props: P): React.JSX.Element;
  /** Code holen, ohne zu zeichnen. Ein Fehler bleibt still; beim Öffnen lädt der Teil selbst. */
  preload(): Promise<void>;
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No answer within ${ms} ms`)), ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, (e: unknown) => { clearTimeout(timer); reject(e); });
  });
}

export function lateView<P extends object>(load: () => Promise<ComponentType<P>>): LateView<P> {
  let ready: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const retry = backgroundRetry();
  const get = (): Promise<ComponentType<P>> => {
    if (pending) return pending;
    const mine: Promise<ComponentType<P>> = load().then(
      // Auch eine späte Antwort zählt, selbst wenn der Versuch schon abgelaufen ist.
      (c) => (ready = c),
      (e: unknown) => { if (pending === mine) pending = undefined; throw e; });
    return pending = mine;
  };
  async function drawn(): Promise<ComponentType<P>> {
    for (let left = TRIES - 1; ; left -= 1) {
      const attempt = get();
      try { return await within(ATTEMPT_MS, attempt); } catch (e) {
        if (ready) return ready;
        if (pending === attempt) pending = undefined;
        if (left <= 0) throw e;
      }
    }
  }
  const make = (): ComponentType<P> => {
    const mine = lazy(async () => {
      try {
        return { default: await drawn() as ComponentType<object> };
      } catch (e) {
        const renew = () => { if (Later === mine) Later = make(); };
        setTimeout(renew, UNSEEN_MS);
        throw new PartLoadError(e, renew, retry);
      }
    }) as unknown as ComponentType<P>;
    return mine;
  };
  let Later = make();
  function View(props: P) {
    // Einmal je Einhängen entschieden: wird der Code erst danach fertig, bleibt die gezeichnete Ansicht dieselbe.
    const [Screen] = useState<ComponentType<P>>(() => ready ?? Later);
    return <Screen {...props} />;
  }
  View.preload = () => get().then(() => undefined, () => undefined);
  return View;
}
