// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { HomeProps } from "../screens/Home.js";
import type { ShellState } from "../worker/client.js";

/** Was Home vom Stand der Hülle zeigt. Wer in Home mehr davon liest, trägt es hier ein. */
const shown = (s: ShellState): readonly unknown[] => [s.ready, s.outline, s.titles, s.agents, s.error, s.status.state === "readonly"];

/** Vergleich für `memo(Home)`: gleich, wenn alle Eigenschaften gleich sind und vom Stand das, was Home zeigt. */
export function sameHome(a: HomeProps, b: HomeProps): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof HomeProps)[]);
  for (const k of keys) if (k !== "state" && !Object.is(a[k], b[k])) return false;
  if (a.state === b.state) return true;
  const was = shown(a.state);
  return shown(b.state).every((v, i) => Object.is(v, was[i]));
}
