// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ → Routines: Formular zum Anlegen und Ändern einer Routine (Elija 11.12.2026: Automations wie bei einer
// Management-Plattform). „Starts“ wählt die Uhr oder ein Ereignis; je nach Wahl kommen die Felder dazu (Datenbank,
// Property, „Becomes“, Minuten vor einem Termin). Beim Ändern zeigt der zweite Reiter die letzten Läufe mit ihrem
// Anlass. Geprüft und in den Record übersetzt wird in ./routines.ts (rein, getestet).
import type { Outline } from "@based/core";
import { runUndoable } from "../shell/pageUndo.js";
import { circleOf, StatusCircle } from "@based/ui";
import { guarded } from "../shell/ViewBoundary.js";
import { DevicePicker } from "./DevicePicker.js";
import { MAIL_EVENT, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { BasedButton, BasedCheck, BasedConfirm, BasedField, BasedInlineForm, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { keptForm } from "../shell/keptForm.js";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { aiConfig } from "../chat/aiConfig.js";
import { modelText } from "../chat/modelChoices.js";
import { runsOnServer, serverRuntime } from "../chat/serverRuntime.js";
import { calendarStore } from "../calendar/store.js";
import { useNow } from "../home/hooks.js";
import { mailStore } from "../mail/store.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { compareEdit, useClash } from "./edits.js";
import { listRoutineDatabases, loadRoutineProperties, type RoutineDatabase } from "./databases.js";
import {
  ANY, becomesInput, NEW_RESULT_PAGE, RESULT_TALK, NO_RESULT_PAGE, OTHER_START, routineCreate, routineForm, routineEdit, routineHistory, routineParts, routineProblem, START_OPTIONS,
  type RoutineForm, type RoutinePart, type RoutinePreset, type RoutineProperty, type StartKind,
} from "./routines.js";

/** So viele Seiten zeigt die Suche zuerst. */
const PAGES = 6;
/** Wo die Seite liegt: die Titel darüber, von oben nach unten. */
function pagePath(outline: Outline, titles: ReadonlyMap<string, string>, id: string): string {
  const path: string[] = [];
  for (let at = outline.nodes[id]?.parent, n = 0; at && n < 12; at = outline.nodes[at]?.parent, n++) if (titles.get(at)) path.unshift(titles.get(at)!);
  return path.join(" / ");
}

type View = "setup" | "runs";
const VIEWS: readonly { id: View; label: string }[] = [{ id: "setup", label: "Setup" }, { id: "runs", label: "Recent runs" }];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Meldung des Stores → Feld, an dem sie steht (sonst unter dem Formular). */
const fieldOfError = (m: string) => (m.startsWith("Can't read the time") ? "when" : m.includes("1440") ? "leadMinutes" : m.includes("name") ? "name" : "form");

export interface RoutineEditorProps {
  client: StoreClient;
  snap: AgentSnapshot;
  id?: string | undefined;
  preset?: RoutinePreset | undefined;
  onClose: () => void;
  onNavigate: (r: Route) => void;
}

export const RoutineEditor = guarded("RoutineEditor", RoutineEditorContent);
function RoutineEditorContent({ client, snap, id, preset, onClose: closed, onNavigate }: RoutineEditorProps) {
  const cur = id ? snap.schedules.find((x) => x.id === id) : undefined;
  const [start] = useState(() => ({ form: routineForm(cur, preset), deviceID: cur?.data.deviceID ?? "" }));
  const [deviceID, setDeviceID] = useState(start.deviceID);
  const [kept] = useState(() => keptForm("routine:" + (id ?? ""), start.form));
  const [form, setForm] = useState<RoutineForm>(() => kept.begun ?? start.form);
  useEffect(() => kept.keep(form), [kept, form]);
  const onClose = () => { kept.drop(); closed(); };
  const clash = useClash();
  const parts = (f: RoutineForm, device: string) => ({ ...routineParts(f), Device: device });
  const edit = compareEdit(parts(start.form, start.deviceID), parts(form, deviceID), cur ? parts(routineForm(cur), cur.data.deviceID ?? "") : parts(start.form, start.deviceID));
  const [error, setError] = useState<{ field: string; message: string }>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [view, setView] = useState<View>("setup");
  const [choosingPage, setChoosingPage] = useState(false);
  const [pageQuery, setPageQuery] = useState("");
  const [pageLimit, setPageLimit] = useState(PAGES);
  const { outline, titles } = useSyncExternalStore(client.subscribe, client.getState);
  const [databases, setDatabases] = useState<readonly RoutineDatabase[]>();
  const [properties, setProperties] = useState<{ databaseID: string; list: readonly RoutineProperty[] }>();
  // „Nicht geladen“ ist nicht „gibt es nicht mehr“ (Astra Runde 2, E5-023)
  const [unread, setUnread] = useState<{ databases?: boolean; properties?: boolean }>({});
  const [attempt, retry] = useState(0);
  const now = useNow(60_000);
  const cal = calendarStore();
  const rt = serverRuntime();
  const runtime = useSyncExternalStore(rt.subscribe, rt.getState);
  const serverReady = runsOnServer(runtime) && runtime.calendarTriggers === true;
  const calendars = useSyncExternalStore(cal.subscribe, cal.getState);

  const set = (patch: Partial<RoutineForm>) => { setForm((f) => ({ ...f, ...patch })); setError(undefined); };
  const err = (field: string) => (error?.field === field ? { error: error.message } : {});
  const triage = form.start === MAIL_EVENT && form.prompt.trim().startsWith("[mail:triage]");
  const flags = /^\[mail:triage\]((?: \[(?:calendar:review|model:ollama)\])*)/.exec(form.prompt.trimStart());
  const calendar = flags?.[1]?.includes("[calendar:review]") ?? false;
  const local = flags?.[1]?.includes("[model:ollama]") ?? false;
  // Triage braucht keine Zielseite. Steht schon eine fest, bleibt sie zu sehen: sie würde mitgespeichert, und der Lauf
  // dürfte ohne Rückfrage dorthin schreiben.
  const showsResult = !triage || form.resultPage !== NO_RESULT_PAGE || !!cur?.data.targetPageID;
  const instructions = triage ? form.prompt.trimStart().slice(flags?.[0].length).replace(/^ /, "") : form.prompt;
  const triagePrompt = (text: string, events: boolean, ollama: boolean) =>
    "[mail:triage]" + (events ? " [calendar:review]" : "") + (ollama ? " [model:ollama]" : "") + " " + text;
  const rowEvent = form.start === "row.created" || form.start === "row.changed";
  const agents = snap.agents ?? [];
  // Am gespeicherten Agenten gemessen: die Auswahl bleibt stehen, auch wenn schon ein anderer gewählt ist.
  const goneID = cur && cur.data.agentID && cur.data.agentID !== MAIN_AGENT_ID && !agents.some((a) => a.id === cur.data.agentID) ? cur.data.agentID : undefined;
  const withAgent = agents.length > 0 || goneID !== undefined;
  const config = aiConfig();
  useSyncExternalStore(config.subscribe, config.getState);
  const agentModel = agents.find(a => a.id === form.agentID)?.data.model;
  const choice = config.taskModel(agentModel);
  const model = !agentModel && runsOnServer(runtime) ? "Server default" :
    choice ? modelText(config, choice).title : agentModel ? "Check agent model" : "Task default";

  useEffect(() => {
    if (form.start === "calendar.event") { void cal.load(); void rt.refresh(); }
  }, [form.start, cal, rt]);
  // Mail kommt nur auf dem Server an; ohne verbundenes Konto startet die Routine nie.
  const [mailAccounts, setMailAccounts] = useState<number>();
  useEffect(() => {
    if (form.start !== MAIL_EVENT) return;
    let live = true;
    const mail = mailStore();
    void mail.ready().then(() => { if (live) setMailAccounts(mail.getState().accounts.length); }, () => { if (live) setMailAccounts(0); });
    return () => { live = false; };
  }, [form.start]);
  useEffect(() => {
    if (!rowEvent || databases) return;
    let live = true;
    setUnread((u) => ({ ...u, databases: false }));
    void listRoutineDatabases(client).then((list) => { if (live) setDatabases(list); }, () => { if (live) setUnread((u) => ({ ...u, databases: true })); });
    return () => { live = false; };
  }, [rowEvent, databases, client, attempt]);
  const watched = form.start === "row.changed" ? form.databaseID : ANY;
  useEffect(() => {
    if (!watched) return;
    let live = true;
    setUnread((u) => ({ ...u, properties: false }));
    void loadRoutineProperties(client, watched).then((list) => { if (live) setProperties({ databaseID: watched, list: list ?? [] }); }, () => { if (live) setUnread((u) => ({ ...u, properties: true })); });
    return () => { live = false; };
    // die Gliederung ändert sich bei jeder Eingabe im Workspace; die Properties einer Datenbank hängen nicht daran
  }, [watched, client, attempt]);

  const props = properties && properties.databaseID === watched ? properties.list : undefined;
  const property = props?.find((p) => p.id === form.propertyID);
  const becomes = becomesInput(property);
  const history = useMemo(() => (id ? routineHistory(snap, id, now) : []), [snap, id, now]);

  const startOptions = form.start === "other" ? [...START_OPTIONS, OTHER_START] : START_OPTIONS;
  const databaseOptions = [
    { id: ANY, label: "Any database" },
    ...(databases ?? []).map((d) => ({ id: d.id, label: d.title })),
    ...(form.databaseID && databases && !databases.some((d) => d.id === form.databaseID) ? [{ id: form.databaseID, label: "Removed database" }] : []),
    ...(form.databaseID && !databases ? [{ id: form.databaseID, label: unread.databases ? "Selected database" : "…" }] : []),
  ];
  const propertyOptions = [
    { id: ANY, label: "Any property" },
    ...(props ?? []).map((p) => ({ id: p.id, label: p.name })),
    ...(form.propertyID && props && !property ? [{ id: form.propertyID, label: "Removed property" }] : []),
    ...(form.propertyID && !props ? [{ id: form.propertyID, label: unread.properties ? "Selected property" : "…" }] : []),
  ];
  const becomesOptions = becomes.kind === "options"
    ? [{ id: ANY, label: "Any value" }, ...becomes.options.map((o) => ({ id: o, label: o })), ...(form.equals && !becomes.options.some((o) => o.toLocaleLowerCase() === form.equals.toLocaleLowerCase()) ? [{ id: form.equals, label: form.equals }] : [])]
    : [];
  const becomesValue = becomes.kind === "options" ? becomes.options.find((o) => o.toLocaleLowerCase() === form.equals.toLocaleLowerCase()) ?? form.equals : form.equals;

  // Zielseite: keine, eine neue (entsteht beim Speichern und heißt wie die Routine) oder eine vorhandene Seite.
  const CHOOSE = "choose";
  const chosen = form.resultPage !== NO_RESULT_PAGE && form.resultPage !== NEW_RESULT_PAGE && form.resultPage !== RESULT_TALK ? form.resultPage : undefined;
  const chosenGone = chosen !== undefined && outline !== undefined && outline.nodes[chosen]?.kind !== "page";
  const resultOptions = [
    { id: NO_RESULT_PAGE, label: "Run only", description: "The result stays in the run." },
    { id: RESULT_TALK, label: "Main agent chat", description: "It writes to you there, and you can answer." },
    { id: NEW_RESULT_PAGE, label: "New page", description: `Creates “${form.name.trim() || "Routine"}” when you save.` },
    ...(chosen ? [{ id: chosen, label: chosenGone ? "Removed page" : titles.get(chosen) || "Untitled" }] : []),
    { id: CHOOSE, label: "Choose a page…" },
  ];
  // Gleichnamige Seiten unterscheidet, wo sie liegen; alle sind erreichbar (Astra Runde 2, E5-022).
  const pageMatches = useMemo(() => {
    if (!choosingPage || !outline) return { list: [], more: false };
    const needle = pageQuery.trim().toLocaleLowerCase();
    const out: { id: string; title: string; path: string }[] = [];
    for (const pid of Object.keys(outline.nodes)) {
      if (outline.nodes[pid]?.kind !== "page" || pid === chosen) continue;
      const title = titles.get(pid) || "Untitled";
      if (!title.toLocaleLowerCase().includes(needle)) continue;
      if (out.length === pageLimit) return { list: out, more: true };
      out.push({ id: pid, title, path: pagePath(outline, titles, pid) });
    }
    return { list: out, more: false };
  }, [choosingPage, outline, titles, pageQuery, chosen, pageLimit]);

  // Zweimal Enter kommt an, bevor der Knopf gesperrt gezeichnet ist: ohne die Sperre entstünden zwei Routinen.
  const saving = useRef(false);
  const save = () => {
    if (saving.current) return;
    const problem = routineProblem({ ...form, prompt: instructions }, cur);
    if (problem) {
      setView("setup");
      return setError(problem);
    }
    // Die Suche steht noch offen: Gespeichert würde still die vorige Wahl (Astra Runde 2, E5-005).
    if (choosingPage && showsResult) {
      setView("setup");
      return setError({ field: "resultPage", message: "Press Use on a page, or choose another result page." });
    }
    // Woanders gelöscht: Speichern legte sonst eine neue an (E5-003).
    if (id && !cur) {
      setView("setup");
      return setError({ field: "form", message: "This routine was removed. Copy what you need, then close this form." });
    }
    const both = cur && clash(edit.clashes, parts(routineForm(cur), cur.data.deviceID ?? ""));
    if (both) {
      setView("setup");
      return setError({ field: "form", message: both });
    }
    if (cur && !edit.changed.length) return onClose();
    saving.current = true;
    setBusy(true);
    const done = cur
      ? client.agents({ op: "updateSchedule", id: cur.id, patch: { ...routineEdit(form, cur, withAgent, edit.changed.filter((p): p is RoutinePart => p !== "Device")), ...(edit.changed.includes("Device") ? { deviceID: deviceID || null } : {}) } })
      : client.agents({ op: "createSchedule", ...routineCreate(form, withAgent), ...(deviceID ? { deviceID } : {}) });
    done.then(onClose, (e: unknown) => { saving.current = false; setBusy(false); setView("setup"); setError({ field: fieldOfError(message(e)), message: message(e) }); });
  };

  return (
    <>
      <BasedInlineForm onClose={onClose} title={id ? "Edit routine" : "New routine"} busy={busy} unsaved={edit.changed.length > 0} testID="team-routine-form" restored={!!kept.begun} onSubmit={save}
        actions={<>
          {id ? <BasedButton label="Remove routine" variant="danger" onClick={() => setRemoving(true)} disabled={busy} /> : null}
          <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
          <BasedButton label={id ? "Save" : "Create routine"} variant="primary" onClick={save} busy={busy} keys="Mod+Enter" />
        </>}>
        {id ? <div className="team-bar"><BasedSwitcher label="Show" value={view} onChange={(v) => setView(v === "runs" ? "runs" : "setup")} items={[...VIEWS]} /></div> : null}
        {view === "runs" ? (
          history.length === 0 ? (
            <p className="t-desc routine-text" data-testid="routine-runs-empty">This routine has not run yet. “Run now” in the list starts it once.</p>
          ) : (
            <ul className="group routine-runs" aria-label="Recent runs" data-testid="routine-runs">
              {history.map((h) => (
                <li key={h.runID} className="row" aria-label={h.why} data-status={h.status}>
                  <StatusCircle state={circleOf(h.status)} size={16} />
                  <span className="grow team-text">
                    <strong title={h.why}>{h.why}</strong>
                    <span className="t-desc" title={h.result}>{h.label} · {h.when}{h.result ? ` · ${h.result}` : ""}</span>
                  </span>
                  <BasedButton label="Open" variant="ghost" ariaLabel={`Open run: ${h.why}`} onClick={() => onNavigate({ name: "agent", id: h.runID })} />
                </li>
              ))}
            </ul>
          )
        ) : (
          <>
            <BasedField label="Name" value={form.name} onChange={(v) => set({ name: v })} placeholder="Morning briefing" autoFocus={!preset && !id} required {...err("name")} onEnter={save} />
            {!id && !preset && !form.prompt ? <BasedButton label="Prepare mail triage" variant="ghost" onClick={() => set({
              start: MAIL_EVENT, name: form.name || "Mail triage",
              prompt: "[mail:triage] Summarize the email, add a task and prepare a reply.",
            })} /> : null}
            <div className="routine-pickers" data-testid="routine-start">
              <BasedPicker label="Starts" options={startOptions} value={form.start} onChange={(v) => set({ start: v as StartKind })} testID="routine-starts" />
              {rowEvent ? <BasedPicker label="Database" options={databaseOptions} value={form.databaseID} onChange={(v) => set({ databaseID: v, propertyID: ANY, equals: "" })} defaultValue={ANY} testID="routine-database" /> : null}
              {form.start === "row.changed" && form.databaseID ? <BasedPicker label="Property" options={propertyOptions} value={form.propertyID} onChange={(v) => set({ propertyID: v, equals: "" })} defaultValue={ANY} testID="routine-property" /> : null}
              {form.start === "row.changed" && form.propertyID && becomes.kind === "options" ? <BasedPicker label="Becomes" options={becomesOptions} value={becomesValue} onChange={(v) => set({ equals: v })} defaultValue={ANY} testID="routine-becomes" /> : null}
            </div>
            {(rowEvent && unread.databases) || (watched && unread.properties) ? <p className="t-desc routine-text" role="alert">
              Could not load {rowEvent && unread.databases ? "the databases" : "the properties"}. What is chosen stays.{" "}
              <BasedButton label="Try again" variant="ghost" onClick={() => retry((n) => n + 1)} />
            </p> : null}
            {form.start === "other" ? <p className="t-desc routine-text">This routine starts on an event from a newer version of Based. You can change everything else here; what starts it stays as it is.</p> : null}
            {form.start === "row.changed" && !form.databaseID ? <p className="t-desc routine-text">It starts when any value or the title of a row changes. Choose a database to watch one property.</p> : null}
            {form.start === "schedule" ? (
              <BasedField label="When" value={form.when} onChange={(v) => set({ when: v })} placeholder="daily 07:00" hint="For example daily 07:00, weekdays 18:00, weekly mon,thu 09:00, every 2d 08:00, every 2h. Local time." required {...err("when")} onEnter={save} />
            ) : null}
            {form.start === "row.changed" && form.propertyID && becomes.kind === "text" ? (
              <BasedField label="Becomes" value={form.equals} onChange={(v) => set({ equals: v })} placeholder="Optional. Empty: every change of this property counts" onEnter={save} />
            ) : null}
            {form.start === "calendar.event" ? (
              <>
                <BasedField label="Minutes before" value={form.leadMinutes} onChange={(v) => set({ leadMinutes: v })} inputMode="numeric" placeholder="15" hint="0 starts it when the event begins. All-day events are skipped." required {...err("leadMinutes")} onEnter={save} />
                <BasedCheck label="Prepare Based events on the server" checked={form.serverCalendar}
                  disabled={!serverReady && !form.serverCalendar} onChange={(serverCalendar) => set({ serverCalendar })}
                  description={serverReady ? "Runs even with the app closed. Other calendars still need the app open."
                    : "Requires a synced Based server with calendar support and a connected model. If enabled, the app waits for that server."} />
                {calendars.loaded && calendars.calendars.length === 0 ? (
                  <p className="t-desc team-note routine-text" data-testid="routine-no-calendar">
                    To include events from an external calendar, connect it on this device.{" "}
                    <BasedButton label="Connect a calendar" variant="ghost" onClick={() => onNavigate({ name: "settings", page: "my-connections" })} />
                  </p>
                ) : null}
              </>
            ) : null}
            {form.start === MAIL_EVENT ? (
              <>
                {triage ? <>
                  <p className="t-desc routine-text">The agent needs permission to read mail, draft replies and add task rows. Review drafts in Mail → Review replies. Nothing is sent automatically.</p>
                  <BasedCheck label="Suggest calendar events" checked={calendar}
                    onChange={on => set({ prompt: triagePrompt(instructions, on, local) })}
                    description="Check the Based calendar and ask before adding a meeting. No guests are invited." />
                  <BasedCheck label="Use Ollama on the server" checked={local}
                    onChange={on => set({ prompt: triagePrompt(instructions, calendar, on) })}
                    description={local ? "Requires Ollama as the server model. No fallback to a subscription." : "Otherwise, sign in to ChatGPT or Claude on the server."} />
                </> : null}
                <BasedField label="From contains" value={form.fromContains} onChange={(v) => set({ fromContains: v })} placeholder="Optional sender name or address" onEnter={save} />
                <BasedField label="Subject contains" value={form.titleContains} onChange={(v) => set({ titleContains: v })} placeholder="Optional word or phrase" hint="Mail arrives on your server, so this routine runs there." onEnter={save} />
                {mailAccounts === 0 ? (
                  <p className="t-desc team-note routine-text" data-testid="routine-no-mail">
                    No mail account is connected, so this routine does not start yet.{" "}
                    <BasedButton label="Connect mail" variant="ghost" onClick={() => onNavigate({ name: "settings", page: "my-connections" })} />
                  </p>
                ) : null}
              </>
            ) : null}
            {form.start !== "schedule" && form.start !== "other" && form.start !== MAIL_EVENT ? (
              <BasedField label="Title contains" value={form.titleContains} onChange={(v) => set({ titleContains: v })} placeholder="Optional. Only when the title has this text" onEnter={save} />
            ) : null}
            {form.start !== "schedule" && form.start !== "other" && form.start !== "calendar.event" && form.start !== MAIL_EVENT ? (
              <BasedCheck label="Also when an agent made the change" description="Off: only changes made by people count, so routines do not start each other." checked={form.anyone} onChange={(on) => set({ anyone: on })} />
            ) : null}
            {withAgent ? (
              <div className="routine-pickers">
                <BasedPicker label="Run by" options={[{ id: MAIN_AGENT_ID, label: "Main agent" }, ...agents.map((a) => ({ id: a.id, label: a.name })), ...(goneID ? [{ id: goneID, label: "Removed agent" }] : [])]} value={form.agentID} onChange={(v) => set({ agentID: v })} defaultValue={MAIN_AGENT_ID} testID="routine-agent" />
              </div>
            ) : null}
            <DevicePicker snap={snap} value={deviceID} onChange={setDeviceID} />
            {!triage ? <p className="t-desc">{agentModel ? "Agent model" : "Run model"} · {model}</p> : null}
            {showsResult ? (
              <>
                <div className="routine-pickers">
                  <BasedPicker label="Result" options={resultOptions} value={choosingPage ? CHOOSE : form.resultPage} defaultValue={NO_RESULT_PAGE} testID="routine-result-page"
                    onChange={(v) => { setError(undefined); if (v === CHOOSE) setChoosingPage(true); else { setChoosingPage(false); set({ resultPage: v }); } }} />
                </div>
                {choosingPage ? (
                  <>
                    <BasedField label="Find a page" type="search" value={pageQuery} onChange={(v) => { setPageQuery(v); setPageLimit(PAGES); setError(undefined); }} autoFocus {...err("resultPage")} />
                    <ul className="group routine-runs" aria-label="Pages" data-testid="routine-result-pages">
                      {pageMatches.list.map((pg) => (
                        <li key={pg.id} className="row">
                          <span className="grow team-text"><strong title={pg.title}>{pg.title}</strong>{pg.path ? <span className="t-desc" title={pg.path}>{pg.path}</span> : null}</span>
                          <BasedButton label="Use" variant="ghost" ariaLabel={`Use page ${pg.title}${pg.path ? ` in ${pg.path}` : ""}`} onClick={() => { setChoosingPage(false); setPageQuery(""); set({ resultPage: pg.id }); }} />
                        </li>
                      ))}
                      {pageMatches.more ? <li className="row"><BasedButton label="Show more pages" variant="ghost" onClick={() => setPageLimit((n) => n * 4)} /></li> : null}
                      {pageMatches.list.length === 0 ? <li className="row"><span className="t-desc">No page matches.</span></li> : null}
                    </ul>
                  </>
                ) : (
                  <p className="t-desc routine-text" data-testid="routine-result-hint">
                    {form.resultPage === NO_RESULT_PAGE ? "To write anywhere, the agent asks you each time, or needs a write target."
                      : form.resultPage === RESULT_TALK ? "The result appears in your conversation with the main agent. To write anywhere, the agent asks you."
                      : chosenGone ? "This page no longer exists. Choose another one, or the agent asks you each time."
                      : "Each run adds its result to this page without asking. Everything else still needs your OK."}
                  </p>
                )}
              </>
            ) : null}
            <BasedTextArea label="Only if" value={form.condition} onChange={(v) => set({ condition: v })} rows={2} placeholder="The page has more than a title" hint="Optional. The agent checks this first and stops if it is not met." {...err("condition")} />
            <BasedTextArea label="What to do" value={instructions} onChange={(v) => set({ prompt: triage ? triagePrompt(v, calendar, local) : v })} rows={5} required {...err("prompt")} />
            {error?.field === "form" ? <p className="t-desc routine-error" role="alert">{error.message}</p> : null}
          </>
        )}
      </BasedInlineForm>
      <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${cur?.name ?? "routine"}?`}
        description="It stops running. Pages it already wrote stay." actionLabel="Remove routine"
        onConfirm={async () => { await runUndoable(client, { op: "agents", q: { op: "deleteSchedule", id: id! } }, `Removed ${cur?.name ?? "routine"}`); onClose(); }} />
    </>
  );
}
