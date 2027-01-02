// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useCallback, useLayoutEffect, useRef } from "react";
import { MOTION, reducedMotion } from "./motion.js";
import type { History, Route } from "./router.js";
import { useScrollPlaces } from "./scrollPlaces.js";

interface Departure { route: Route; views: readonly Element[] }
interface PaneTravelProps { id: string; route: Route; history: History }

const panelOf = (id: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(".panes > .panel")].find((panel) => panel.dataset.paneTab === id);

/** Was mit der Seite wechselt. Kopfzeile und Tastenleiste bleiben beim Wechsel stehen. */
const viewsOf = (panel: HTMLElement | undefined): HTMLElement[] =>
  panel ? [...panel.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.matches(".topbar, .area-keys")) : [];

/**
 * Lässt eine Ansicht ein kleines Stück hereinrücken: weiter von rechts, zurück von links. Nur die Position, denn Text
 * und Knöpfe sollen vom ersten Bild an lesbar und bedienbar sein. `left` statt `transform`: Ein `transform` würde zum
 * Bezug der fest stehenden Gliederung (`.bx-outline`), die bei gerollter Seite sonst wegspringt.
 */
function arrive(view: HTMLElement, way: -1 | 1): () => void {
  const { position } = getComputedStyle(view);
  if (typeof view.animate !== "function" || (position !== "relative" && position !== "static" && position !== "")) return () => undefined;
  const lifted = position !== "relative";
  if (lifted) view.style.position = "relative";
  view.dataset.travel = way > 0 ? "forward" : "back";
  const rest = () => {
    if (lifted) view.style.position = "";
    delete view.dataset.travel;
  };
  const moving = view.animate([{ left: way > 0 ? "var(--space-2)" : "calc(-1 * var(--space-2))" }, { left: "0px" }], { duration: MOTION.base, easing: MOTION.ease });
  moving.onfinish = rest;
  return () => { moving.cancel(); rest(); };
}

/**
 * Seitenwechsel einer Fläche am Desktop (#850): Öffnen und Zurückgehen bewegen sich entgegengesetzt, eine neue Ansicht
 * beginnt oben, eine frühere steht wieder an ihrer Rollstelle. Ein anderer Tab und das erste Laden bewegen nichts.
 * Gehört in die Suspense der Fläche, damit beides erst mit der fertigen Ansicht geschieht.
 */
export function PaneTravel({ id, route, history }: PaneTravelProps) {
  const departure = useRef<Departure | undefined>(undefined);
  const find = useCallback((selector: string) => {
    const panel = panelOf(id);
    if (!panel) return [];
    return selector === ".panel" ? [panel] : [...panel.querySelectorAll<HTMLElement>(selector)];
  }, [id]);

  // Vor useScrollPlaces: Erst beginnt die neue Ansicht oben, dann kommt eine gemerkte Rollstelle zurück.
  useLayoutEffect(() => {
    const from = departure.current;
    departure.current = undefined;
    // Der Verlauf meldet sich, bevor React die alte Ansicht ersetzt.
    const unsubscribe = history.subscribe(() => { departure.current = { route, views: viewsOf(panelOf(id)) }; });
    const panel = panelOf(id);
    let rests: readonly (() => void)[] = [];
    // Bleibt die Ansicht stehen und wechselt nur ihre Auswahl (Mail, Einstellungen), ist das kein Seitenwechsel.
    if (panel && from && from.route !== route && !from.views.some((view) => view.isConnected)) {
      panel.scrollTop = 0;
      const way = history.travel(id, from.route);
      if (way !== 0 && !reducedMotion()) rests = viewsOf(panel).map((view) => arrive(view, way));
    }
    return () => {
      unsubscribe();
      for (const rest of rests) rest();
    };
  }, [history, id, route]);

  useScrollPlaces(history.subscribe, route, find);
  return null;
}
