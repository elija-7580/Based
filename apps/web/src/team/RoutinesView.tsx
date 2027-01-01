// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ → Reiter „Routines“ (Elija 11.12.2026): die Routinen mit dem, was sie startet (Uhr oder Ereignis),
// wer sie ausführt und wie der letzte Lauf ausging; je Zeile „Run now“, Pause/Resume und Edit. Darunter die Vorlagen.
// Das Formular liegt in ./RoutineEditor.tsx, gerechnet wird in ./routines.ts.
import { RoutineWorkflow } from "./ProjectWorkflows.js";
import { triggerOf, type AgentSnapshot, type RoutineTrigger } from "@based/brain";
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { calendarStore } from "../calendar/store.js";
import { useNow } from "../home/hooks.js";
import { Icon, type IconName } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { listRoutineDatabases, loadRoutineProperties } from "./databases.js";
import { openPresets, routineRows, type RoutinePreset, type RoutineProperty, type StartKind } from "./routines.js";

const ICON: Record<StartKind, IconName> = { schedule: "history", "page.created": "page", "row.created": "database", "row.changed": "database", "calendar.event": "calendar", "call.transcribed": "history", "mail.received": "mail", other: "history" };
const presetIcon = (p: RoutinePreset): IconName => ICON[(p.trigger?.event as StartKind | undefined) ?? "schedule"] ?? "history";
const RETRY_MS = 5000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Namen der Datenbanken und Properties, auf die die Auslöser zeigen (für den Satz in der Zeile). */
function useTriggerNames(client: StoreClient, snap: AgentSnapshot | undefined) {
  const wanted = useMemo(() => {
    const dbs = new Set<string>(), withProps = new Set<string>();
    for (const s of snap?.schedules ?? []) {
      const t = triggerOf(s.data);
      if (!t?.databaseID) continue;
      dbs.add(t.databaseID);
      if (t.propertyID) withProps.add(t.databaseID);
    }
    return { key: [...dbs].sort().join(",") + "|" + [...withProps].sort().join(","), dbs: dbs.size > 0, withProps: [...withProps] };
  }, [snap]);
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>();
  const [props, setProps] = useState<ReadonlyMap<string, readonly RoutineProperty[]>>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!wanted.dbs) return;
    let live = true, again: ReturnType<typeof setTimeout> | undefined;
    // Nicht geladen heißt nicht gelöscht: Es bleibt beim „…“, und ein neuer Versuch folgt (Astra Runde 2, E5-023).
    const failed = () => { if (live) again ??= setTimeout(() => setAttempt((n) => n + 1), RETRY_MS); };
    void listRoutineDatabases(client).then((list) => { if (live) setTitles(new Map(list.map((d) => [d.id, d.title]))); }, failed);
    void Promise.all(wanted.withProps.map(async (id) => [id, (await loadRoutineProperties(client, id)) ?? []] as const))
      .then((list) => { if (live) setProps(new Map(list)); }, failed);
    return () => { live = false; clearTimeout(again); };
    // nur neu holen, wenn andere Datenbanken gemeint sind – nicht bei jeder Änderung der Gliederung
  }, [wanted.key, client, attempt]);
  // solange noch geladen wird, steht „…“ statt „a removed database“
  return useMemo(() => (t: RoutineTrigger) => ({
    database: t.databaseID ? (titles ? titles.get(t.databaseID) : "…") : undefined,
    property: t.propertyID && t.databaseID ? (props?.has(t.databaseID) ? props.get(t.databaseID)!.find((p) => p.id === t.propertyID)?.name : "…") : undefined,
  }), [titles, props]);
}

export interface RoutinesViewProps {
  client: StoreClient;
  snap: AgentSnapshot | undefined;
  /** Dialog öffnen: bestehende Routine oder Vorlage. */
  onEdit: (target: { id?: string; preset?: RoutinePreset }) => void;
  /** Routine aus einem Link (#team-routines/<id>): Zeile markiert und mit Fokus. */
  target?: string | undefined;
  readOnly: boolean;
}

export function RoutinesView({ client, snap, onEdit, target, readOnly }: RoutinesViewProps) {
  const now = useNow(60_000);
  const names = useTriggerNames(client, snap);
  const cal = calendarStore();
  const calendars = useSyncExternalStore(cal.subscribe, cal.getState);
  const hasCalendarRoutine = useMemo(() => (snap?.schedules ?? []).some((s) => triggerOf(s.data)?.event === "calendar.event"), [snap]);
  useEffect(() => {
    if (hasCalendarRoutine) void cal.load();
  }, [hasCalendarRoutine, cal]);
  const routines = useMemo(() => (snap ? routineRows(snap, now, { names, ...(calendars.loaded ? { calendar: calendars.calendars.length + calendars.writable.length > 0 } : {}) }) : []), [snap, now, names, calendars]);
  const presets = useMemo(() => (snap ? openPresets(snap) : []), [snap]);
  // Je Routine: Während A startet, geht B (Astra Runde 2, E5-017).
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const started = useRef(new Set<string>());
  const [error, setError] = useState<string>();

  // Der wartende Lauf startet von selbst (tasks/runtime.ts); solange die Anfrage läuft, nimmt der Knopf keinen zweiten Klick.
  const runNow = (id: string) => {
    if (readOnly || started.current.has(id)) return;
    const mark = (on: boolean) => { if (on) started.current.add(id); else started.current.delete(id); setStarting(new Set(started.current)); };
    mark(true);
    setError(undefined);
    client.agents({ op: "runSchedule", id }).catch((e: unknown) => setError(message(e))).finally(() => mark(false));
  };
  const toggle = (id: string, enabled: boolean) => {
    if (readOnly) return;
    setError(undefined);
    client.agents({ op: "updateSchedule", id, patch: { enabled } }).catch((e: unknown) => setError(message(e)));
  };

  return (
    <section className="team-routines" aria-label="Routines" data-testid="team-routines">
      <p className="t-desc">Routines run on a schedule, or when something happens. Keep Based open or connect a server with a model.</p>
      {error ? <p className="t-desc routine-error" role="alert" data-testid="routine-error">{error}</p> : null}
      {routines.length ? (
        <ul className="group lines" aria-label="Your routines">
          {routines.map((r) => (
            <li key={r.id} className="row" aria-label={r.name} data-off={r.enabled ? undefined : ""} data-item={r.id} data-object={`routine:${r.id}`} data-target={target === r.id ? "" : undefined} tabIndex={target === r.id ? -1 : undefined}>
              <span className="routine-icon" aria-hidden="true"><Icon name={ICON[r.start]} size={16} /></span>
              <span className="grow team-text">
                <strong title={r.name}>{r.name}</strong>
                <span className="t-desc" title={r.detail}>{r.detail}</span>
                {r.last ? <span className="t-desc routine-last" data-status={r.last.status}>{r.last.text}</span> : null}
              </span>
              {snap && <RoutineWorkflow client={client} snap={snap} id={r.id} readOnly={readOnly} />}
              {readOnly ? null : <><BasedButton label="Run now" ariaLabel={`Run ${r.name} now`} onClick={() => runNow(r.id)} busy={starting.has(r.id)} />
              <BasedButton label={r.enabled ? "Pause" : "Resume"} ariaLabel={`${r.enabled ? "Pause" : "Resume"} ${r.name}`} variant="ghost" onClick={() => toggle(r.id, !r.enabled)} />
              <BasedButton label="Edit" variant="ghost" ariaLabel={`Edit ${r.name}`} onClick={() => onEdit({ id: r.id })} /></>}
            </li>
          ))}
        </ul>
      ) : null}
      {presets.length && !readOnly ? (
        <>
          <h2 className="t-section">Start from a template</h2>
          <ul className="group lines" aria-label="Templates" data-testid="team-routine-presets">
            {presets.map((p) => (
              <li key={p.id} className="row" aria-label={p.name}>
                <span className="routine-icon" aria-hidden="true"><Icon name={presetIcon(p)} size={16} /></span>
                <span className="grow team-text">
                  <strong>{p.name}</strong>
                  <span className="t-desc" title={p.description}>{p.description}</span>
                </span>
                <BasedButton variant="ghost" label="Add" ariaLabel={`Add ${p.name}`} onClick={() => onEdit({ preset: p })} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
