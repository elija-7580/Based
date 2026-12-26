// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gewählter Zeitraum und Größe unter Agents → Analytics, je Gerät gemerkt: Wegsehen und Zurückkommen stellte beides
// auf „14 days“ und „Runs“ zurück (Astra, 26. 12. 2026, Befund 40).
import { ANALYTICS_DAYS, METRICS, PERIODS, type Metric } from "./analytics.js";

export interface AnalyticsChoice { period: string; metric: Metric }

const KEY = "based.analytics.v1";
const standard: AnalyticsChoice = { period: String(ANALYTICS_DAYS), metric: "runs" };

/** Nur, was es noch gibt; alles andere ist der Standard. */
export function readChoice(raw: unknown): AnalyticsChoice {
  const o = raw as Partial<AnalyticsChoice> | null;
  return {
    period: PERIODS.find((p) => p.id === o?.period)?.id ?? standard.period,
    metric: METRICS.find((m) => m.id === o?.metric)?.id ?? standard.metric,
  };
}

// Im privaten Fenster ohne Speicher gilt die Wahl, bis neu geladen wird.
let current: AnalyticsChoice | undefined;
export const analyticsChoice = {
  get(): AnalyticsChoice {
    if (!current) {
      try { current = readChoice(JSON.parse(localStorage.getItem(KEY) ?? "null")); }
      catch { current = standard; }
    }
    return current;
  },
  set(next: AnalyticsChoice) {
    current = next;
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* bleibt im Speicher */ }
  },
};
