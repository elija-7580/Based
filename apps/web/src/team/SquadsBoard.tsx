// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Die Squads-Seite als Bild zum Anfassen (Elija 25.12.2026: „grafisch herumschieben“): oben alle Agenten, darunter je
// Squad das Organigramm mit dem, was gerade läuft (SquadMap). Ein Zug speichert sofort und lässt sich zurücknehmen.
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentSnapshot, TeamResult } from "@based/brain";
import { BasedButton, BasedListRow, BasedMenu } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { runUndoable, runUndoableResult } from "../shell/pageUndo.js";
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

export function SquadsBoard({ client, snap, now, readOnly, approvals, decide, target, onNavigate, onAssign, onEdit }: {
  client: StoreClient; snap: AgentSnapshot; now: number; readOnly: boolean; approvals: TasksUiState["approvals"];
  decide: (approval: TasksUiState["approvals"][number], ok: boolean) => Promise<unknown>; onNavigate: (r: Route) => void; onEdit: (id: string) => void;
  /** Squad aus einem Link (#team-squads/<id>): bekommt den Fokus und ist markiert. */
  target?: string | undefined; onAssign: (id: string) => void;
}) {
  const people = useMemo(() => agentRows(snap, now), [snap, now]);
  const [error, setError] = useState<string>();
  const squads = snap.squads ?? [];
  const seats = useMemo(() => new Map<string, Seats>(squads.map((q) => [q.id, {
    leaderID: q.data.leaderID, memberIDs: q.data.memberIDs.filter((m) => m !== q.data.leaderID && people.some((p) => p.id === m)),
  }])), [squads, people]);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "Agent";
  const squadName = (id: string) => squads.find((q) => q.id === id)?.name ?? "the squad";
  // Ein zweiter Zug kommt oft, bevor der erste im Bild ist: Er baut auf dem Abgeschickten auf (Astra Runde 2, E5-011).
  const ahead = useRef(new Map<string, { seats: Seats; open: number }>());
  const shown = useRef(seats);
  shown.current = seats;
  const settle = () => { for (const [id, a] of ahead.current) if (!a.open || JSON.stringify(a.seats) === JSON.stringify(shown.current.get(id))) ahead.current.delete(id); };
  useEffect(settle, [seats]);
  const latest = () => new Map([...shown.current].map(([id, s]) => [id, ahead.current.get(id)?.seats ?? s]));
  /** `result`: die Besetzung, sobald gespeichert ist (neue Agenten haben erst dann ihre Kennung). */
  const run = (input: ReturnType<typeof teamInput>, text: string, next: ReadonlyMap<string, Seats>, result = (_: TeamResult | undefined) => next) => {
    setError(undefined);
    for (const [id, s] of next) ahead.current.set(id, { seats: s, open: (ahead.current.get(id)?.open ?? 0) + 1 });
    return runUndoableResult<TeamResult | undefined>(client, { op: "agents", q: { op: "saveTeam", input } }, () => text)
      .then(({ value }) => {
        const saved = result(value);
        for (const id of next.keys()) {
          const a = ahead.current.get(id), s = saved.get(id);
          if (!s) ahead.current.delete(id); else if (a?.open === 1) a.seats = s;
        }
      },
        (e: unknown) => { for (const id of next.keys()) ahead.current.delete(id); setError(message(e)); })
      .finally(() => { for (const id of next.keys()) { const a = ahead.current.get(id); if (a) a.open--; } });
  };
  /** Solange ein neuer Agent entsteht, kennt die Reihe seine Kennung noch nicht: Weitere Züge warten so lange. */
  const adding = useRef<Promise<unknown>>(undefined);
  const move = (m: Move) => {
    if (readOnly) return;
    if (adding.current) { void adding.current.then(() => move(m)); return; }
    const out = planMove(latest(), m);
    if (!out.size) return;
    const who = nameOf(m.id);
    const text = m.to.at === "out" ? `Removed ${who} from ${squadName(m.from!)}` : m.to.at === "lead" ? `${who} leads ${squadName(m.squad!)}`
      : m.from === m.squad ? `Moved ${who}` : `Added ${who} to ${squadName(m.squad!)}`;
    void run({ squads: [...out].map(([id, s]) => ({ id, patch: { leaderID: s.leaderID, memberIDs: [...s.memberIDs] } })) }, text, out);
  };
  const drag = useSeatDrag((id, from, d) => move({ id, from, to: d.to, squad: d.squad }), readOnly);
  const addSuggested = (squad: string, a: AgentSuggestion) => {
    if (a.id) return move({ id: a.id, squad, to: { at: "member" } });
    if (adding.current) { void adding.current.then(() => addSuggested(squad, a)); return; }
    const s = latest().get(squad)!;
    if (isFull(s)) return;
    const to = (id: string) => new Map([[squad, { ...s, memberIDs: [...s.memberIDs, id] }]]);
    const made = run({ newAgents: [{ key: a.key, input: a.draft }], squads: [{ id: squad, patch: { memberIDs: [...s.memberIDs, a.key] } }] }, `Added ${a.draft.name} to ${squadName(squad)}`,
      to(a.key), (value) => (value ? to(value.agentIDs[0]!) : new Map()));
    adding.current = made;
    void made.finally(() => { if (adding.current === made) adding.current = undefined; });
  };
  const editFor = (id: string): SquadEdit | undefined => {
    const s = seats.get(id), q = squads.find((x) => x.id === id);
    if (readOnly || !s || !q) return undefined;
    const suggested = suggestAgents(snap, q.name + " " + (q.data.instructions ?? ""), [s.leaderID, ...s.memberIDs].map(nameOf)).filter((a) => !a.id || !seated(s, a.id));
    const rest = people.filter((p) => !seated(s, p.id) && !suggested.some((a) => a.id === p.id));
    return {
      drag, onAssign: () => onAssign(id), onEdit: () => onEdit(id),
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
      <h2 className="t-section">{drag.held?.from ? "Drop here to remove from the squad" : "Your agents"}</h2>
      <ul className="squad-tray-list">
        {people.map((p) => <li key={p.id} className="seat-chip" title={[p.detail, "Drag into a squad"].filter(Boolean).join(" · ")} {...drag.grab(p.id, p.name)}><Icon name="agent" size={16} /><span>{p.name}</span></li>)}
      </ul>
    </section>}
    {error ? <p role="alert" className="routine-error">{error}</p> : null}
    <div data-testid="team-squads">{squads.map((q) => <SquadMap key={q.id} target={target === q.id} client={client} approvals={approvals} decide={decide} readOnly={readOnly} snap={snap} squadID={q.id} now={now} onNavigate={onNavigate} edit={editFor(q.id)} />)}</div>
    {drag.ghost}
  </>;
}

/** Fertige Squads zum Anlegen: mit einem Klick, oder erst ansehen und ändern. */
export function SquadSuggestions({ client, snap, onReview }: { client: StoreClient; snap: AgentSnapshot; onReview: (s: SquadSuggestion) => void }) {
  const list = useMemo(() => suggestSquads(snap), [snap]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const phone = useIsPhone();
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
      {list.map((s) => <BasedListRow key={s.id} as="li" lines={phone ? 2 : 1} ariaLabel={s.name} title={s.name} icon={<Icon name="teamspace" size={16} />}
        description={s.agents.map((a) => a.draft.name).join(", ")} actionsShown="always" actions={phone ? <BasedMenu label="Actions" ariaLabel={`Actions for ${s.name}`} variant="ghost" align="end" icon={<Icon name="more" size={18} />} items={[
          { label: "Review", onSelect: () => onReview(s) }, { label: "Create", disabled: busy, onSelect: () => create(s) },
        ]} /> : <>
          <BasedButton label="Review" variant="ghost" ariaLabel={`Review ${s.name}`} onClick={() => onReview(s)} />
          <BasedButton label="Create" variant="ghost" ariaLabel={`Create ${s.name}`} disabled={busy} onClick={() => create(s)} />
        </>} />)}
    </ul>
    {error ? <p role="alert" className="routine-error">{error}</p> : null}
  </section>;
}
