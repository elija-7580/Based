// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { flushSync } from "react-dom";

export const TICK_MS = 350;
/** Haken, die noch nicht gelten. */
const ticks = new Set<() => void>();
/**
 * Ein Haken steht erst einen Augenblick da, dann ändert sich die Liste. `run` ist beim Tipp schon an seine Zeile und ihre Datenbank gebunden:
 * Er trifft nichts anderes, auch wenn inzwischen neu gezeichnet wurde. Verschwindet die App, oder tippt jemand weiter (`settleTicks`), geschieht es sofort.
 */
export function afterTick(run: () => unknown) {
  const now = () => { ticks.delete(now); clearTimeout(wait); document.removeEventListener("visibilitychange", now); run(); };
  const wait = setTimeout(now, TICK_MS);
  document.addEventListener("visibilitychange", now);
  ticks.add(now);
}
/**
 * Vor jedem anderen Tipp der Hülle: Der Haken gilt sofort und ist gezeichnet, solange seine Liste noch da ist. Die Hülle merkt sich die letzte,
 * die sie bekam, und zeigte sonst beim Zurückkommen kurz ein leeres Kästchen.
 */
export const settleTicks = () => { if (ticks.size) flushSync(() => { for (const now of [...ticks]) now(); }); };
