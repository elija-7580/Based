// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Roadmap auf der Projektseite (Abnahme 22.12.2026, C5): die Meilensteine des Projekts in der Reihenfolge ihrer Tage,
// je mit Fortschritt und Stand, aufklappbar zu den Aufgaben, die bis dahin fällig sind. Gelesen über
// `domain.projectRoadmap`; geändert wird nur das Feld `milestones` am Projekt (docs/data-format.md). Aufbau nur aus
// Elementen des Systems: Objektzeile (aufklappbar), Menü, Felder an der Stelle (BasedInlineForm), „Show more“.
import { confirmLeave } from "../shell/draftGuard.js";
import { LoadFailure } from "../shell/useSnapshot.js";
import { runUndoable } from "../shell/pageUndo.js";
import type { domain } from "@based/brain";
import { BasedButton, BasedConfirm, BasedField, BasedInlineForm, BasedLinkRow, BasedMenu, BasedShowMore } from "@based/ui/astryx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { formatDay, parseDay } from "./milestoneDay.js";

const STATE: Record<domain.MilestoneState, string> = { done: "Done", onTrack: "On track", late: "Late" };
const row = { display: "flex", alignItems: "center", gap: "var(--space-2)", minWidth: 0 } as const;
const grow = { flex: 1, minWidth: 0 } as const;

type Editing = { mode: "add" } | { mode: "rename" | "date"; milestone: domain.RoadmapMilestone } | { mode: "remove"; milestone: domain.RoadmapMilestone };

export function ProjectRoadmap({ client, projectID, projectName, writable, refresh, hasTasks, onOpenTask, onOpenTimeline, onRoad }: {
  client: StoreClient; projectID: string; projectName: string; writable: boolean;
  /** Ändert sich, wenn Aufgaben oder das Projekt sich geändert haben: dann neu lesen. */
  refresh: unknown;
  hasTasks: boolean;
  onOpenTask: (id: string) => void;
  /** Zum Gantt mit Abhängigkeiten im Bereich Tasks; fehlt, solange das Projekt dort keine Aufgaben hat. */
  onOpenTimeline?: (() => void) | undefined;
  /** Die gelesene Roadmap für den Kopf der Projektseite (nächster Meilenstein in „Progress“). */
  onRoad?: ((road: domain.ProjectRoadmap | undefined) => void) | undefined;
}) {
  const [road, setRoad] = useState<domain.ProjectRoadmap>();
  const [rev, setRev] = useState(0);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<Editing>();
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string>();
  /** Läuft das Speichern des offenen Formulars noch? `true` am Ende, wenn es geklappt hat. */
  const saving = useRef<Promise<boolean>>(undefined);
  /** Ein anderes Formular öffnen: erst das laufende Speichern abwarten, dann nach Getipptem fragen (Astra, E1-002). */
  const start = async (next: Editing) => { if ((!saving.current || await saving.current) && await confirmLeave()) setEditing(next); };
  // „Heute“ gehört zum Stand (Late): mit dem neuen Tag neu lesen
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    const t = setInterval(() => setDay(new Date().toDateString()), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    let live = true;
    client.agents<domain.ProjectRoadmap | undefined>({ op: "projectRoadmap", id: projectID, nowMs: Date.now() }).then((r) => { if (live) { setRoad(r); setFailed(false); onRoad?.(r); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, projectID, refresh, rev, day]);

  const failure = failed ? <LoadFailure label="the milestones" retry={() => setRev((n) => n + 1)} /> : null;
  if (!road) return failure;
  const act = (action: Parameters<StoreClient["agents"]>[0]) => {
    setError(undefined);
    return client.agents(action).then(() => setRev((n) => n + 1), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(id)) n.add(id); return n; });
  const chevron = (isOpen: boolean) => <span style={{ display: "inline-flex", transform: isOpen ? undefined : "rotate(-90deg)" }}><Icon name="chevron" size={16} /></span>;
  const taskMeta = (t: domain.ProjectTaskRow) => [t.status, t.dueDay ? `due ${formatDay(t.dueDay)}` : undefined, t.assignees.join(", ") || undefined].filter(Boolean).join(" · ");
  const tasks = (g: domain.RoadmapGroup, empty: string, label: string) => (
    <div role="group" aria-label={label} style={{ display: "flex", flexDirection: "column", paddingInlineStart: "var(--space-6)", minWidth: 0 }}>
      {g.tasks.length === 0 ? <p className="t-desc" style={{ margin: 0, paddingBlock: "var(--space-1)" }}>{empty}</p> : null}
      <BasedShowMore items={g.tasks} limit={8} noun="tasks">{(shown) => shown.map((t) => (
        <BasedLinkRow key={t.id} label={t.title} meta={taskMeta(t)} onClick={() => onOpenTask(t.id)} testID="roadmap-task"
          icon={<Icon name={t.phase === "done" ? "check" : "tasks"} size={14} />} />
      ))}</BasedShowMore>
    </div>
  );
  const extra = (id: string, label: string, g: domain.RoadmapGroup): ReactNode => g.total === 0 ? null : (
    <li key={id} data-testid="roadmap-group" style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
      <BasedLinkRow label={label} meta={`${g.done}/${g.total}`} icon={chevron(open.has(id))} expanded={open.has(id)} onClick={() => toggle(id)} />
      {open.has(id) ? tasks(g, "", `Tasks: ${label}`) : null}
    </li>
  );

  const form = (e: Exclude<Editing, { mode: "remove" }>) => (
    <MilestoneForm key={e.mode + (e.mode === "add" ? "" : e.milestone.id)} editing={e} onClose={() => setEditing((now) => (now === e ? undefined : now))}
      onSave={(name, d) => {
        const job = client.agents(e.mode === "add"
        ? { op: "addMilestone", id: projectID, name, day: d }
        : { op: "updateMilestone", id: projectID, milestoneID: e.milestone.id,
          // Nur, was hier geändert wurde: das andere kann inzwischen jemand anders verschoben haben (Astra, E1-010).
          patch: { ...(name !== e.milestone.name ? { name } : {}), ...(d !== e.milestone.day ? { day: d } : {}) }, nowMs: Date.now() }).then(() => setRev((n) => n + 1));
        saving.current = job.then(() => true, () => false).finally(() => { saving.current = undefined; });
        return job;
      }} />
  );

  // Ohne Meilenstein und ohne Schreibrecht gibt es nichts zu zeigen
  if (road.milestones.length === 0 && !writable && !editing) return failure;
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }} aria-label="Roadmap" data-testid="project-roadmap">
      <span style={{ ...row, flexWrap: "wrap" }}>
        <h2 className="t-section" style={grow}>Milestones</h2>
        {onOpenTimeline ? <BasedButton variant="ghost" label="Open timeline" onClick={onOpenTimeline} /> : null}
        {writable && editing?.mode !== "add" ? <BasedButton variant="ghost" label="Add milestone" onClick={() => void start({ mode: "add" })} /> : null}
      </span>
      {editing?.mode === "add" ? form(editing) : null}
      {road.milestones.length === 0 ? null : (
        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", minWidth: 0 }} aria-label="Milestones">
          {road.milestones.map((m) => {
            const isOpen = open.has(m.id);
            // Name und Datum ändert man dort, wo der Meilenstein steht
            if (editing && (editing.mode === "rename" || editing.mode === "date") && editing.milestone.id === m.id) return <li key={m.id} style={{ paddingBlock: "var(--space-2)" }}>{form(editing)}</li>;
            return (
              <li key={m.id} data-testid="roadmap-milestone" data-state={m.state} style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <span style={row}>
                  <span style={grow}>
                    <BasedLinkRow label={m.name} icon={chevron(isOpen)} expanded={isOpen} onClick={() => toggle(m.id)}
                      meta={[formatDay(m.day), m.total ? `${m.done}/${m.total}` : undefined, STATE[m.state]].filter(Boolean).join(" · ")} />
                  </span>
                  {writable ? <BasedMenu label={`More for ${m.name}`} icon={<Icon name="more" size={18} />} variant="ghost" align="end" items={[
                    { label: "Rename…", onSelect: () => void start({ mode: "rename", milestone: m }) },
                    { label: "Change date…", onSelect: () => void start({ mode: "date", milestone: m }) },
                    m.state === "done"
                      ? { label: "Reopen", onSelect: () => void act({ op: "updateMilestone", id: projectID, milestoneID: m.id, patch: { done: false }, nowMs: Date.now() }) }
                      : { label: "Mark done", onSelect: () => void act({ op: "updateMilestone", id: projectID, milestoneID: m.id, patch: { done: true }, nowMs: Date.now() }) },
                    {},
                    { label: "Remove…", danger: true, onSelect: () => void start({ mode: "remove", milestone: m }) },
                  ]} /> : null}
                </span>
                {isOpen ? tasks(m, hasTasks ? `No tasks are due by ${formatDay(m.day)}.` : `Tasks of ${projectName} with a due date up to ${formatDay(m.day)} appear here.`, `Tasks for ${m.name}`) : null}
              </li>
            );
          })}
          {extra("later", "Later", road.later)}
          {extra("undated", "No date", road.undated)}
        </ol>
      )}
      {failure}
      {error ? <p className="t-desc" role="alert" style={{ margin: 0 }}>{error}</p> : null}
      {editing?.mode === "remove" ? (
        <BasedConfirm open title="Remove milestone?" actionLabel="Remove" onClose={() => setEditing(undefined)}
          description={`“${editing.milestone.name}” leaves the roadmap. Its tasks stay as they are.`}
          onConfirm={async () => { await runUndoable(client, { op: "agents", q: { op: "removeMilestone", id: projectID, milestoneID: editing.milestone.id } }, `Removed “${editing.milestone.name}”`, () => setRev((n) => n + 1)).then(() => setRev((n) => n + 1), (e: unknown) => setError(e instanceof Error ? e.message : String(e))); setEditing(undefined); }} />
      ) : null}
    </section>
  );
}

function MilestoneForm({ editing, onSave, onClose }: {
  editing: Exclude<Editing, { mode: "remove" }>; onSave: (name: string, day: string) => Promise<unknown>; onClose: () => void;
}) {
  const current = editing.mode === "add" ? undefined : editing.milestone;
  const [name, setName] = useState(current?.name ?? "");
  const [date, setDate] = useState(current?.day ?? "");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const day = parseDay(date);
  const save = () => {
    setTried(true);
    if (busy || !name.trim() || !day) return;
    setBusy(true);
    onSave(name.trim(), day).then(onClose, (e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); });
  };
  const title = editing.mode === "add" ? "Add milestone" : editing.mode === "rename" ? "Rename milestone" : "Change date";
  return (
    <BasedInlineForm onClose={onClose} title={title} {...(current ? { subtitle: current.name } : {})} busy={busy} onSubmit={save} testID="milestone-form"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} /><BasedButton label={editing.mode === "add" ? "Add milestone" : "Save"} variant="primary" keys="Mod+Enter" busy={busy} onClick={save} /></>}>
      <BasedField label="Name" value={name} onChange={setName} autoFocus={editing.mode !== "date"} required placeholder="Beta is out"
        {...(tried && !name.trim() ? { error: "Give the milestone a name." } : {})} />
      <BasedField label="Date" value={date} onChange={setDate} autoFocus={editing.mode === "date"} required placeholder="YYYY-MM-DD" onEnter={save}
        hint="Tasks due on or before this day count toward the milestone."
        {...(tried && !day ? { error: "Enter a date like 2027-01-31." } : {})} />
      {error ? <p role="alert" className="t-desc">{error}</p> : null}
    </BasedInlineForm>
  );
}
