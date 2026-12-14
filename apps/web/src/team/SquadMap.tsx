// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Squad als Bild (Elija 11.12.2026: „Orchestration von den Agents mit der Visualisierung, mit diesen Squads“): die
// Leitung oben, die Mitglieder darunter, dazwischen die Übergaben der letzten sieben Tage. Jede Kachel zeigt, was der
// Agent gerade tut (Präsenzpunkt, Titel, Laufzeit); eine laufende Übergabe ist als Marker-Linie hervorgehoben. Ein
// Klick auf „Open“ in einer Kachel öffnet den Lauf, an dem der Agent sitzt (oder seine letzte Übergabe). Zeigt Agenten, nicht
// Läufe: der Graph aus Läufen und Abhängigkeiten gehört zur Projekt-Ebene. Verhalten nach Vorbild Multica, ohne Code.
import { useMemo } from "react";
import type { AgentSnapshot } from "@based/brain";
import { BasedButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { objectAttr } from "../shell/objects.js";
import type { TasksUiState } from "../tasks/runtime.js";
import { elapsed, squadMap, type SquadNode } from "./model.js";

const DOT = { working: "dot agent", needsYou: "dot error-dot", queued: "dot team-dot-queued", idle: "dot" } as const;

interface Actions {
  onNavigate: (r: Route) => void;
  approvals: TasksUiState["approvals"];
  decide: (run: string, call: string, ok: boolean) => void;
}

function Node({ n, lead, now, onNavigate, approvals, decide, runs }: Actions & {
  n: SquadNode; lead?: boolean; now: number; runs: AgentSnapshot["runs"];
}) {
  const run = n.current;
  const line = [n.state, run?.data.title || n.role, n.now && n.presence === "working" && n.now.runID === run?.id ? elapsed(now - n.now.startedAt) : ""].filter(Boolean).join(" · ");
  const open = () => onNavigate(run ? { name: "agent", id: run.id } : { name: "team", tab: "agents", item: n.id });
  return (
    <section className="squad-unit" aria-label={n.name}>
      <section className="squad-node" data-object={objectAttr("agent", n.id)} data-presence={n.presence} data-lead={lead ? "" : undefined}
        onClick={e => { if (!(e.target as Element).closest("button")) open(); }}>
        <span className="tile team-avatar"><Icon name="agent" /><span className={DOT[n.presence]} aria-hidden="true" /></span>
        <span className="team-text">
          <strong>{n.name}{lead ? <small className="t-meta squad-lead-tag"> · lead</small> : null}</strong>
          <span className="t-desc" title={line}>{line}</span>
        </span>
        <BasedButton label="Open" variant="ghost" ariaLabel={n.name + ": " + line + (run ? ". Open run" : ". Open agent")} onClick={open} />
      </section>
      {run?.data.taskRowID ? <BasedButton variant="ghost" label="Open task" onClick={() => onNavigate({ name: "page", id: run.data.taskRowID! })} /> : null}
      {n.transfers.map(edge => <section key={edge.id} data-object={objectAttr("run", edge.id)}>
        <BasedButton variant="ghost" label={edge.from + " → " + n.name} ariaLabel={"Open handoff: " + edge.title} onClick={() => onNavigate({ name: "agent", id: edge.id })} />
        <p className="t-desc">{edge.title}</p>
      </section>)}
      {approvals.map(a => {
        const owner = runs.find(r => r.id === a.runID && r.data.agentID === n.id);
        if (!owner) return null;
        const answer = (ok: boolean) => decide(a.runID, a.callID, ok);
        return <section key={JSON.stringify([a.runID, a.callID])} data-squad-approval="" aria-label="Approval needed" data-object={objectAttr("run", owner.id)}
          onKeyDown={e => {
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.nativeEvent.isComposing || !["a", "d"].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            answer(e.key === "a");
          }}>
          <strong>{owner.data.title} · {a.name}</strong>
          <details><summary>Review input</summary><pre>{JSON.stringify(a.input, null, 2)}</pre></details>
          <BasedButton label="Allow" keys="A" onClick={() => answer(true)} />
          <BasedButton label="Deny" keys="D" variant="ghost" onClick={() => answer(false)} />
        </section>;
      })}
    </section>
  );
}

export function SquadMap({ snap, squadID, now, ...actions }: Actions & { snap: AgentSnapshot; squadID: string; now: number }) {
  const runs = snap.runs.filter(r => r.data.squadID === squadID && r.data.kind !== "request");
  const m = useMemo(() => squadMap(snap, squadID, now), [snap, squadID, now]);
  if (!m) return null;
  return (
    <section className="squad-map" data-object={objectAttr("squad", squadID)} aria-label={`${m.name} at work`} data-testid="squad-map">
      <h2 className="t-section">{m.name}</h2>
      <div className="squad-canvas" role="group" aria-description={m.label}>
        <span className="squad-top"><Node n={m.lead} lead now={now} {...actions} runs={runs} /></span>
        {m.members.length ? (
          <ul className="squad-members" style={{ ["--squad-cols" as string]: m.members.length }}>
            {m.members.map((n) => (
              <li key={n.id} className="squad-branch" data-live={n.live ? "" : undefined} data-testid="squad-member">
                <span className="squad-edge" aria-hidden="true" />
                <span className="t-meta squad-handoffs" data-testid="squad-handoffs">{n.handoffs ? `${n.handoffs} ${n.handoffs === 1 ? "handoff" : "handoffs"}` : "no handoffs"}{n.live ? " · now" : ""}</span>
                <Node n={n} now={now} {...actions} runs={runs} />
              </li>
            ))}
          </ul>
        ) : <p className="t-desc">No members yet. Edit the squad to add agents.</p>}
      </div>
    </section>
  );
}
