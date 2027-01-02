// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Gemeinsamer Kern von lazyView.tsx und part.tsx: ein Teil der Oberfläche, dessen Code nachkommt.
//
// Regel: Zeichnen lädt nie ein zweites Mal. Scheitert das Laden, bleibt der Teil gescheitert, und die Fehlerseite
// (ViewBoundary.tsx) erscheint. Neu geladen wird erst nach einer Handlung (`viewAction`): „Reload this view“, eine andere
// Ansicht, ein geschlossener Dialog. React verwirft nämlich den Zustand einer nie fertig gezeichneten Ansicht; lag
// dann schon ein neuer Versuch bereit, lud sie ohne Ende (bis 980 Anfragen je Sekunde).
import { lazy, useState, type ComponentType } from "react";

/** So oft lädt ein gezeichneter Teil von selbst: einmal, und nach einem Abbruch sofort noch einmal. */
const TRIES = 2;

let actions = 0;
const failed = new Set<() => void>();
const watching = new Set<() => void>();

/** Erfährt von jeder Handlung, nachdem gescheiterte Teile wieder laden dürfen. */
export function onViewAction(fn: () => void): () => void {
  watching.add(fn);
  return () => void watching.delete(fn);
}

/** Jemand hat etwas getan: Gescheiterte Teile dürfen beim nächsten Zeichnen neu laden. Nie beim Zeichnen aufrufen. */
export function viewAction(): void {
  actions += 1;
  const again = [...failed];
  failed.clear();
  for (const renew of again) renew();
  for (const fn of [...watching]) fn();
}

export interface LateView<P> {
  (props: P): React.JSX.Element;
  /** Code holen, ohne zu zeichnen. Ein Fehler bleibt still; beim Öffnen lädt der Teil selbst. */
  preload(): Promise<void>;
}

export function lateView<P extends object>(load: () => Promise<ComponentType<P>>): LateView<P> {
  let ready: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const get = () => (pending ??= load().then((c) => (ready = c), (e: unknown) => { pending = undefined; throw e; }));
  async function drawn(): Promise<ComponentType<P>> {
    for (let left = TRIES - 1; ; left -= 1) {
      try { return await get(); } catch (e) { if (left <= 0) throw e; }
    }
  }
  const make = (): ComponentType<P> => lazy(async () => {
    const started = actions;
    try {
      return { default: await drawn() as ComponentType<object> };
    } catch (e) {
      const renew = () => { Later = make(); };
      // Wer inzwischen weitergegangen ist, hat diesen Fehler nie gesehen: Das nächste Öffnen lädt neu.
      if (started === actions) failed.add(renew);
      else renew();
      throw e;
    }
  }) as unknown as ComponentType<P>;
  let Later = make();
  function View(props: P) {
    // Einmal je Einhängen entschieden: wird der Code erst danach fertig, bleibt die gezeichnete Ansicht dieselbe.
    const [Screen] = useState<ComponentType<P>>(() => ready ?? Later);
    return <Screen {...props} />;
  }
  View.preload = () => get().then(() => undefined, () => undefined);
  return View;
}
