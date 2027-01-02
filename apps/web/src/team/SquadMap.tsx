// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Squad als Bild (Elija 11.12.2026: „Orchestration von den Agents mit der Visualisierung, mit diesen Squads“): die
// Leitung oben, die Mitglieder darunter, dazwischen die Übergaben der letzten sieben Tage. Jede Kachel zeigt, was der
// Agent gerade tut (Präsenzpunkt, Titel, Laufzeit); eine laufende Übergabe ist als Marker-Linie hervorgehoben. Ein
// Klick auf „Open“ in einer Kachel öffnet den Lauf, an dem der Agent sitzt (oder seine letzte Übergabe). Zeigt Agenten, nicht
// Läufe: der Graph aus Läufen und Abhängigkeiten gehört zur Projekt-Ebene. Verhalten nach Vorbild Multica, ohne Code.
import { circleOf, StatusCircle } from "@based/ui";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { ChangePreview } from "../components/ChangePreview.js";
import { guarded } from "../shell/ViewBoundary.js";
import { pendingReviews } from "../inbox/approval.js";
import type { StoreClient } from "../worker/client.js";
import { useMemo, useState } from "react";
import type { AgentSnapshot } from "@based/brain";
import { approvalText, memoryFacts } from "@based/brain/home";
import { BasedButton, BasedMenu, useChecked, type BasedMenuItem } from "@based/ui/astryx";
import type { SeatDrag } from "./seatDrag.js";
import "./squadEditor.css";
import { ApprovalDetails, askedPage } from "../home/ApprovalDetails.js";
import { MAIL_UNCHECKED, useMailEnvelope } from "../home/useMailEnvelope.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { objectAttr } from "../shell/objects.js";
import type { TasksUiState } from "../tasks/runtime.js";
import { elapsed, squadMap, type SquadNode } from "./model.js";


/** Bearbeiten im Bild (SquadsBoard): Karten ziehen, ihr Menü, „Add agent“. Fehlt bei nur lesen. */
export interface SquadEdit { drag: SeatDrag; menu: (agentID: string) => BasedMenuItem[]; add: BasedMenuItem[] | undefined; onAssign: () => void; onEdit: () => void }

interface Actions {
  client: StoreClient;
  onNavigate: (r: Route) => void;
  approvals: TasksUiState["approvals"];
  /** Nur lesen: Anfragen stehen da, entscheiden kann man sie hier nicht. */
  readOnly?: boolean | undefined;
  decide: (approval: TasksUiState["approvals"][number], ok: boolean) => Promise<unknown>;
}

function Decision({ readOnly, id, title, tool, args, input, preview, answer }: {
  readOnly: boolean; id: string; title: string; tool: string; args: unknown; input: string; preview?: string | undefined; answer(ok: boolean): Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const mail = useMailEnvelope(tool, args), free = useChecked(!mail.needed || !!mail.envelope);
  const submit = (allow: boolean) => {
    if (readOnly || busy || (allow && !free)) return;
    setBusy(true);
    void answer(allow).catch(() => { setError(true); setBusy(false); });
  };
  return <section data-squad-approval="" aria-label="Approval needed" data-object={objectAttr("run", id)}
    onKeyDown={e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.nativeEvent.isComposing || ![ACTION_KEYS.allow, ACTION_KEYS.deny].some((k) => k.toLowerCase() === e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      submit(e.key === ACTION_KEYS.allow.toLowerCase());
    }}>
    <strong>{title}</strong>
    {mail.needed ? <ApprovalDetails input={args} envelope={mail.envelope} mail /> : <pre tabIndex={0} aria-label="Request details">{input}</pre>}
    {mail.failed ? <p role="alert">{MAIL_UNCHECKED}</p> : null}
    {mail.needed ? null : <ChangePreview text={preview} />}
    {readOnly ? <p className="t-desc">Read-only workspace</p> : <><BasedButton label="Allow" keys={ACTION_KEYS.allow} disabled={busy || !free} onClick={() => submit(true)} />
    <BasedButton label="Deny" keys={ACTION_KEYS.deny} variant="ghost" disabled={busy} onClick={() => submit(false)} /></>}
    {error && <p role="alert">Could not confirm. Check the latest request in Inbox.</p>}
  </section>;
}

function Node({ n, lead, now, onNavigate, approvals, decide, runs, client, readOnly = false, edit, squadID }: Actions & {
  n: SquadNode; lead?: boolean; edit: SquadEdit | undefined; squadID: string; now: number; runs: AgentSnapshot["runs"];
}) {
  const run = n.current;
  const time = n.now && n.presence === "working" && n.now.runID === run?.id ? elapsed(now - n.now.startedAt) : "";
  const task = run?.data.title || n.role;
  const state = run ? n.state : "";
  const line = [state, run?.data.title || n.role, time].filter(Boolean).join(" · ");
  const open = () => onNavigate(run ? { name: "agent", id: run.id } : { name: "team", tab: "agents", item: n.id });
  return (
    <section className="squad-unit" aria-label={n.name}>
      <section className="squad-node" data-object={objectAttr("agent", n.id)} data-presence={n.presence} data-lead={lead ? "" : undefined}
        {...edit?.drag.grab(n.id, n.name, squadID)} data-drop={lead ? edit?.drag.mark(squadID, "lead") : undefined}
        onClick={e => { if (!(e.target as Element).closest("button")) open(); }}>
        <span className="tile team-avatar"><Icon name="agent" /><StatusCircle state={circleOf(n.presence)} size={14} /></span>
        <span className="team-text">
          <strong title={n.name}>{n.name}</strong>
          <span className="t-meta squad-state" data-presence={n.presence}>{[lead ? "Lead" : "", state, time].filter(Boolean).join(" · ")}</span>
        </span>
        <BasedButton label="Open" variant="ghost" ariaLabel={n.name + ": " + line + (run ? ". Open run" : ". Open agent")} onClick={open} />
        {edit ? <BasedMenu label={`More for ${n.name}`} icon={<Icon name="more" />} variant="ghost" align="end" items={edit.menu(n.id)} /> : null}
        {task ? <span className="t-desc squad-task" title={task}>{task}</span> : null}
      </section>
      {run?.data.taskRowID ? <BasedButton variant="ghost" label="Open task" onClick={() => onNavigate({ name: "page", id: run.data.taskRowID! })} /> : null}
      {n.transfers.map(edge => <section key={edge.id} data-object={objectAttr("run", edge.id)}>
        <BasedButton variant="ghost" label={edge.from + " → " + n.name} ariaLabel={"Open handoff: " + edge.title} onClick={() => onNavigate({ name: "agent", id: edge.id })} />
        {/* Dieselbe Aufgabe steht schon auf der Karte darüber. */}
        {edge.id === run?.id ? null : <p className="t-desc">{edge.title}</p>}
      </section>)}
      {approvals.map(a => {
        const owner = runs.find(r => r.id === a.runID && r.data.agentID === n.id && r.data.kind !== "request");
        return owner && <Decision readOnly={readOnly} key={JSON.stringify(a)} id={owner.id}
          title={owner.data.title + " · " + approvalText(a.name, a.input, askedPage(a.input))} tool={a.name} args={a.input}
          input={a.name === "remember" && memoryFacts(a.input).length ? memoryFacts(a.input).join("\n") : JSON.stringify(a.input, null, 2)}
          answer={ok => decide(a, ok)} />;
      })}
      {pendingReviews(runs.filter(r => r.data.agentID === n.id)).map(r =>
        <Decision readOnly={readOnly} key={r.revision + r.id} id={r.id} title={r.app + " · " + r.question} tool={r.tool} args={r.input}
          preview={r.preview} input={[r.tool, r.effect, r.details].filter(Boolean).join("\n")}
          answer={ok => client.agents({ op: "reviewRequest", id: r.id, revision: r.revision, ok })} />)}
    </section>
  );
}

export const SquadMap = guarded("SquadMap", SquadMapContent);
function SquadMapContent({ snap, squadID, now, edit, target = false, ...actions }: Actions & { snap: AgentSnapshot; squadID: string; now: number; target?: boolean; edit?: SquadEdit | undefined }) {
  const runs = snap.runs.filter(r => r.data.squadID === squadID);
  const m = useMemo(() => squadMap(snap, squadID, now), [snap, squadID, now]);
  if (!m) return null;
  return (
    <section className="squad-map" data-item={squadID} data-target={target ? "" : undefined} tabIndex={target ? -1 : undefined} data-object={objectAttr("squad", squadID)} aria-label={`${m.name} at work`} data-testid="squad-map">
      <header className="squad-map-head">
        <h2 className="t-section">{m.name}</h2>
        {edit ? <span className="squad-map-actions">
          <BasedButton label="Assign task" variant="ghost" ariaLabel={`Assign a task to ${m.name}`} onClick={edit.onAssign} />
          <BasedButton label="Edit" variant="ghost" ariaLabel={`Edit ${m.name}`} onClick={edit.onEdit} />
          {edit.add ? <BasedMenu label="Add agent" align="end" items={edit.add} /> : null}
        </span> : null}
      </header>
      <div className="squad-canvas" role="group" data-seat-squad={squadID} data-seat-drop="member" aria-description={m.label}>
        <span className="squad-top" data-seat-drop="lead"><Node n={m.lead} lead now={now} {...actions} runs={runs} edit={edit} squadID={squadID} /></span>
        {m.members.length ? (
          <ul className="squad-members" style={{ ["--squad-cols" as string]: m.members.length }}>
            {m.members.map((n, i) => (
              <li key={n.id} className="squad-branch" data-seat={i} data-drop={edit?.drag.mark(squadID, "member", i, m.members.length)} data-live={n.live ? "" : undefined} data-testid="squad-member">
                <span className="squad-edge" aria-hidden="true" />
                {n.handoffs || n.live ? <span className="t-meta squad-handoffs" data-testid="squad-handoffs">{[n.handoffs ? `${n.handoffs} ${n.handoffs === 1 ? "handoff" : "handoffs"}` : "", n.live ? "now" : ""].filter(Boolean).join(" · ")}</span> : null}
                <Node n={n} now={now} {...actions} runs={runs} edit={edit} squadID={squadID} />
              </li>
            ))}
          </ul>
        ) : <p className="t-desc squad-none" data-drop={edit?.drag.mark(squadID, "member", undefined, 0)}>No members yet.</p>}
      </div>
    </section>
  );
}
