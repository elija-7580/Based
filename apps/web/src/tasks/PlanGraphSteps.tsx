// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten-Graph: die Schritte eines vorgeschlagenen Plans (`plan_graph`) an der Auftragskarte – je Welle eine Zeile,
// Schritte einer Welle laufen parallel. Je Schritt Titel, Rolle, eigener Agent und worauf er wartet; ein Prüfschritt
// (ADR 0020) nennt seine Kriterien, bevor jemand zustimmt. Nur Anzeige; „Go ahead“ und „File as note“ bleiben die
// Knöpfe der Karte.
import type { GraphStepView } from "@based/brain";
import "./plan-graph.css";

export function PlanGraphSteps({ waves }: { waves: readonly { wave: number; steps: readonly GraphStepView[] }[] }) {
  return (
    <ol className="plan-graph" aria-label="Steps by wave" data-testid="plan-graph">
      {waves.map((w) => (
        <li key={w.wave} className="plan-graph-wave" data-testid="plan-graph-wave">
          <span className="t-meta plan-graph-label">{`Wave ${w.wave}`}</span>
          <ul className="plan-graph-steps">
            {w.steps.map((s) => {
              const sub = [s.review ? "Independent review" : s.role, s.agent, s.after.length ? `after ${s.after.join(", ")}` : ""].filter(Boolean).join(" · ");
              return (
                <li key={s.id} className="plan-graph-step" data-testid="plan-graph-step" data-role={s.role}>
                  <span className="plan-graph-title">{s.title}</span>
                  {sub ? <span className="plan-graph-sub">{sub}</span> : null}
                  {s.review?.length ? (
                    <ul className="plan-graph-criteria" aria-label={`Acceptance criteria for ${s.title}`} data-testid="plan-graph-review">
                      {s.review.map((title, i) => <li key={i}>{title}</li>)}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}
