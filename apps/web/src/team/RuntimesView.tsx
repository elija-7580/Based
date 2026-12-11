// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Runtimes: wo Agenten laufen können, ob es bereit ist, welche Agenten es nutzen, Läufe der letzten sieben Tage.
import { BasedButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { elapsed } from "./model.js";
import type { RuntimeRow } from "./runtimes.js";

export function RuntimesView({ rows, now, onSetup }: { rows: readonly RuntimeRow[]; now: number; onSetup: () => void }) {
  if (!rows.length) return <p className="t-desc" data-testid="team-runtimes-empty">No runtime yet. Add an API key, Ollama or your Claude or ChatGPT plan in Settings → AI.</p>;
  return (
    <ul className="group" aria-label="Runtimes" data-testid="team-runtimes">
      {rows.map((r) => (
        <li key={r.kind} className="row" aria-label={r.name} data-state={r.state}>
          <span className="tile team-avatar"><Icon name="settings" /><span className={r.state === "ready" ? "dot agent" : "dot"} aria-hidden="true" /></span>
          <span className="grow team-text">
            <strong>{r.name}</strong>
            <span className="t-desc" title={r.hint}>
              {r.where} · {r.state === "ready" ? "Ready" : "Needs setup"}
              {r.models.length ? ` · ${r.models.join(", ")}` : ""}
            </span>
            <span className="t-meta" data-testid="team-runtime-use">
              {r.agents.length ? r.agents.join(", ") : "No agent uses it"} · {r.runs} {r.runs === 1 ? "run" : "runs"} in 7 days{r.failed ? `, ${r.failed} failed` : ""}{r.lastMs ? ` · last ${elapsed(now - r.lastMs)} ago` : ""}
            </span>
          </span>
          {r.state === "ready" ? null : <BasedButton label="Set up" variant="ghost" ariaLabel={`Set up ${r.name}`} onClick={onSetup} />}
        </li>
      ))}
    </ul>
  );
}
