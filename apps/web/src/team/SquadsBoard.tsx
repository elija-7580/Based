// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Die Squads-Seite als Bild zum Anfassen (Elija 25.12.2026: „grafisch herumschieben“): oben alle Agenten, darunter je
// Squad das Organigramm mit dem, was gerade läuft (SquadMap). Ein Zug speichert sofort und lässt sich zurücknehmen.
import { useMemo, useState } from "react";
import type { AgentSnapshot } from "@based/brain";
import { BasedButton, BasedListRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { runUndoable } from "../shell/pageUndo.js";
import type { Route } from "../shell/router.js";
import type { TasksUiState } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { agentRows } from "./model.js";
import { useSeatDrag } from "./seatDrag.js";
import { seatMenu } from "./seatMenu.js";
import { SquadMap, type SquadEdit } from "./SquadMap.js";
import { isFull, planMove, seated, type Move, type Seats } from "./squadSeats.js";
import { draftOf, suggestAgents, suggestSquads, teamInput, type AgentSuggestion, type SquadSuggestion } from "./squadSuggest.js";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function SquadsBoard({ client, snap, now, readOnly, approvals, decide, onNavigate, onEdit }: {
  client: StoreClient; snap: AgentSnapshot; now: number; readOnly: boolean; approvals: TasksUiState["approvals"];
  decide: (run: string, call: string, tool: string, ok: boolean) => Promise<unknown>; onNavigate: (r: Route) => void; onEdit: (id: string) => void;
}) {
  const people = useMemo(() => agentRows(snap, now), [snap, now]);
  const [error, setError] = useState<string>();
  const squads = snap.squads ?? [];
  const seats = useMemo(() => new Map<string, Seats>(squads.map((q) => [q.id, {
    leaderID: q.data.leaderID, memberIDs: q.data.memberIDs.filter((m) => m !== q.data.leaderID && people.some((p) => p.id === m)),
  }])), [squads, people]);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "Agent";
  const squadName = (id: string) => squads.find((q) => q.id === id)?.name ?? "the squad";
  const run = (input: ReturnType<typeof teamInput>, text: string) => {
    setError(undefined);
    runUndoable(client, { op: "agents", q: { op: "saveTeam", input } }, text).catch((e: unknown) => setError(message(e)));
  };
  const move = (m: Move) => {
    if (readOnly) return;
    const out = planMove(seats, m);
    if (!out.size) return;
    const who = nameOf(m.id);
    const text = m.to.at === "out" ? `Removed ${who} from ${squadName(m.from!)}` : m.to.at === "lead" ? `${who} leads ${squadName(m.squad!)}`
      : m.from === m.squad ? `Moved ${who}` : `Added ${who} to ${squadName(m.squad!)}`;
    run({ squads: [...out].map(([id, s]) => ({ id, patch: { leaderID: s.leaderID, memberIDs: [...s.memberIDs] } })) }, text);
  };
  const drag = useSeatDrag((id, from, d) => move({ id, from, to: d.to, squad: d.squad }), readOnly);
  const addSuggested = (squad: string, a: AgentSuggestion) => {
    if (a.id) return move({ id: a.id, squad, to: { at: "member" } });
    const s = seats.get(squad)!;
    run({ newAgents: [{ key: a.key, input: a.draft }], squads: [{ id: squad, patch: { memberIDs: [...s.memberIDs, a.key] } }] }, `Added ${a.draft.name} to ${squadName(squad)}`);
  };
  const editFor = (id: string): SquadEdit | undefined => {
    const s = seats.get(id), q = squads.find((x) => x.id === id);
    if (readOnly || !s || !q) return undefined;
    const suggested = suggestAgents(snap, q.name + " " + (q.data.instructions ?? ""), [s.leaderID, ...s.memberIDs].map(nameOf)).filter((a) => !a.id || !seated(s, a.id));
    const rest = people.filter((p) => !seated(s, p.id) && !suggested.some((a) => a.id === p.id));
    return {
      drag,
      menu: (agent) => seatMenu(s, agent, (to) => move({ id: agent, from: id, squad: id, to })),
      add: isFull(s) ? undefined : [
        ...suggested.map((a) => ({ label: a.draft.name, description: "Suggested · " + a.draft.role, onSelect: () => addSuggested(id, a) })), {},
        ...rest.map((p) => ({ label: p.name, description: p.detail, onSelect: () => move({ id: p.id, squad: id, to: { at: "member" } }) })), {},
        { label: "New agent…", onSelect: () => onEdit(id) },
      ],
    };
  };
  if (!squads.length) return null;
  return <>
    {readOnly ? null : <section className="squad-tray" data-native-skip="" data-seat-drop="out" data-drop={drag.held?.from ? drag.mark(undefined, "out") : undefined} aria-label="Your agents" data-testid="squad-tray">
      <h2 className="t-section">Your agents</h2>
      <p className="t-desc">{drag.held?.from ? "Drop here to take the agent out of the squad." : "Drag an agent into a squad, or onto the lead to hand it over."}</p>
      <ul className="squad-tray-list">
        {people.map((p) => <li key={p.id} className="seat-chip" title={p.detail} {...drag.grab(p.id, p.name)}><Icon name="agent" size={16} /><span>{p.name}</span></li>)}
      </ul>
    </section>}
    {error ? <p role="alert" className="routine-error">{error}</p> : null}
    {squads.map((q) => <SquadMap key={q.id} client={client} approvals={approvals} decide={decide} snap={snap} squadID={q.id} now={now} onNavigate={onNavigate} edit={editFor(q.id)} />)}
    {drag.ghost}
  </>;
}

/** Fertige Squads zum Anlegen: mit einem Klick, oder erst ansehen und ändern. */
export function SquadSuggestions({ client, snap, onReview }: { client: StoreClient; snap: AgentSnapshot; onReview: (s: SquadSuggestion) => void }) {
  const list = useMemo(() => suggestSquads(snap), [snap]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (!list.length) return null;
  const create = (s: SquadSuggestion) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    runUndoable(client, { op: "agents", q: { op: "saveTeam", input: teamInput(draftOf(s)) } }, `Created ${s.name}`)
      .catch((e: unknown) => setError(message(e))).finally(() => setBusy(false));
  };
  return <section className="team-work" aria-label="Suggested squads" data-testid="squad-ideas">
    <h2 className="t-section">Suggested squads</h2>
    <ul className="team-rows">
      {list.map((s) => <BasedListRow key={s.id} as="li" ariaLabel={s.name} title={s.name} icon={<Icon name="teamspace" size={16} />}
        description={s.agents.map((a) => a.draft.name).join(", ")} actionsShown="always" actions={<>
          <BasedButton label="Review" variant="ghost" ariaLabel={`Review ${s.name}`} onClick={() => onReview(s)} />
          <BasedButton label="Create" variant="ghost" ariaLabel={`Create ${s.name}`} disabled={busy} onClick={() => create(s)} />
        </>} />)}
    </ul>
    {error ? <p role="alert" className="routine-error">{error}</p> : null}
  </section>;
}
