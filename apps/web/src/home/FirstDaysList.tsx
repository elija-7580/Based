// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Your first two days“ auf Home (Regeln und Merker in firstDays.ts, Aussehen in docs/design/elements.md „Checkliste“).
// Zeilen mit Kreis und Linie; nur ein Schritt, der jetzt geht, trägt eine Bedienung.
import { dayStart, dayText } from "@based/brain/home";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedCheck, BasedField, BasedLinkRow, BasedPicker } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isoDay } from "../calendar/planner.js";
import { loadChatRuntime } from "../chat/load.js";
import { AI_OPTION } from "../shell/ai.js";
import { commandVisible, featureVisible } from "../shell/beta.js";
import { navRoute } from "../shell/sidebarNav.js";
import { isGuest } from "../shell/guest.js";
import { offerUndo, runUndoableResult } from "../shell/pageUndo.js";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { firstDays, firstDaysOn, firstDaysShown, firstDaysView, type FirstDaysMark, type FirstDaysStep, type GuideStep } from "./firstDays.js";
import { useNow } from "./hooks.js";
import { usePlannedTask } from "./plannedTask.js";
import "./firstDays.css";

interface Props {
  client: StoreClient;
  state: ShellState;
  /** Ohne KI fehlt der Schritt „prepare“. */
  ai: boolean;
  /** Hat der Chat ein Modell, mit dem er antworten kann? */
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
/** So lange zählt ein Klick auf „Open task“ noch zum Doppelklick auf „Prepare it“, das eben an derselben Stelle stand. */
const DOUBLE_CLICK = 500;
/** Die Frage im Chat. Es gelten seine Rechte und Freigaben. Nichts Getipptes: ein Schlüssel im Titel käme sonst ungefragt in den Verlauf. */
const prepareText = (id: string): string => `Prepare my task for me. It is the row with ID ${id} in the Tasks database. Only prepare it, do not carry it out. Collect what this workspace already says about it, list the open questions, say plainly what you could not find, and write a short first draft I can finish into the task’s page. Do not contact anyone and do not mark the task as done.`;
/** Die laufende Frage je Aufgabe, für alle Listen: Home kann inzwischen neu aufgebaut sein. Ein weiterer Klick wartet mit. */
const asking = new Map<string, Promise<void>>();
async function ask(id: string): Promise<void> {
  const chat = await loadChatRuntime(), now = firstDays.get();
  // Inzwischen anders geplant: nichts senden, nichts abhaken.
  if (now?.task?.id !== id || now.preparedAt) return;
  if (!chat.askBased(prepareText(id))) throw new Error("Chat isn’t ready yet. Try again in a moment.");
  firstDays.update({ preparedAt: Date.now() });
}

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
  const visible = useRef(true);
  const { read, refresh } = usePlannedTask(client, taskID, state, visible);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => { if (read) changed.current?.(); }, [read]);
  const task = read?.id === taskID ? read?.task : undefined;

  const prepared = !!mark.preparedAt;
  const view = firstDaysView({ mark, task, ai, now });
  visible.current = now < view.end;
  const finished = view.steps.at(-1)!.done;
  const planned = view.opensAt !== undefined;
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
      const { value } = await runUndoableResult<string | undefined>(client, { op: "newTask", title, due: isoDay(dayStart(at, 1)) }, () => "Task added for tomorrow",
        // Nach ⇧⌘Z hat die Aufgabe eine neue Kennung; seither neu Geplantes bleibt.
        (id) => { if (id && firstDays.get()?.task?.at === at) firstDays.update({ task: { id, at, day: isoDay(at) }, preparedAt: undefined }); });
      if (!value) throw new Error("Couldn’t add the task. Close other Based windows and reload.");
      firstDays.update({ task: { id: value, at, day: isoDay(at) }, preparedAt: undefined });
      write("");
    });
  };
  // Getan ist der Schritt, sobald der Chat die Frage angenommen hat; wie es weitergeht, steht dort.
  const prepare = () => {
    if (busy) return;
    const id = taskID!, job = asking.get(id) ?? ask(id).finally(() => asking.delete(id));
    asking.set(id, job);
    void act("prepare", () => job);
  };
  const markDone = () => act("finish", async () => {
    const settled = onDone?.(taskID!);
    if (settled) await settled;
    else await complete();
    // Home fängt einen Fehler selbst ab: Erledigt ist erst, was die Aufgabe sagt. Keine Antwort: das nächste Lesen klärt es.
    const saved = await refresh();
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
      skipped: finished && !prepared,
      detail: planned && prepared ? undefined : "Asks for a first draft in the chat.",
      aside: !planned || finished ? undefined
        : prepared ? (view.open ? undefined : <BasedButton label="Open task" variant="ghost" onClick={() => { if (Date.now() - mark.preparedAt! > DOUBLE_CLICK) onOpenPage(taskID!); }} />)
        : ready ? <BasedButton label="Prepare it" busy={busy === "prepare"} onClick={prepare} />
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

  // Die Grenze gilt auch, wenn das Fenster über Mitternacht offen bleibt. Ob eine verschobene Aufgabe die Liste länger
  // hält, sagt erst ihr Stand; bis er da ist, bleibt nach der gewöhnlichen Frist nichts zu sehen.
  if (now >= view.end) return null;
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
