// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AgentRow } from "./model.js";

/** Sieben Tage als Balken: Höhe = Läufe des Tages (am eigenen Höchstwert gemessen), oben der fehlgeschlagene Anteil. */
export function Spark({ a }: { a: AgentRow }) {
  return (
    <span className="team-spark" role="img" aria-label={a.sparkLabel} title={a.sparkLabel} data-testid="team-spark">
      {a.spark.map((d) => {
        const total = d.done + d.failed + d.other;
        return (
          <span key={d.startMs} className="team-spark-day">
            <span className="team-spark-bar" style={{ height: `${Math.round((total / a.sparkPeak) * 100)}%` }} data-empty={total ? undefined : ""}>
              {d.failed ? <span className="team-spark-failed" style={{ flexGrow: d.failed }} /> : null}
              {total - d.failed ? <span className="team-spark-ok" style={{ flexGrow: total - d.failed }} /> : null}
            </span>
          </span>
        );
      })}
    </span>
  );
}
