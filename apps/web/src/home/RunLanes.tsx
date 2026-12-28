// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Lauf als Zeitachse (Multica-Abgleich): zwei Bahnen „Model“ und „Tools“ auf echter Uhr, darunter die Schritte mit
// Uhrzeit, Dauer und Kurzinhalt, filterbar. Ein Klick auf einen Werkzeug-Balken springt zu seinem Schritt. Gerechnet
// in @based/brain/home (runLanes.ts); ohne Uhrzeiten (ältere Läufe) nur die Schritte.
import { BasedField } from "@based/ui/astryx";
import type { RunLanes } from "@based/brain/home";
import { useEffect, useMemo, useState } from "react";
import { clock } from "./hooks.js";

const dur = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

export function RunLanesView({ lanes: l }: { lanes: RunLanes }) {
  const [filter, setFilter] = useState("");
  const span = Math.max(1, l.endMs - l.startMs);
  const pos = (ms: number) => `${((ms - l.startMs) / span) * 100}%`;
  const width = (a: number, b: number) => `max(var(--space-half), ${((b - a) / span) * 100}%)`;
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? l.steps.filter((s) => `${s.label} ${s.detail}`.toLowerCase().includes(q)) : l.steps;
  }, [l.steps, filter]);
  // Ein Balken führt immer zu seinem Schritt; blendet der Filter ihn aus, geht der Filter weg (Astra, E1-034).
  const [jump, setJump] = useState<{ id: string }>();
  useEffect(() => {
    const target = jump && document.getElementById(`step-${jump.id}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest" });
  }, [jump]);
  const goTo = (id: string) => { if (!shown.some((s) => s.id === id)) setFilter(""); setJump({ id }); };
  if (!l.steps.length && !l.bars.length) return null;
  const t = l.totals;
  return (
    <section className="run-lanes" aria-label="Steps" data-testid="run-lanes">
      <h2 className="t-section">Steps</h2>
      {l.timed ? (
        <>
          <p className="t-meta run-lanes-sum">Model {dur(t.modelMs)} · Tools {dur(t.toolMs)} ({t.calls} {t.calls === 1 ? "call" : "calls"}{t.failed ? `, ${t.failed} failed` : ""})</p>
          <div className="run-lanes-chart" role="group" aria-label={`Run timeline: ${l.bars.map((b) => `${b.label} ${dur(b.endMs - b.startMs)}${b.ok === false ? " failed" : ""}`).join(", ")}`} data-testid="run-lanes-chart">
            {(["model", "tool"] as const).map((lane) => (
              <div key={lane} className="run-lane">
                <span className="t-meta run-lane-name">{lane === "model" ? "Model" : "Tools"}</span>
                <span className="run-lane-track">
                  {l.bars.filter((b) => b.lane === lane).map((b, i) => (
                    <a key={i} className="run-lane-bar" data-lane={lane} data-ok={b.ok === false ? "no" : b.ok ? "yes" : undefined} data-running={b.running ? "" : undefined}
                      style={{ left: pos(b.startMs), width: width(b.startMs, b.endMs) }} title={`${b.label} · ${dur(b.endMs - b.startMs)}`}
                      {...(b.stepID ? { href: `#step-${b.stepID}`, onClick: (e) => { e.preventDefault(); goTo(b.stepID!); } } : { "aria-hidden": true })} />
                  ))}
                </span>
              </div>
            ))}
            <div className="run-lane run-lane-axis" aria-hidden="true">
              <span />
              <span className="run-lane-track t-meta"><span>{clock(l.startMs)}</span><span>{clock(l.endMs)}</span></span>
            </div>
          </div>
        </>
      ) : null}
      {l.steps.length > 4 ? <BasedField label="Filter steps" value={filter} onChange={setFilter} placeholder="Filter steps" /> : null}
      <ol className="run-steps" data-testid="run-steps">
        {shown.map((s) => (
          <li key={s.id} tabIndex={-1} id={`step-${s.id}`} className="run-step" data-kind={s.kind} data-ok={s.ok === false ? "no" : undefined} data-running={s.running ? "" : undefined}>
            <span className="t-meta run-step-time">{s.atMs !== undefined ? clock(s.atMs) : ""}</span>
            <span className="run-step-mark" aria-label={s.running ? "running" : s.ok === false ? "failed" : "done"} />
            <span className="run-step-text"><strong>{s.label}</strong>{s.detail ? <span className="t-desc"> {s.detail}</span> : null}</span>
            <span className="t-meta run-step-dur">{s.durationMs !== undefined ? dur(s.durationMs) : ""}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
