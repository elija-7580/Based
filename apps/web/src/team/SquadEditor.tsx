// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Squad anlegen und bearbeiten als Bild (Elija 25.12.2026: „wo kann ich hier agents hinzufügen?“, „deutlich automatischer
// mit suggestions … und grafisch herumschieben“): Leitung oben, Mitglieder darunter, daneben Vorschläge und die eigenen
// Agenten zum Hineinziehen. Neue Agenten entstehen hier mit dem Squad. Bis „Save“ ist alles ein Entwurf.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MAIN_AGENT_ID, SQUAD_MEMBERS_MAX, type AgentSnapshot, type TeamResult } from "@based/brain";
import { BasedButton, BasedConfirm, BasedField, BasedInlineForm, BasedMenu, BasedTextArea } from "@based/ui/astryx";
import { aiConfig } from "../chat/aiConfig.js";
import { Icon } from "../icons.js";
import { runUndoable, runUndoableResult } from "../shell/pageUndo.js";
import type { StoreClient } from "../worker/client.js";
import type { Blueprint } from "./agentBlueprint.js";
import { compareEdit, useClash } from "./edits.js";
import { draftText } from "./draftText.js";
import { agentRows } from "./model.js";
import { seatMenu } from "./seatMenu.js";
import { useSeatDrag, type SeatDrag } from "./seatDrag.js";
import { isFull, moveSeat, seated, type SeatTarget } from "./squadSeats.js";
import { draftOf, mergeSuggestion, parseSquad, SQUAD_SYSTEM, squadParts, squadPrompt, suggestAgents, teamInput, undoSuggestion, type SquadDraft, type SquadSuggestion } from "./squadSuggest.js";
import "./squadEditor.css";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Der Editor kennt nur einen Squad; der Name trägt die Ziele beim Ziehen. */
const HERE = "draft";
interface Person { id: string; name: string; role: string; isNew: boolean }

function Seat({ p, lead, drag, mark, index, menu }: { p: Person; lead?: boolean; drag: SeatDrag; mark: string | undefined; index?: number; menu: ReturnType<typeof seatMenu> }) {
  return (
    <div className="seat-card" {...drag.grab(p.id, p.name, HERE)} {...(index === undefined ? {} : { "data-seat": index })} data-drop={mark} data-testid="squad-seat" role="group" aria-label={p.name + (lead ? ", lead" : "")}>
      <Icon name="agent" size={16} />
      <span className="team-text"><strong title={p.name}>{p.name || "New agent"}</strong>{lead || p.isNew ? <span className="t-meta">{[lead ? "Lead" : "", p.isNew ? "New" : ""].filter(Boolean).join(" · ")}</span> : null}</span>
      <BasedMenu label={`More for ${p.name || "new agent"}`} icon={<Icon name="more" />} variant="ghost" align="end" items={menu} />
      {p.role ? <span className="t-desc seat-role" title={p.role}>{p.role}</span> : null}
    </div>
  );
}

function Pick({ id, name, role, drag, onAdd, disabled }: { id: string; name: string; role: string; drag: SeatDrag; onAdd: () => void; disabled: boolean }) {
  return (
    <li className="seat-card seat-pick" {...(disabled ? {} : drag.grab(id, name))} aria-label={name}>
      <Icon name="agent" size={16} />
      <span className="team-text"><strong title={name}>{name}</strong></span>
      <BasedButton label="Add" variant="ghost" ariaLabel={`Add ${name}`} disabled={disabled} onClick={onAdd} />
      {role ? <span className="t-desc seat-role" title={role}>{role}</span> : null}
    </li>
  );
}

export function SquadEditor({ client, snap, id, preset, onClose, onCreated }: {
  client: StoreClient; snap: AgentSnapshot; id: string | undefined; preset?: SquadSuggestion | undefined; onClose: () => void; onCreated: (id: string) => void;
}) {
  const cur = id ? snap.squads?.find((q) => q.id === id) : undefined;
  const everyone = useMemo(() => agentRows(snap), [snap]);
  const read = (): SquadDraft => {
    if (!cur) return preset ? draftOf(preset) : { name: "", how: "", seats: { leaderID: MAIN_AGENT_ID, memberIDs: [] }, fresh: {} };
    const known = (a: string) => everyone.some((e) => e.id === a);
    const leaderID = known(cur.data.leaderID) ? cur.data.leaderID : MAIN_AGENT_ID;
    return { name: cur.name, how: cur.data.instructions ?? "", seats: { leaderID, memberIDs: cur.data.memberIDs.filter((m) => m !== leaderID && known(m)) }, fresh: {} };
  };
  const [start] = useState(read);
  const [draft, setDraft] = useState(start);
  const clash = useClash();
  const { name, how, seats, fresh } = draft;
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState<{ at: "name" | "agent" | "form"; text: string }>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const count = useRef(0);
  const change = (patch: Partial<SquadDraft>) => { setDraft((d) => ({ ...d, ...patch })); setError(undefined); };

  const person = (pid: string): Person => {
    const f = fresh[pid];
    if (f) return { id: pid, name: f.name, role: f.role, isNew: true };
    const a = everyone.find((e) => e.id === pid);
    return { id: pid, name: a?.name ?? "Removed agent", role: a?.detail ?? "", isNew: false };
  };
  const names = [seats.leaderID, ...seats.memberIDs].map((p) => person(p).name);
  const suggested = useMemo(() => suggestAgents(snap, name + " " + how, names), [snap, name, how, names.join("\n")]);
  const fits = suggested.filter((s) => !seated(seats, s.id ?? s.key));
  const others = everyone.filter((a) => !seated(seats, a.id) && !fits.some((s) => s.id === a.id));

  const move = (pid: string, to: SeatTarget) => {
    const s = suggested.find((x) => x.key === pid && !x.id);
    setDraft((d) => {
      const next = moveSeat(d.seats, pid, to, !cur);
      if (next === d.seats) return d;
      return { ...d, seats: next, fresh: s && !d.fresh[pid] ? { ...d.fresh, [pid]: s.draft } : d.fresh };
    });
    if (to.at === "out" && editing === pid) setEditing(undefined);
    setError(undefined);
  };
  const drag = useSeatDrag((pid, _from, drop) => move(pid, drop.to), busy);
  const addNew = () => {
    const key = "new:" + ++count.current;
    change({ fresh: { ...fresh, [key]: { name: "", role: "", instructions: "" } }, seats: moveSeat(seats, key, { at: "member" }) });
    setEditing(key);
  };
  const edited = editing && seated(seats, editing) ? fresh[editing] : undefined;
  const patchAgent = (patch: Partial<Blueprint>) => change({ fresh: { ...fresh, [editing!]: { ...fresh[editing!]!, ...patch } } });

  const save = () => {
    if (busy || ai.busy) return;
    if (!name.trim()) return setError({ at: "name", text: "Give the squad a name." });
    const nameless = [seats.leaderID, ...seats.memberIDs].find((p) => fresh[p] && !fresh[p].name.trim());
    if (nameless) { setEditing(nameless); return setError({ at: "agent", text: "Give the agent a name." }); }
    // Nur was hier geändert wurde: Was inzwischen woanders gespeichert ist, bleibt (Astra Runde 2, E5-010).
    const edit = cur ? compareEdit(squadParts(start), squadParts(draft), squadParts(read())) : undefined;
    const stop = edit && clash(edit.clashes, squadParts(read()));
    if (stop) return setError({ at: "form", text: stop });
    if (edit && !edit.changed.length) return onClose();
    setBusy(true);
    runUndoableResult<TeamResult | undefined>(client, { op: "agents", q: { op: "saveTeam", input: teamInput(draft, id, edit?.changed) } }, () => (id ? `Saved ${name.trim()}` : `Created ${name.trim()}`)).then(({ value }) => {
      if (!value) throw new Error("An older Based window is managing this workspace. Close the other Based windows and reload.");
      onClose();
      if (!id) onCreated(value.squadIDs[0]!);
    }).catch((e: unknown) => { setBusy(false); setError({ at: "form", text: message(e) }); });
  };

  const ai = useSquadDraft(client, snap, draft, names, (s, before) => {
    const after = mergeSuggestion(before, s, everyone.map((a) => a.name));
    setDraft(after);
    setError(undefined);
    return after;
  });
  const full = isFull(seats);
  const menu = (pid: string) => seatMenu(seats, pid, (to) => move(pid, to), fresh[pid] ? () => setEditing(pid) : undefined);

  return (
    <>
      <BasedInlineForm onClose={onClose} title={id ? "Edit squad" : "New squad"} busy={busy || ai.busy} onSubmit={save} testID="team-squad-editor"
        actions={<>
          {id ? <BasedButton label="Remove squad" variant="danger" onClick={() => setRemoving(true)} disabled={busy} /> : null}
          <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
          <BasedButton label={id ? "Save" : "Create squad"} variant="primary" onClick={save} busy={busy} disabled={ai.busy} keys="Mod+Enter" />
        </>}>
        <BasedField label="Name" value={name} onChange={(v) => change({ name: v })} placeholder="Launch" autoFocus required {...(error?.at === "name" ? { error: error.text } : {})} onEnter={save} />
        <BasedTextArea label="How this squad works" value={how} onChange={(v) => change({ how: v })} rows={2} placeholder="What it takes care of, and what it should ask you first" />
        <section className="form-wide squad-builder" aria-label="Agents in this squad">
          <header className="squad-builder-head">
            <h3 className="t-section">Agents</h3>
            {ai.busy ? <><span role="status" className="t-desc">Drafting with {ai.model}…</span><BasedButton label="Stop" onClick={ai.stop} /></>
              : <>
                {ai.previous ? <BasedButton label="Undo draft" variant="ghost" onClick={() => { const { before, after } = ai.previous!; setDraft((d) => undoSuggestion(d, before, after)); ai.forget(); }} /> : null}
                {ai.model ? <BasedButton label="Draft with AI" disabled={!name.trim() && !how.trim()} onClick={ai.start} /> : null}
                <BasedButton label="New agent" disabled={full} onClick={addNew} />
              </>}
          </header>
          {ai.note ? <p role="status" className="t-desc">{ai.note}</p> : null}
          <div className="seat-board" data-seat-squad={HERE} data-testid="squad-seats">
            <div className="seat-lead" data-seat-drop="lead"><Seat p={person(seats.leaderID)} lead drag={drag} mark={drag.mark(HERE, "lead")} menu={menu(seats.leaderID)} /></div>
            <div className="seat-row" data-seat-drop="member" data-empty={seats.memberIDs.length ? undefined : ""} data-drop={drag.mark(HERE, "member", undefined, seats.memberIDs.length)}>
              {seats.memberIDs.map((m, i) => <Seat key={m} p={person(m)} index={i} drag={drag} mark={drag.mark(HERE, "member", i, seats.memberIDs.length)} menu={menu(m)} />)}
              {seats.memberIDs.length ? null : <p className="t-desc">Drag an agent here</p>}
            </div>
          </div>
          {full ? <p className="t-desc">A squad has up to {SQUAD_MEMBERS_MAX} members.</p> : null}
        </section>
        {edited ? <>
          <BasedField key={editing + "name"} label="Agent" value={edited.name} onChange={(v) => patchAgent({ name: v })} autoFocus required {...(error?.at === "agent" ? { error: error.text } : {})} />
          <BasedField label="Role" value={edited.role} onChange={(v) => patchAgent({ role: v })} placeholder="Finds and checks sources" />
          <BasedTextArea label="Instructions" value={edited.instructions} onChange={(v) => patchAgent({ instructions: v })} rows={4} />
          <div className="agent-designer-actions"><BasedButton label="Done" onClick={() => setEditing(undefined)} /></div>
        </> : null}
        <section className="form-wide squad-builder" data-seat-drop="out" data-drop={drag.held?.from ? drag.mark(undefined, "out") : undefined} aria-label="Agents to add">
          {fits.length ? <><h3 className="t-meta">Suggested for this squad</h3>
            <ul className="seat-picks" data-testid="squad-suggestions">{fits.map((s) => <Pick key={s.key} id={s.id ?? s.key} name={s.draft.name} role={s.draft.role} drag={drag} disabled={full || busy} onAdd={() => move(s.id ?? s.key, { at: "member" })} />)}</ul></> : null}
          {others.length ? <><h3 className="t-meta">Your agents</h3>
            <ul className="seat-picks" data-testid="squad-agents">{others.map((a) => <Pick key={a.id} id={a.id} name={a.name} role={a.detail} drag={drag} disabled={full || busy} onAdd={() => move(a.id, { at: "member" })} />)}</ul></> : null}
          {[seats.leaderID, ...seats.memberIDs].some((p) => fresh[p]) ? <p className="t-desc">New agents use your default model and the connections you share with agents.</p> : null}
          {ai.model ? <p className="t-desc">Draft with AI sends the name and text above, your agents’ names and roles and a project you mention to {ai.model}.</p> : null}
        </section>
        {error?.at === "form" ? <p role="alert" className="routine-error">{error.text}</p> : null}
      </BasedInlineForm>
      {drag.ghost}
      <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${cur?.name ?? "squad"}?`}
        description="The agents stay, and so do the squad's finished tasks." actionLabel="Remove squad"
        onConfirm={async () => { await runUndoable(client, { op: "agents", q: { op: "deleteSquad", id: id! } }, `Removed ${cur?.name ?? "squad"}`); onClose(); }} />
    </>
  );
}

/** „Draft with AI“: ein Aufruf des gewählten Modells ohne Werkzeuge; das Ergebnis landet nur im Entwurf. */
function useSquadDraft(client: StoreClient, snap: AgentSnapshot, draft: SquadDraft, current: readonly string[], apply: (s: SquadSuggestion, before: SquadDraft) => SquadDraft) {
  const config = aiConfig();
  useSyncExternalStore(config.subscribe, config.getState);
  const active = config.activeModel();
  const choice = active?.usable ? active : config.models().find((m) => m.usable);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [previous, setPrevious] = useState<{ before: SquadDraft; after: SquadDraft }>();
  // Der Stand, wenn die Antwort kommt: Während das Modell schreibt, kann man weiterarbeiten.
  const latest = useRef(draft);
  latest.current = draft;
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  const start = async () => {
    if (!choice || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setNote("");
    const timeout = setTimeout(() => controller.abort(), 90_000);
    try {
      const data = squadPrompt({ snap, name: draft.name, how: draft.how, current });
      const answer = await draftText({ client, config, choice, data, system: SQUAD_SYSTEM, signal: controller.signal, maxTokens: 4000 });
      const s = parseSquad(answer, snap);
      const before = latest.current;
      setPrevious({ before, after: apply(s, before) });
    } catch (e) {
      setNote(controller.signal.aborted ? "Draft canceled." : message(e));
    } finally {
      clearTimeout(timeout);
      request.current = undefined;
      setBusy(false);
    }
  };
  return { busy, note, previous, model: choice?.ref, start: () => void start(), stop: () => request.current?.abort(), forget: () => setPrevious(undefined) };
}
