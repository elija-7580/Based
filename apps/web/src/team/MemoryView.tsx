// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Reiter „Memory“ im Bereich Agents (Etappe 7): was jeder Agent sich gemerkt hat, mit Quelle. „Open“ öffnet die
// Memory als Seite (dort bearbeiten), „Forget“ legt sie in den Papierkorb (rückgängig zu machen). Memories, die du
// selbst oder der Chat gespeichert hast, stehen weiter unter Settings → Memories.
import type { AgentSnapshot, MemoryRecord } from "@based/brain";
import { BasedButton, BasedEmpty } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BrainClient } from "../brain/client.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { memoryGroups } from "./memory.js";

export function MemoryView({ client, snap, only, onShowAll, onNavigate }: {
  client: StoreClient; snap: AgentSnapshot | undefined; only?: string | undefined; onShowAll: () => void; onNavigate: (r: Route) => void;
}) {
  const brain = useMemo(() => new BrainClient(client), [client]);
  const [memories, setMemories] = useState<MemoryRecord[]>();
  const load = useCallback(() => { void brain.memories().then(setMemories, () => setMemories([])); }, [brain]);
  // neu laden, wenn sich bei den Agenten etwas tut (ein Lauf kann gerade etwas gemerkt haben)
  useEffect(load, [load, snap]);
  const groups = useMemo(() => memoryGroups(memories ?? [], snap, only), [memories, snap, only]);
  if (!memories) return null;
  if (!groups.length) {
    return <BasedEmpty icon={<Icon name="bulb" />} title="Nothing remembered yet" testID="team-memory-empty"
      description="When an agent saves a fact during a run, it shows up here under that agent, with the page it came from." />;
  }
  const forget = (id: string) => void client.command({ op: "trash", ids: [id] }).then(load);
  return (
    <>
      {groups.map((g) => (
        <section key={g.agentID} className="team-work" aria-label={`${g.name} memory`} data-testid="team-memory-group">
          <h2 className="t-section team-memory-head">{g.name}<span className="t-meta"> · {g.rows.length === 1 ? "1 memory" : `${g.rows.length} memories`}</span>
            {only ? <BasedButton label="Show all agents" variant="ghost" onClick={onShowAll} /> : null}</h2>
          {g.rows.length ? (
            <ul className="group" aria-label={`What ${g.name} remembers`}>
              {g.rows.map((m) => (
                <li key={m.id} className="row" aria-label={m.title} data-testid="team-memory-row">
                  <span className="tile"><Icon name="bulb" /></span>
                  <span className="grow team-text">
                    <strong>{m.title}</strong>
                    <span className="t-desc">
                      {m.kind}{m.status === "Active" ? "" : ` · ${m.status}`}
                      {m.source ? <> · from <a href={`#page-${m.source.id}`} onClick={(e) => { e.preventDefault(); onNavigate({ name: "page", id: m.source!.id }); }}>{m.source.title}</a></> : null}
                    </span>
                  </span>
                  <BasedButton label="Open" variant="ghost" ariaLabel={`Open memory ${m.title}`} onClick={() => onNavigate({ name: "page", id: m.id })} />
                  <BasedButton label="Forget" variant="ghost" ariaLabel={`Forget ${m.title}`} onClick={() => forget(m.id)} />
                </li>
              ))}
            </ul>
          ) : <p className="t-desc">Nothing remembered yet.</p>}
        </section>
      ))}
    </>
  );
}
