// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Squad als Bild (Elija 11.12.2026: „Orchestration von den Agents mit der Visualisierung, mit diesen Squads“): die
// Leitung oben, die Mitglieder darunter, dazwischen die Übergaben der letzten sieben Tage. Jede Kachel zeigt, was der
// Agent gerade tut (Präsenzpunkt, Titel, Laufzeit); eine laufende Übergabe ist als Marker-Linie hervorgehoben. Ein
// Klick auf eine Kachel öffnet den Lauf, an dem der Agent sitzt (oder seine letzte Übergabe). Zeigt Agenten, nicht
// Läufe: der Graph aus Läufen und Abhängigkeiten gehört zur Projekt-Ebene. Verhalten nach Vorbild Multica, ohne Code.
import { useMemo } from "react";
import type { AgentSnapshot } from "@based/brain";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { elapsed, PRESENCE_LABEL, squadMap, type SquadNode } from "./model.js";

const DOT = { working: "dot agent", needsYou: "dot error-dot", queued: "dot team-dot-queued", idle: "dot" } as const;

function Node({ n, lead, now, onNavigate }: { n: SquadNode; lead?: boolean; now: number; onNavigate: (r: Route) => void }) {
  const target = n.now?.runID ?? n.lastRunID;
  const line = n.now ? `${PRESENCE_LABEL[n.presence]}${n.presence === "working" ? ` · ${elapsed(now - n.now.startedAt)}` : ""} · ${n.now.title}` : n.role ?? PRESENCE_LABEL[n.presence];
  const body = (
    <>
      <span className="tile team-avatar"><Icon name="agent" /><span className={DOT[n.presence]} aria-hidden="true" /></span>
      <span className="team-text">
        <strong>{n.name}{lead ? <span className="t-meta squad-lead-tag"> · lead</span> : null}</strong>
        <span className="t-desc">{line}</span>
      </span>
    </>
  );
  return target ? (
    <button type="button" className="squad-node" data-presence={n.presence} data-lead={lead ? "" : undefined} aria-label={`${n.name}: ${line}. Open run`}
      onClick={() => onNavigate({ name: "agent", id: target })}>{body}</button>
  ) : (
    <span className="squad-node" data-presence={n.presence} data-lead={lead ? "" : undefined}>{body}</span>
  );
}

export function SquadMap({ snap, squadID, now, onNavigate }: { snap: AgentSnapshot; squadID: string; now: number; onNavigate: (r: Route) => void }) {
  const m = useMemo(() => squadMap(snap, squadID, now), [snap, squadID, now]);
  if (!m) return null;
  return (
    <section className="squad-map" aria-label={`${m.name} at work`} data-testid="squad-map">
      <h2 className="t-section">{m.name}</h2>
      <div className="squad-canvas" role="group" aria-description={m.label}>
        <span className="squad-top"><Node n={m.lead} lead now={now} onNavigate={onNavigate} /></span>
        {m.members.length ? (
          <ul className="squad-members" style={{ ["--squad-cols" as string]: m.members.length }}>
            {m.members.map((n) => (
              <li key={n.id} className="squad-branch" data-live={n.live ? "" : undefined} data-testid="squad-member">
                <span className="squad-edge" aria-hidden="true" />
                <span className="t-meta squad-handoffs" data-testid="squad-handoffs">{n.handoffs ? `${n.handoffs} ${n.handoffs === 1 ? "handoff" : "handoffs"}` : "no handoffs"}{n.live ? " · now" : ""}</span>
                <Node n={n} now={now} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        ) : <p className="t-desc">No members yet. Edit the squad to add agents.</p>}
      </div>
    </section>
  );
}
