// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Your first two days“ auf Home (Regeln und Merker in firstDays.ts, Aussehen in docs/design/elements.md „Checkliste“).
// Zeilen mit Kreis und Linie; nur ein Schritt, der jetzt geht, trägt eine Bedienung.
import { dayStart, dayText, type DueState } from "@based/brain/home";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedCheck, BasedField, BasedLinkRow, BasedPicker } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isoDay } from "../calendar/planner.js";
import { AI_OPTION } from "../shell/ai.js";
import { commandVisible, featureVisible } from "../shell/beta.js";
import { navRoute } from "../shell/sidebarNav.js";
import { isGuest } from "../shell/guest.js";
import { offerUndo, runUndoableResult } from "../shell/pageUndo.js";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { reuse } from "../worker/reuse.js";
import { firstDays, firstDaysOn, firstDaysShown, firstDaysView, type FirstDaysMark, type FirstDaysStep, type GuideStep } from "./firstDays.js";
import { useNow } from "./hooks.js";
import "./firstDays.css";

interface Props {
  client: StoreClient;
  state: ShellState;
  /** Ohne KI fehlt der Schritt „prepare“. */
  ai: boolean;
  /** Ist ein Modell eingerichtet, mit dem ein Agent arbeiten kann? */
  ready?: boolean;
  onOpenPage: (id: string) => void;
  onNavigate: (r: Route) => void;
  /** Die geplante Aufgabe hat sich geändert (neu, erledigt, wieder offen): was daneben steht, neu holen. */
  onChanged?: () => void;
  /** Auf Home geht das Abhaken denselben Weg wie dort in der Liste, samt Eingang und Undo. `undefined`: dort steht sie nicht. */
  onDone?: (rowID: string) => Promise<unknown> | undefined;
}

/** Der angefangene Text vor „Add“. Er übersteht Ausblenden und Undo, dabei verschwindet die Liste ganz. */
let draft = "";
const NOT_DONE = "Couldn’t mark the task as done. Open it and set its status.";

export function FirstDays(props: Props) {
  const mark = useSyncExternalStore(firstDays.subscribe, () => firstDays.get());
  // Beim Betreten schon fertig: die Liste hat sich verabschiedet und kommt nicht wieder.
  const [over] = useState(() => !!mark?.finishedAt);
  if (over || !firstDaysOn() || isGuest() || !props.state.ready || props.state.status.state === "readonly" || !firstDaysShown(mark, Date.now())) return null;
  return <Checklist {...props} mark={mark} />;
}

function Checklist({ client, state, ai, ready, onOpenPage, onNavigate, onChanged, onDone, mark }: Props & { mark: FirstDaysMark }) {
  const now = useNow(2000);
  const root = useRef<HTMLElement>(null);
  const [text, setText] = useState(draft);
  const write = (value: string) => { draft = value; setText(value); };
  const [error, setError] = useState<{ step: FirstDaysStep; text: string }>();
  const [busy, setBusy] = useState<FirstDaysStep>();
  const taskID = mark.task?.id;

  // Der Stand gehört zur Aufgabe, für die er gelesen wurde; nach dem Planen einer neuen gilt der alte nicht mehr.
  const [read, setRead] = useState<{ id: string; task: DueState | null }>();
  useEffect(() => {
    if (!taskID) return;
    let live = true;
    // Ein älteres Based-Fenster, das den Store führt, kennt die Frage nicht: dann bleibt die Aufgabe „geplant“.
    client.agents<DueState | null | undefined>({ op: "taskState", rowID: taskID })
      .then((task) => { if (live && task !== undefined) setRead((was) => reuse(was, { id: taskID, task })); }, () => undefined);
    return () => { live = false; };
  }, [client, taskID, now, state.titles, state.outline, state.agents]);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => { if (read) changed.current?.(); }, [read]);
  const task = read && read.id === taskID ? read.task : undefined;

  // Nur der Lauf aus „Prepare it“: Was sonst an der Aufgabe läuft oder lief, ist keine Vorbereitung.
  const run = mark.prepareRun === undefined ? undefined : state.agents?.runs.find((r) => r.id === mark.prepareRun);
  const handed = !!run && run.data.status !== "cancelled" && run.data.status !== "failed";
  const prepared = run?.data.status === "done" || !!mark.preparedAt;
  const view = firstDaysView({ mark, task, prepared, ai, now });
  const finished = view.steps.at(-1)!.done;
  useEffect(() => { if (run?.data.status === "done" && !mark.preparedAt) firstDays.update({ preparedAt: Date.now() }); }, [run?.data.status, mark.preparedAt]);
  useEffect(() => {
    if (task === undefined) return;
    const doneAt = task?.done ? mark.doneAt ?? Math.min(Date.now(), task.changedMs) : undefined;
    if (doneAt !== mark.doneAt) firstDays.update({ doneAt });
  }, [task, mark.doneAt]);
  useEffect(() => firstDays.trim(), [mark, now]);
  useEffect(() => { if (task !== undefined && finished !== !!mark.finishedAt) firstDays.update({ finishedAt: finished ? Date.now() : undefined }); }, [task, finished, mark.finishedAt]);

  // Verschwindet der Knopf, auf dem man stand, geht es am nächsten Schritt weiter statt am Anfang der Seite.
  const acted = useRef(false);
  const act = useCallback(async (step: FirstDaysStep, job: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(step);
    try {
      await job();
      acted.current = true;
    } catch (e) {
      setError({ step, text: e instanceof Error ? e.message : String(e) });
    } finally { setBusy(undefined); }
  }, []);
  useEffect(() => {
    if (!acted.current || busy) return;
    acted.current = false;
    if (document.activeElement === document.body || !document.activeElement) (root.current?.querySelector<HTMLElement>("li :is(button, input)") ?? root.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  });

  const plan = () => {
    const title = text.trim();
    if (!title || busy) return;
    void act("plan", async () => {
      const at = Date.now();
      const { value } = await runUndoableResult<string | undefined>(client, { op: "newTask", title, due: isoDay(dayStart(at, 1)) }, () => "Task added for tomorrow");
      if (!value) throw new Error("Couldn’t add the task. Close other Based windows and reload.");
      firstDays.update({ task: { id: value, at }, prepareRun: undefined, preparedAt: undefined, doneAt: undefined });
      write("");
    });
  };
  // Der eigene gescheiterte oder zurückgenommene Lauf wird wiederholt, sonst beginnt ein neuer.
  const prepare = () => act("prepare", async () => {
    if (run && !handed) return client.agents({ op: "retryRun", id: run.id, attempt: run.data.retryCount ?? 0 });
    const { prepareTask } = await import("./prepareTask.js");
    return prepareTask(client, taskID!, state.agents?.agents ?? [], (prepareRun) => {
      if (firstDays.get()?.task?.id === taskID) firstDays.update({ prepareRun });
    });
  });
  const markDone = () => act("finish", async () => {
    const settled = onDone?.(taskID!);
    if (settled) await settled;
    else await complete();
    // Home fängt einen Fehler selbst ab: Erledigt ist erst, was die Aufgabe sagt. Keine Antwort: das nächste Lesen klärt es.
    const saved = await client.agents<DueState | null | undefined>({ op: "taskState", rowID: taskID! }).catch(() => undefined);
    if (saved === undefined) return;
    setRead({ id: taskID!, task: saved });
    if (saved && !saved.done) throw new Error(NOT_DONE);
  });
  const complete = async () => {
    const { undoable } = await runUndoableResult(client, { op: "completeDue", rowID: taskID! }, () => "Task done");
    if (!undoable && !await client.completeDue(taskID!)) throw new Error(NOT_DONE);
  };
  const hide = () => {
    firstDays.update({ hidden: true });
    if (!finished) offerUndo("Checklist hidden", async () => firstDays.update({ hidden: undefined }), { redo: async () => firstDays.update({ hidden: true }) });
  };

  const planned = view.opensAt !== undefined;
  const rows: Record<FirstDaysStep, Omit<RowProps, "done" | "error">> = {
    setup: { title: "Set up Based" },
    plan: planned ? { title: "Plan one thing for tomorrow", detail: task?.title } : {
      title: "Plan one thing for tomorrow",
      detail: view.again === "early" ? "That one is done already. What comes next?" : view.again === "gone" ? "That task is gone. Plan another one." : undefined,
      children: <div className="first-days-plan">
        <BasedField label="Task for tomorrow" labelHidden value={text} placeholder="For example: write the agenda" disabled={busy === "plan"} onChange={write} onEnter={plan} />
        <BasedButton label="Add" busy={busy === "plan"} disabled={!text.trim()} onClick={plan} />
      </div>,
    },
    prepare: {
      title: "Let Based prepare it",
      skipped: finished && !prepared && !handed,
      detail: planned && prepared ? undefined : handed ? (run!.data.status === "needsYou" ? "Waiting for your answer under Needs you" : "Writing a draft into the task…")
        : run?.data.status === "failed" ? "That did not work." : "Writes a first draft into the task from what is in your workspace.",
      aside: !planned || finished ? undefined
        : run?.data.status === "needsYou" ? undefined // beantwortet wird die Frage direkt über der Liste (NeedsYouRows)
        : prepared || handed ? (view.open ? undefined : <BasedButton label="Open task" variant="ghost" onClick={() => onOpenPage(taskID!)} />)
        : run?.data.status === "failed" ? <>
          <BasedButton label="Open run" variant="ghost" onClick={() => onNavigate({ name: "agent", id: run.id })} />
          {ready ? <BasedButton label="Try again" busy={busy === "prepare"} onClick={() => void prepare()} /> : null}
        </>
        : ready ? <BasedButton label="Prepare it" busy={busy === "prepare"} onClick={() => void prepare()} />
        : <BasedButton label="Set up a model" onClick={() => onNavigate({ name: "settings", page: "agents" })} />,
    },
    finish: {
      title: view.open || finished ? "Finish it today" : "Finish it the next day",
      detail: view.open && !finished ? task?.title : undefined,
      aside: finished ? undefined : view.open ? <>
        {/* Mit Entwurf ist zuerst er dran, abgehakt wird danach. */}
        <BasedButton label="Open task" variant={ai && prepared ? "secondary" : "ghost"} onClick={() => onOpenPage(taskID!)} />
        <BasedButton label="Mark done" variant={ai && prepared ? "ghost" : "secondary"} busy={busy === "finish"} onClick={() => void markDone()} />
      </> : <span className="t-meta">{view.opensAt === undefined || view.opensAt === dayStart(now, 1) ? "Tomorrow" : dayText(view.opensAt, "weekdayDay")}</span>,
    },
  };

  // Die Grenze gilt auch, wenn das Fenster über Mitternacht offen bleibt.
  if (!firstDaysShown(mark, now)) return null;
  return <section ref={root} className="first-days" aria-labelledby="first-days-title" data-testid="first-days">
    <header className="first-days-head">
      <h2 id="first-days-title" className="t-heading">{finished ? "All done" : "Your first two days"}</h2>
      {!finished && commandVisible("customers") ? <BasedPicker label="Guide" brief options={guides} value={mark.guide ?? "personal"}
        onChange={(id) => firstDays.update({ guide: id === "freelance" || id === "team" ? id : undefined })} /> : null}
      <span className="first-days-end">
        <span className="sr-only" role="status">{finished && view.done < view.steps.length ? "All done" : `${view.done} of ${view.steps.length} done`}</span>
        <BasedButton label={finished ? "Close" : "Hide"} ariaLabel={finished ? "Close checklist" : "Hide checklist"} variant="ghost" onClick={hide} />
      </span>
    </header>
    <ol>{view.steps.map((s) => <Row key={s.id} id={s.id} done={s.done} error={!s.done && error?.step === s.id ? error.text : undefined} {...rows[s.id]} />)}</ol>
    {!finished && mark.guide && commandVisible("customers") ? <WorkGuide checked={mark.checked ?? []} guide={mark.guide} ai={ai} onNavigate={onNavigate} /> : null}
  </section>;
}

interface RowProps { title: string; detail?: string | undefined; aside?: ReactNode; children?: ReactNode; done: boolean; skipped?: boolean; error?: string | undefined }

function Row({ id, title, detail, aside, children, done, skipped, error }: RowProps & { id: FirstDaysStep }) {
  return <li data-testid="first-days-step" data-step={id} data-done={done ? "" : undefined}>
    <StatusCircle state={done ? "done" : "open"} />
    <span className="first-days-text">
      <span className="first-days-title">{title}<span className="sr-only">{done ? ", done" : skipped ? ", skipped" : ", open"}</span></span>
      {detail ? <span className="t-desc">{detail}</span> : null}
      {children}
      {error ? <span className="t-desc first-days-error" role="alert">{error}</span> : null}
    </span>
    {aside ? <span className="first-days-aside">{aside}</span> : null}
  </li>;
}

const guides = [
  { id: "personal", label: "Personal", description: "Plan a task on this device." },
  { id: "freelance", label: "Freelancer or founder", description: "Add clients, deals and projects." },
  ...(featureVisible("sharing") ? [{ id: "team", label: "Team", description: "Invite members and share work." }] : []),
];

/** Wegweiser zu vorhandenen Bereichen. Ein Besuch ist kein Nachweis für eine abgeschlossene Einrichtung. */
function WorkGuide({ guide, checked, ai, onNavigate }: Pick<Props, "ai" | "onNavigate"> & { checked: GuideStep[]; guide: NonNullable<FirstDaysMark["guide"]> }) {
  const team = guide === "team" && featureVisible("sharing");
  const link = (step: GuideStep, label: string, route: Route, meta: string) =>
    <div className="first-days-guide-step">
      <BasedCheck label={"Completed: " + label} labelHidden checked={checked.includes(step)} onChange={done => firstDays.check(step, done)} />
      <BasedLinkRow label={label} meta={meta} onClick={() => onNavigate(route)} />
    </div>;
  return <section aria-labelledby="work-guide-title">
    <h3 id="work-guide-title" className="t-heading">{team ? "Set up a shared project" : "From first client to project"}</h3>
    {team ? link("members", "Invite members and choose roles", { name: "settings", page: "sync" }, "Sync & server") : null}
    {link("contacts", "Import contacts from the More menu", { name: "customers", view: "people" }, "People")}
    {link("client", "Add a client", { name: "customers", view: "companies" }, "Companies")}
    {commandVisible("connections") ? link("connections", team ? "Connect mail and calendar and review sharing" : "Connect mail and calendar", { name: "connections" }, "Connections") : null}
    {link("deal", "Create a pipeline and add a deal", { name: "customers", view: "pipelines" }, "Pipelines")}
    {ai && commandVisible("projects") ? link("project", team ? "Create a project and assign a task" : "Create a client project", navRoute("projects"), "Projects")
      : <p className="t-desc">Projects need AI to be on.</p>}
    {AI_OPTION ? link("agents", "Set up agents (optional)", { name: "settings", page: "agents" }, "Models") : null}
    {link("sidebar", "Show or hide areas", { name: "settings", page: "sidebar" }, "Sidebar")}
  </section>;
}
