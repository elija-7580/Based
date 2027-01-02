// Startseite als eine Liste (Elija 11.12.2026, Umbau der App zur Management-Plattform; löst den Zeitbogen aus
// BSD-162/197 ab). Links steht alles, was Aufmerksamkeit braucht, nach Zeit gruppiert: was auf einen wartet, was
// Agenten gerade tun, fällige Zeilen aus den Datenbanken, Termine, zuletzt Fertiges. j/k (oder ↑/↓) wandert, „e“
// erledigt, Enter öffnet, Esc hebt die Auswahl auf. Rechts die Vorschau des gewählten Eintrags; ohne Auswahl steht
// dort „Good morning“: ein Satz aus echten Ereignissen, die Woche als Grafik, neue Seite/Suche und der Composer mit
// der Auftragskarte. Gerechnet wird rein in @based/brain/home (list.ts, model.ts, brief.ts).
import { pageTone } from "../home/pageTone.js";
import { offerUndo } from "../shell/pageUndo.js";
import { assignSteps, assignTaskTo, unassignTask } from "../team/unassign.js";
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { CaptureDialog } from "../inbox/CaptureDialog.js";
import { commandVisible } from "../shell/beta.js";
import { reviewRun } from "../team/runReview.js";
import { MAIL_TOOLS } from "../home/useMailEnvelope.js";
import { dailyNeeds, MAIL_REVIEW, questionKey, readSnoozed, setSnoozed, todayList } from "../home/today.js";
import { FirstDays } from "../home/FirstDaysList.js";
import { FinishedHistory } from "../home/FinishedHistory.js";
import { flushSync } from "react-dom";
import { isGuest } from "../shell/guest.js";
import { targetRoute } from "../inbox/model.js";
import { composerDraft } from "../shell/composerDraft.js";
import { guarded } from "../shell/ViewBoundary.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { LoadFailure, useSnapshot } from "../shell/useSnapshot.js";
import {
  HOME_FINISHED_MAX, HOME_FINISHED_MS, homeDuePage, composerTask, dayStart, greetingSentence, greetingWord, homeList, homeListSummary, homeModel, morningBrief, moveSelection, selectionAfterDone, taskCard,
  type DueItem, type HomeItem, type NeedsYou, type PersonalPriorities,
} from "@based/brain/home";
import { agentName, failedWithoutModel, githubIssueRowID, inboxRows, isConversationTurn, isRunFinished, runActorName, toMs, type AgentSnapshot, type SkillRecord, type TaskAssignees } from "@based/brain";
import { asSplit } from "../shell/newTabIntent.js";
import { openApprovals } from "../home/openApprovals.js";
import { sameHome } from "../home/sameHome.js";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { useBackStep } from "../shell/backSteps.js";
import { caldavStore } from "../calendar/caldavStore.js";
import { calendarStore } from "../calendar/store.js";
import { BrainClient } from "../brain/client.js";
import { continueAnswer, saveAnswer, type AnsweredCard } from "../home/answers.js";
import { homeDraftKey, RequestComposer } from "../components/RequestComposer.js";
import type { PaletteCommand } from "../components/NewPalette.js";
import { homeCommands } from "../components/useComposeCommands.js";
import { dismissedCards, useDismissed, useNow } from "../home/hooks.js";
import { doneItems, useDoneItems } from "../home/doneItems.js";
import { ago, WorkStage, type StageView } from "../home/WorkStage.js";
import { RequestView, StepView } from "../home/RequestView.js";
import { projectMap, type MapStep, type ProjectsWork } from "../home/mapSteps.js";
import { requestContext } from "../chat/requestContext.js";
import { useHomeInput } from "../chat/chatInput.js";
import { useProjectDelivery } from "../chat/projectDelivery.js";
import { PlannerControls } from "../home/PlannerControls.js";
import { ModelState, useStillNoModel } from "../components/ModelState.js";
import { answerTurn } from "../components/answering.js";
import { useHomeMail } from "../home/HomeMailReview.js";
import { mailBriefLabel } from "../home/mailBrief.js";
import { HomeBriefExport } from "../home/HomeBriefExport.js";

import { BasedInlineForm, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { derivedID, outlineNode, personRef } from "@based/core";
import type { CalendarEvent } from "@based/brain/calendar";
import { EventDialog } from "../calendar/EventDialog.js";
import { useProjectOnlyRows } from "../tasks/personalIssues.js";
import { hiddenCalendarIDs, personalIssueIDs } from "../shell/storage.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import { useLayoutOptions, LayoutOptionsPanel, updateLayout, workViews } from "../shell/layoutOptions.js";
import { WorkProgress } from "../home/WorkSummary.js";
import { DailyLayoutPanel, FinishedWork, UndatedTasks, useDailyLayout } from "../home/DailyLayout.js";
import { CalendarStatus, MailStatus } from "../home/SourceStatus.js";
import { ActiveProjects } from "../home/ActiveProjects.js";
import { DailyBriefLink } from "../home/DailyBriefLink.js";
import { chooseHome, classicHome, continuingPages } from "../home/dailyHome.js";
import "../home/dailyHome.css";
import { agendaList, foldOverdue, MORE_LATE, workList } from "../home/overview.js";
import { HomeAgenda } from "../home/HomeAgenda.js";
import { settleApproval, type ApprovalAnswer } from "../home/settleApproval.js";
import { canAlwaysAllow } from "../home/projectPolicy.js";
import { NeedsYou as NeedsYouRows } from "../home/NeedsYou.js";
import { HomeList } from "../home/HomeList.js";
import { LateDetail } from "../shell/LateDetail.js";
import { ASSIGN_KEY, HomeBatch, HomePreview, type PreviewAssign } from "../home/HomePreview.js";
import { assignables } from "../tasks/assignees.js";
import { statusLabel } from "../team/model.js";
import { areaKeysApply, idleFocus } from "../shell/idleFocus.js";
import { aiSetting } from "../shell/ai.js";
import { pastedSecret } from "@based/brain/secrets";
import { sendMainTurn } from "../chat/sendMainTurn.js";
import { MorningBrief } from "../home/MorningBrief.js";
import { TaskCard, type TaskCardHandlers } from "../home/TaskCard.js";
import "../home/home.css";
import "../home/command.css";
import "../home/today.css";
import "../home/overview.css";
import { PhoneStart } from "../phone/PhoneStart.js";
import { openPhoneAsk, PHONE_SECTION } from "../phone/phoneEvents.js";
import { PhoneApprovals, PhoneRequest } from "../phone/PhoneApprovals.js";
import { AreaActions } from "../shell/AreaActions.js";
import { Icon } from "../icons.js";
import { IconView } from "@based/editor";
import { PageTile } from "../components/PageTile.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { reuse } from "../worker/reuse.js";
import { BasedButton, BasedEmpty, BasedJumpCard, BasedLinkRow, BasedToast } from "@based/ui/astryx";
import { openOverlay } from "@based/ui/native";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { homeVisit, recentPages, resumePages, startPage, WELCOME_TITLE } from "../shell/storage.js";
import { PagePickerDialog } from "../components/MoveDialog.js";

// Back should return to the same section. A new Home history entry starts on Pages.
const sections = new WeakMap<Route, string>();
export interface HomeProps {
  entry?: Route;
  client: StoreClient;
  state: ShellState;
  showDetails: boolean;
  onOpenPage: (id: string) => void;
  onNavigate: (r: Route) => void;
  onNewPage: () => void;
  onNewDatabase?: () => void;
  onImport?: () => void;
  onQuickFind?: () => void;
  /** Was „New“ anlegt, für „/“ im Eingabefeld. */
  commands?: readonly PaletteCommand[];
}

/** Wie viele zuletzt geöffnete Seiten Home zeigt. */
const RECENT_SHOWN = 4;
/** Am Rechner steht „Recent“ als Liste in der rechten Spalte. */
const RECENT_DESKTOP = 5;
/** So viele Kästchen aus Seiten holt Home, wenn die älteren aufgeklappt sind. */
const TODOS_OPEN_LIMIT = 200;

const requestAsked = (snap: AgentSnapshot, id: string) => toMs(snap.tasks.find((t) => t.id === id)?.data.createdAt ?? 0);

/** Tasten der Liste gelten nicht, während man schreibt oder ein Menü/Dialog offen ist. */
function keysBlocked(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return true;
  const t = e.target instanceof Element ? e.target : null;
  if (t?.closest("input, textarea, select, [contenteditable=true], [role=menu], [role=dialog], dialog")) return true;
  return !!openOverlay(document, "[role=menu], [role=dialog]", "dialog[open]");
}

/**
 * Neu gezeichnet wird Home nur für das, was es zeigt. Die Hülle zeichnet bei jeder Meldung des Stores (Sync-Stand,
 * Chats, Dateien, Hinweise); mehrere hundert Zeilen und Knöpfe von Home hängen nicht daran, vom Status nur, ob man schreiben darf.
 */
export const Home = memo(guarded("Home", HomeContent), sameHome);
/** Ein erledigter Eintrag von Home und sein Rückweg in der Datenbank. */
interface Settled { it: HomeItem; step?: string | undefined; marked?: boolean; /** Es gab einen Schritt zum Zurücknehmen. */ way?: boolean }
/** Was kurz nacheinander erledigt wurde: eine Meldung, ein ⌘Z. */
interface Streak { items: Settled[]; work: Promise<unknown>; undo?: () => Promise<void> }

function HomeContent({ entry, client, state, showDetails, onOpenPage, onNavigate, onNewPage, onNewDatabase, onImport, onQuickFind, commands }: HomeProps) {
  const media = useMemo(() => window.matchMedia(PHONE_LAYOUT_QUERY), []);
  const phone = useSyncExternalStore(useCallback((notify) => {
    media.addEventListener("change", notify);
    return () => media.removeEventListener("change", notify);
  }, [media]), () => media.matches);
  const replies = useHomeMail(client, state.ready, phone);
  const layout = useLayoutOptions();
  const classic = useSyncExternalStore(classicHome.subscribe, classicHome.get);
  const daily = !phone && (layout.daily || !classic);
  const dailyLayout = useDailyLayout(daily && state.ready, layout);
  const prefs = daily ? { ...layout, ...dailyLayout.prefs } : layout;
  const [allWork, setAllWork] = useState(false);
  useEffect(() => { if (!daily || !prefs.calendar) setAllWork(false); }, [daily, prefs.calendar]);
  const schedule = daily && prefs.calendar && !allWork;
  const [localRequest, setLocalRequest] = useState<string>();
  const [customizing, customize] = useState(false);
  const [event, editEvent] = useState<CalendarEvent>();
  const [eventsOnly, showEvents] = useState(false);
  // Daily's All work remains complete even with a filtered classic view or hidden calendar.
  const view = daily ? "all" : eventsOnly && prefs.calendar ? "events" : prefs.view;
  const [capture, setCapture] = useState(false);
  const [pickingHome, setPickingHome] = useState(false);
  const [briefOpen, setBriefOpen] = useState(0);
  const canCapture = !phone && commandVisible("notifications") && state.ready && state.status.state !== "readonly";
  const [snoozed, updateSnoozed] = useState(readSnoozed);
  const [historyStart, setHistoryStart] = useState<number>();
  const [since, setSince] = useState<number>();
  const [recentList, setRecentList] = useState(recentPages.get);
  useEffect(() => recentPages.subscribe(setRecentList), []);
  const [section, setSection] = useState(() => entry ? sections.get(entry) ?? "pages" : "pages");
  useEffect(() => { if (entry && phone) sections.set(entry, section); }, [entry, phone, section]);
  useEffect(() => {
    if (!phone) return;
    const go = (e: Event) => setSection((e as CustomEvent<typeof section>).detail);
    window.addEventListener(PHONE_SECTION, go);
    return () => window.removeEventListener(PHONE_SECTION, go);
  }, [phone]);
  const { recent, favorites, continuing } = useMemo(() => {
    const o = state.outline;
    if (!o) return { recent: [], favorites: [], continuing: [] };
    const trashed = new Set(o.trash.map((t) => t.id));
    const show = (id: string) => !!outlineNode(o, id) && !trashed.has(id);
    const page = (id: string) => ({ id, kind: outlineNode(o, id)!.kind, icon: outlineNode(o, id)!.icon, title: state.titles.get(id)?.trim() || "Untitled" });
    return {
      continuing: daily ? continuingPages(recentList, id => show(id) ? state.titles.get(id) : undefined) : [],
      recent: resumePages(recentList).filter(r => show(r.id) && state.titles.get(r.id)?.trim()).slice(0, phone ? RECENT_SHOWN : RECENT_DESKTOP).map(r => page(r.id)),
      favorites: phone ? o.favorites.filter(show).slice(0, RECENT_SHOWN).map(page) : [],
    };
  }, [daily, phone, recentList, state.outline, state.titles]);
  // Noch nichts Eigenes: nur die Willkommensseite. „Recent“ reicht dafür nicht, auf einem neuen Gerät ist es leer.
  const untouched = useMemo(() => {
    const o = state.outline;
    if (!o || state.status.state === "readonly" || isGuest()) return false;
    for (const id in o.nodes) {
      const title = o.nodes[id]?.kind === "page" && state.titles.get(id)?.trim();
      if (title && title !== WELCOME_TITLE) return false;
    }
    return true;
  }, [state.outline, state.titles, state.status.state]);
  const resume = recent.find(page => page.title !== WELCOME_TITLE);
  const otherPages = phone ? recent.filter(r => !favorites.some(f => f.id === r.id)) : recent;
  const showAgenda = !phone || section === "agenda";
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const snap = state.agents;
  const [error, setError] = useState<string>();
  const [projectID, changeProject] = useState(() => composerDraft("home-project").read());
  // Finish any draft from the earlier single Home field in place. Never overwrite another conversation.
  const [legacyProject, setLegacyProject] = useState(() => composerDraft("home").read() ? projectID : undefined);
  const setProject = (id: string) => {
    composerDraft("home-project").write(id);
    changeProject(id);
  };
  const [savingModel, setSavingModel] = useState(false);
  const delivery = useProjectDelivery(client, projectID, snap);
  const destination = snap && requestContext(snap, projectID);
  const available = !projectID || !!destination;
  const dismissed = useDismissed();
  const hidden = useDoneItems();

  const agentsError = useSnapshot(client, "agents", state.ready && !snap);
  /** Was von Aufgaben und Kästchen gerade nicht geladen werden konnte. */
  const [workMissing, setWorkMissing] = useState<string>();

  const busy = (snap?.runs ?? []).some((r) => r.data.status === "running" || r.data.status === "queued");
  const now = useNow(busy ? 1000 : 5000);
  const projectName = (id: string) => snap?.projects.find((p) => p.id === id)?.name;
  const titleOf = (id: string) => state.titles.get(id);

  // Ein Stand für fällige und undatierte Aufgaben, Quellen und Projektfortschritt. Auch Änderungen
  // ohne Titeländerung (z.B. eine korrigierte Frist) sollen sofort auf Home ankommen.
  const revision = useObjectRevision(client);
  const [priorities, setPriorities] = useState<PersonalPriorities["projects"]>();
  const [rawDue, setBriefDue] = useState<{ items: readonly DueItem[]; cutDays: readonly number[] }>({ items: [], cutDays: [] });
  const [dueRev, setDueRev] = useState(0);
  const loadError = agentsError || workMissing ? <>{agentsError}{workMissing ? <LoadFailure label={workMissing} retry={() => setDueRev((n) => n + 1)} /> : null}</> : null;
  // Offene Aufgaben ohne Datum aus Tasks (Gruppe „No date“), mit denselben Auslösern neu geholt wie das Fällige
  const [rawTasks, setOpenTasks] = useState<readonly DueItem[]>([]);
  const backlog = useProjectOnlyRows(snap);
  const briefDue = useMemo(() => ({ ...rawDue, items: rawDue.items.filter(item => !backlog.has(item.rowID)) }), [rawDue, backlog]);
  const openTasks = useMemo(() => rawTasks.filter(item => !backlog.has(item.rowID)), [rawTasks, backlog]);
  // BSD-686: offene Kästchen aus allen Seiten, mit denselben Auslösern neu geholt. Seit 24.12.2026 stehen sie bei den
  // Aufgaben ohne Datum; ältere sind eine Zeile, die aufklappt (dann werden bis zu TODOS_OPEN_LIMIT geholt).
  const [openTodos, setOpenTodos] = useState<{ items: readonly DueItem[]; total: number }>({ items: [], total: 0 });
  const [todosOpen, setTodosOpen] = useState(false);
  // Aufgaben der Projekte für den Projektbaum (22.12.2026, „ein Projekt“), mit denselben Auslösern neu geholt
  const [projectWork, setProjectWork] = useState<ProjectsWork>();
  const minute = Math.floor(now / 60_000);
  const hour = Math.floor(now / 3_600_000);
  useEffect(() => {
    const refresh = () => setDueRev(n => n + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  // Ändert sich an den Agenten etwas, kann sich auch an ihren Aufgaben etwas geändert haben. Das erste Eintreffen ist
  // keine Änderung: die Abfragen unten gehen beim Start zusammen mit der nach den Agenten hinaus.
  const agentsSeen = useRef({ snap: state.agents, changes: 0 });
  if (agentsSeen.current.snap !== state.agents) {
    agentsSeen.current = { snap: state.agents, changes: agentsSeen.current.changes + (agentsSeen.current.snap ? 1 : 0) };
  }
  const agentChanges = agentsSeen.current.changes;
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    const nowMs = Date.now();
    const work = client.agents<ProjectsWork>({ op: "projectsWork" }).catch(() => undefined);
    // Jede Abfrage für sich: Kommt eine nicht, steht der Rest trotzdem da, und darüber, was fehlt (Astra, 27.12.2026, E14-030).
    void Promise.all([
      client.agents<PersonalPriorities>({ op: "homePriorities", nowMs, personal: personalIssueIDs.get() }).catch(() => undefined),
      client.openTodos(todosOpen ? TODOS_OPEN_LIMIT : undefined).catch(() => undefined),
    ]).then(async ([tasks, t]) => {
      const x = await work; // alles auf einmal zeigen
      if (!live) return;
      if (x) setProjectWork((was) => reuse(was, x));
      if (tasks) {
        const result = homeDuePage(tasks.due, nowMs);
        setBriefDue((was) => reuse(was, result));
        setOpenTasks((was) => reuse(was, tasks.open));
        setPriorities((was) => reuse(was, tasks.projects));
      }
      if (t) setOpenTodos((was) => reuse(was, t));
      setWorkMissing(tasks ? (t ? undefined : "the to-dos in your pages") : t ? "all of your tasks" : "your tasks and to-dos");
    });
    return () => { live = false; };
  }, [state.ready, client, minute, state.titles, state.outline, revision, dueRev, agentChanges, todosOpen, backlog]);
  const brief = useMemo(() => morningBrief(briefDue.items, now), [briefDue, hour]); // `now` tickt sekündlich; der Überblick ändert sich höchstens stündlich

  // Termine aus den verbundenen Kalendern (der Speicher holt höchstens alle zehn Minuten neu)
  const calendar = calendarStore();
  const dav = caldavStore();
  const cal = useSyncExternalStore(calendar.subscribe, calendar.getState);
  const accounts = useSyncExternalStore(dav.subscribe, dav.getState);
  useEffect(() => { void calendar.refresh(); }, [calendar, minute]);

  const excluded = useSyncExternalStore(hiddenCalendarIDs.subscribe, hiddenCalendarIDs.get);
  const events = useMemo(() => cal.loaded && prefs.calendar
    ? cal.events.filter(e => !e.calendarID || !excluded.includes(derivedID("visible-calendar", e.calendarID))) : [], [cal.loaded, cal.events, excluded, prefs.calendar]);

  // Am Telefon gibt es keine Karte am Eingabefeld: der eigene Auftrag steht wie jeder andere in der Liste.
  const composer = useMemo((): ReturnType<typeof composerTask> => {
    if (!snap || phone) return {};
    const card = composerTask(snap.tasks, snap.runs, now, dismissed);
    // Restored questions belong in Needs you. Only a request made here owns the large view.
    return daily && card.id !== localRequest ? {} : card;
  }, [snap, now, dismissed, phone, daily, localRequest]);
  const composerView = composer.id && snap ? taskCard(snap.tasks.find((t) => t.id === composer.id)!, snap.runs, projectName) : undefined;
  // `due` nur für den Satz der Begrüßung („Due today: …“); in der Liste stehen die Zeilen aus `briefDue` selbst
  const dueToday = useMemo(() => briefDue.items.filter((d) => d.dueMs >= dayStart(Date.now()) && d.dueMs < dayStart(Date.now(), 1)), [briefDue, hour]);
  const approvals = useMemo(() => openApprovals(snap, ui.approvals), [snap, ui.approvals]);
  const model = useMemo(
    () => (snap ? homeModel({ snapshot: snap, approvals, active: ui.active, nowMs: now, frame: "week", due: dueToday, ...(composer.id ? { composerID: composer.id } : {}) }) : undefined),
    [snap, approvals, ui.active, now, composer.id, dueToday],
  );
  // Offene Benachrichtigungen (Eingang): hängen an den Einträgen mit demselben Ziel, der Rest steht als eigene Zeile
  const inbox = useMemo(() => inboxRows(snap?.notifications ?? []), [snap?.notifications]);
  // Der Auftrag am Composer meldet sich erst in der Liste, wenn seine Karte gelandet ist
  const held = useMemo(() => {
    const out = new Set<string>();
    if (!composer.id || !snap) return out;
    out.add("task:" + composer.id);
    for (const r of snap.runs) if (r.data.taskID === composer.id) out.add("run:" + r.id);
    return out;
  }, [composer.id, snap]);
  const allItems = useMemo(
    () => homeList({ nowMs: now, model, due: briefDue.items, cutDays: briefDue.cutDays, open: openTasks, todos: openTodos.items, todosTotal: openTodos.total, todosOpen, events, inbox, held, hidden, pageTitle: (id) => state.titles.get(id) }),
    [now, model, briefDue, openTasks, openTodos, todosOpen, events, inbox, held, hidden, state.titles],
  );

  const [focusDay, setFocusDay] = useState<number>();
  // An open dashboard can cross midnight. A past filter must never hide today's agenda.
  const day = showAgenda && prefs.calendar && view !== "agents" && focusDay !== undefined && focusDay >= dayStart(now) ? focusDay : undefined;
  const today = useMemo(() => {
    if (phone) return allItems;
    const all = todayList(allItems, snap?.notifications, replies.count, snoozed, now, hidden);
    return daily ? dailyNeeds(all) : all;
  }, [allItems, phone, daily, snap?.notifications, replies.count, snoozed, now, hidden]);
  const full = useMemo(() => schedule ? agendaList(today, day ?? dayStart(now), now)
    : workList(today, view, day), [today, view, day, schedule, now]);
  const [lateOpen, setLateOpen] = useState(false);
  const list = useMemo(() => phone ? full : foldOverdue(full, lateOpen), [full, phone, lateOpen]);
  // Explicit actions in the centre can open a decision or a run outside today's agenda.
  // Batch operations only cover the visible calendar rows.
  const detailItems = schedule ? today.items : full.items;
  const needsItems = today.groups.find((g) => g.id === "needs")?.items ?? [];
  // Die Tasten gehen durch alles, was dasteht: in der Tagesansicht erst durch „Needs you“, dann durch die Agenda.
  const rows = schedule ? [...needsItems, ...list.items] : list.items;

  // Erledigte Karte nach der Haltezeit pünktlich wegschicken
  const [, tick] = useState(0);
  useEffect(() => {
    if (!composer.until) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, composer.until - Date.now()) + 30);
    return () => clearTimeout(t);
  }, [composer.until]);

  const act = useCallback((f: () => Promise<unknown> | unknown, current: () => boolean = () => true) => {
    setError(undefined);
    return Promise.resolve()
      .then(f)
      .catch((e: unknown) => { if (current()) setError(e instanceof Error ? e.message : String(e)); });
  }, []);

  // F26: der Entwurf bleibt im Feld, bis die Karte geschrieben ist; scheitert es, sagt das Feld warum
  const followTarget = useRef<string | undefined>(undefined);
  const submit = async (text: string) => {
    if (!state.ready) return false;
    setError(undefined);
    const follow = followTarget.current;
    if (!follow && projectID) {
      if (!available || savingModel || isGuest()) return false;
      await delivery.send(text);
      if (homeRef.current?.isConnected && !followTarget.current && currentProject.current === projectID) onNavigate({ name: "chat", projectID });
      return true;
    }
    if (follow) {
      // Folgeauftrag an den Agenten des gewählten Laufs; der neue Lauf steht danach gewählt in der Liste.
      const next = await client.agents<{ id: string }>({ op: "followUp", id: follow, text });
      // Inzwischen woanders weitergemacht: Der neue Lauf steht in der Liste, die Auswahl bleibt.
      if (followTarget.current === follow) { setFollowRun(undefined); setWantRun(next.id); }
      return true;
    }
    if (!available || savingModel) return false;
    // Selected runs and explicit project assignments keep their own destination.
    // Without a model the existing task flow still offers setup and a retry.
    if (!projectID && aiSetting.get() && !isGuest() && rt.canConverse()) {
      if (pastedSecret(text)) throw new Error("Remove the key first, or use the main chat to store it safely.");
      const home = homeRef.current;
      await sendMainTurn(client, text);
      if (home?.isConnected && home === homeRef.current && !followTarget.current && !currentProject.current) onNavigate({ name: "chat", id: "main" });
      return true;
    }
    const submitted = await rt.submit(text, {});
    if (!phone) setLocalRequest(submitted.id);
    if (!phone) setSelectedKey(undefined);
    return true;
  };

  const [skills, setSkills] = useState<SkillRecord[]>([]);
  useEffect(() => {
    if (!state.ready || !available) return;
    let alive = true;
    void new BrainClient(client).skills().then((list) => { if (alive) setSkills((was) => reuse(was, list)); }, () => undefined);
    return () => { alive = false; };
  }, [client, state.ready, available]);
  const slashCommands = useMemo(() => homeCommands(commands ?? [], skills), [commands, skills]);

  const isRequest = (id?: string) => snap?.runs.some(r => r.id === id && r.data.kind === "request");
  const agentOf = (it: HomeItem) => {
    const run = snap?.runs.find((r) => r.id === it.runID)?.data;
    return run && runActorName(run, (id) => agentName(id, snap?.agents ?? []));
  };
  const canRemember = (n: Extract<NeedsYou, { kind: "approval" }>) => {
    const run = snap?.runs.find((r) => r.id === n.runID);
    return run?.data.approval?.callID === n.callID && canAlwaysAllow(run, n.tool, snap?.main.permissions.rules);
  };
  /** Der Fehler geht auch an die Freigabe zurück: Sonst stünde dort „Allowed“, obwohl nichts erlaubt ist. */
  const settle = async (n: Extract<NeedsYou, { kind: "approval" }>, how: ApprovalAnswer) => {
    setError(undefined);
    try {
      if (how === "always" && !canRemember(n)) throw new Error("This request has changed. Read it again before you answer.");
      await settleApproval(client, rt.agents, n, how);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); throw e; }
  };
  const approve = (n: Extract<NeedsYou, { kind: "approval" }>, how: "allow" | "always" | "no") =>
    isRequest(n.runID) ? onNavigate({ name: "notifications", request: n.runID }) : settle(n, how === "no" ? "deny" : how);

  const stopRun = (runID: string) =>
    act(() => rt.stopRun(runID));

  const saveAsPage = (card: AnsweredCard) =>
    act(async () => {
      const id = await saveAnswer(client, card);
      if (id) onOpenPage(id);
    });

  const continueInChat = (card: AnsweredCard) => act(() => continueAnswer(client, card));

  /** Handler einer Auftragskarte – am Composer und in der Vorschau einer Rückfrage dieselben. */
  const taskHandlers = (taskID: string): TaskCardHandlers => {
    const t = snap?.tasks.find((x) => x.id === taskID);
    const card = t && snap ? taskCard(t, snap.runs, projectName) : undefined;
    const prior = reviewRun(snap, t?.data.runID);
    // Wartet ein Agent dieses Auftrags auf ein Ja, führt die Karte selbst dorthin, statt nur in seine Aufzeichnung.
    const waiting = snap && detailItems.find((it) => it.needs && it.runID && snap.runs.some((r) => r.id === it.runID && r.data.taskID === taskID));
    return {
      projects: snap?.projects,
      onAnswer: (o, context) => {
        const answer = () => rt.runner.answer(taskID, o, context);
        // Eine abgewiesene Abnahme bringt ein neues Ergebnis mit: Die Karte entsteht neu, ihre eigene Meldung wäre weg.
        return context && !("resultKey" in context) ? answer() : act(answer, answerTurn(taskID));
      },
      onConfirm: () => act(() => rt.runner.confirm(taskID)),
      onFile: () => act(() => rt.runner.dismiss(taskID)), onUndo: () => act(() => rt.runner.undo(taskID)),
      onReview: waiting ? () => setSelectedKey(waiting.key) : undefined,
      retryBlocked: prior?.blocked,
      onRetry: () => act(() => rt.runner.retry(taskID)), onClose: () => dismissedCards.add(taskID),
      onOpenPage, onSaveAsPage: () => card && saveAsPage(card), onContinueInChat: () => card && continueInChat(card),
      onRaiseBudget: () => onNavigate({ name: "settings", page: "agents" }), onSetUpModel: onNavigate, modelReady: ui.ready,
      onOpenRun: (id) => onNavigate({ name: "agent", id }), onOpenProject: (id) => onNavigate({ name: "project", id }),
    };
  };

  // MARK: Auswahl, Öffnen, Erledigen
  const [selectedKey, selectKey] = useState<string>();
  // Ein Schritt aus dem Projektbaum, der nicht in der Liste steht (z. B. fertig seit Tagen), öffnet an Ort und Stelle
  const [step, setStep] = useState<MapStep>();
  // Nachfassen von Home aus (Abnahme 22.12.2026): „Follow up“ in der Vorschau eines fertigen Laufs richtet das
  // Eingabefeld auf diesen Lauf; die nächste Eingabe geht als Folgeauftrag an denselben Agenten. Jede andere Auswahl
  // hebt das wieder auf.
  const [followRun, setFollowRun] = useState<string>();
  // Der Folgeauftrag bleibt gewählt, während er von „Queued“ über „Running“ nach „Finished“ wandert (der Schlüssel
  // des Eintrags wechselt dabei), bis man selbst etwas anderes wählt.
  const [wantRun, setWantRun] = useState<string>();
  // Mehrfachauswahl (24.12.2026), Tasten wie in Library und Mail: X wählt die Zeile, ⇧X bis hierher, ⇧Klick und
  // ⇧J/K einen Bereich, ⌘/Strg-Klick einzelne Zeilen, ⌘A alle, Esc hebt auf. Gewählt wird nur, was sich erledigen
  // lässt. J/K lassen die Auswahl stehen, ein gewöhnlicher Klick hebt sie auf.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const pickAnchor = useRef<string | undefined>(undefined);
  const clearPicked = () => { pickAnchor.current = undefined; setPicked((old) => (old.size ? new Set() : old)); };
  const moveSelectedKey: typeof selectKey = (next) => { setStep(undefined); setFollowRun(undefined); setWantRun(undefined); lateStage.current = false; selectKey(next); };
  const setSelectedKey: typeof selectKey = (next) => { clearPicked(); moveSelectedKey(next); };
  // Nach J/K und Esc darf die große Fläche ein Bild später folgen (shell/LateDetail.tsx), sonst wechselt sie sofort.
  const lateStage = useRef(false);
  const [stage, setStage] = useState<StageView>(prefs.stage);
  // Eine Seite, die in der Vorschau offen ist, bleibt offen, auch wenn ihr Eintrag die Liste verlässt (z. B. weil
  // man das Kästchen in der Seite selbst abhakt): sonst schlösse sich die Seite mitten im Schreiben.
  const lastSelected = useRef<HomeItem | undefined>(undefined);
  const atKey = selectedKey ? detailItems.find((it) => it.key === selectedKey) ?? list.items.find((it) => it.key === selectedKey && it.kind === "more") : undefined;
  // Die Zeile „… more to-dos in pages“ lässt sich mit J/K erreichen, hat aber keine Vorschau: Enter klappt auf.
  const moreKey = atKey?.kind === "more" ? atKey.key : undefined;
  const inList = moreKey ? undefined : atKey;
  const selected = inList ?? (selectedKey && lastSelected.current?.key === selectedKey && lastSelected.current.kind === "due" && lastSelected.current.pageID ? lastSelected.current : undefined);
  lastSelected.current = selected;
  const pickedItems = useMemo(() => list.items.filter((it) => picked.has(it.key) && it.canDone), [list, picked]);
  const batch = pickedItems.length ? pickedItems : undefined;
  const pick = (key: string, how: "range" | "toggle" | "all") => {
    // Was links unter „Needs you“ steht, zeigt kein Kästchen und wird einzeln erledigt.
    const items = daily ? list.groups.flatMap((g) => g.id === "needs" ? [] : g.items) : list.items;
    const has = (k: string | undefined): k is string => k !== undefined && items.some((it) => it.key === k);
    if (how === "all") { setPicked(new Set(items.filter((it) => it.canDone).map((it) => it.key))); return; }
    const from = has(pickAnchor.current) ? pickAnchor.current : has(selectedKey) ? selectedKey : undefined;
    if (how === "toggle") {
      if (!items.find((it) => it.key === key)?.canDone) return;
      const next = new Set(picked);
      if (next.has(key)) next.delete(key); else next.add(key);
      if (!has(pickAnchor.current)) pickAnchor.current = key;
      setPicked(next);
      if (!has(selectedKey)) moveSelectedKey(key);
      return;
    }
    if (from === undefined) { setSelectedKey(key); return; }
    const a = items.findIndex((it) => it.key === from), b = items.findIndex((it) => it.key === key);
    if (b < 0) return;
    pickAnchor.current = from;
    setPicked(new Set(items.slice(Math.min(a, b), Math.max(a, b) + 1).filter((it) => it.canDone).map((it) => it.key)));
    moveSelectedKey(key);
  };
  const selectedTask = selected?.kind === "finished" && selected.taskID ? snap?.tasks.find(t => t.id === selected.taskID) : undefined;
  const answer = selectedTask && snap ? taskCard(selectedTask, snap.runs, projectName).answer : undefined;
  useEffect(() => {
    if (!wantRun) return;
    const it = detailItems.find(x => x.runID === wantRun);
    if (!it) return;
    if (it.key !== selectedKey) { setStep(undefined); selectKey(it.key); }
    if (it.kind === "finished") setWantRun(undefined);
  }, [wantRun, detailItems, selectedKey]);
  const selectedRun = selected?.kind === "finished" && selected.runID ? snap?.runs.find(r => r.id === selected.runID) : undefined;
  // Dieselbe Regel wie auf der Lauf-Seite: Folgeaufträge für beendete Läufe eines Agenten oder einer Routine.
  const followable = selectedRun && state.status.state !== "readonly" && isRunFinished(selectedRun.data.status)
    && (selectedRun.data.kind === "subagent" || selectedRun.data.kind === "schedule") ? selectedRun : undefined;
  const following = followable && followRun === followable.id ? followable : undefined;
  // Auch ein wartender oder laufender Lauf führt zu seiner Aufgabe (nach „Assign“ steht er gewählt in der Liste).
  const itemRun = selectedRun ?? ((selected?.kind === "running" || selected?.kind === "queued") && selected.runID ? snap?.runs.find(r => r.id === selected.runID) : undefined);
  const runTaskRow = typeof itemRun?.data.taskRowID === "string" && itemRun.data.taskRowID !== selected?.pageID ? itemRun.data.taskRowID : undefined;
  followTarget.current = following?.id;
  const currentProject = useRef(projectID);
  currentProject.current = projectID;
  const canChat = aiSetting.get() && rt.canConverse();
  const legacyDraft = !following && legacyProject === projectID;
  const draftKey = homeDraftKey(projectID, following?.id, legacyDraft, canChat);
  const sharedInput = useHomeInput(client, homeDraftKey(projectID, following?.id, false, canChat), !phone);
  const projectDelivery = projectID && !following ? delivery.composer : undefined;
  const activeProjects = sharedInput || delivery.replyModel || delivery.openCode ? snap?.projects.filter(p => p.data.status === "active") ?? [] : [];
  const turns = !sharedInput && !projectID && !following && canChat
    ? snap?.runs.filter(r => isConversationTurn(r.data) && !isRunFinished(r.data.status)) : undefined;
  const answering = turns?.find(r => r.data.status !== "queued") ?? turns?.[0];
  const startFollowUp = followable ? () => {
    flushSync(() => setFollowRun(followable.id));
    homeRef.current?.querySelector<HTMLTextAreaElement>("#home-ask")?.focus();
  } : undefined;
  const [toast, setToast] = useState<{ text: string; undo?: () => void; streak?: boolean }>();
  const closeToast = useCallback(() => setToast(undefined), []);
  // Der Rückweg steht auch in der gemeinsamen Liste (shell/pageUndo.ts): ⌘Z gilt weiter, wenn der Hinweis weg ist.
  const streak = useRef<Streak | undefined>(undefined);
  const say = useCallback((text: string, undo?: () => Promise<unknown>, redo?: () => Promise<unknown>) => {
    const back = undo && offerUndo(undefined, () => { setToast(undefined); return undo(); }, { label: text, redo });
    // Ein neuer Hinweis: Was davor noch erledigt wird, meldet sich nicht mehr an seiner Stelle (Astra, 27.12.2026, E14-016).
    streak.current = undefined;
    setToast({ text, ...(back ? { undo: back } : {}) });
  }, []);

  const notificationRoute = (it: HomeItem) => targetRoute(inbox.find(row => row.ids.some(id => it.inboxIDs?.includes(id)))?.head.target);
  const eventBusy = useRef(false);
  const meetingNotes = (it: HomeItem) => {
    const event = it.event;
    if (!event || eventBusy.current || state.status.state === "readonly") return;
    eventBusy.current = true;
    act(async () => {
      try {
        const notes = await client.calls<{ id: string } | undefined>({ op: "eventNotes", eventID: event.id, startMs: event.startMs, title: event.title });
        if (notes) onNavigate({ name: "call", id: notes.id });
        else setError("These meeting notes are in Trash. Restore them to open them again.");
      } finally { eventBusy.current = false; }
    });
  };
  const open = (it: HomeItem) => {
    if (it.key === MAIL_REVIEW) { replies.review(); return; }
    if (it.key === MORE_LATE) { setLateOpen((v) => !v); return; }
    if (it.kind === "more") { setTodosOpen((v) => !v); return; }
    if (it.event) { onNavigate({ name: "calendar", event: it.event.id }); return; }
    if (it.kind === "approval" && isRequest(it.runID)) onNavigate({ name: "notifications", request: it.runID });
    else if (it.pageID) onOpenPage(it.pageID);
    else if (it.runID) onNavigate({ name: "agent", id: it.runID });
    else if (it.kind === "notification") {
      const destination = notificationRoute(it);
      if (destination) onNavigate(destination);
      else {
        flushSync(() => setSelectedKey(it.key));
        homeRef.current?.querySelector<HTMLElement>(".home-preview h2")?.focus();
      }
    } else {
      // Fragen und Antworten ohne eigene Seite öffnen am Inhalt. Kein Enter auf der Liste bestätigt eine Aktion.
      flushSync(() => setSelectedKey(it.key));
      const preview = homeRef.current?.querySelector<HTMLElement>(".home-preview");
      const target = preview?.querySelector<HTMLElement>('[data-testid="home-task-answer"], .task-actions button:not(:disabled)');
      (target ?? preview?.querySelector<HTMLElement>("h2"))?.focus();
    }
  };

  // Erledigen, einzeln oder mehrere auf einmal. Was kurz nacheinander erledigt wird (Auswahl, „e“ gedrückt halten),
  // gehört zu einer Folge mit einer Meldung und einem Undo für alles (24.12.2026).
  const doneMany = (items: readonly HomeItem[]) => {
    // schon Erledigtes zählt nicht noch einmal (Tastenwiederholung kann schneller sein als das nächste Bild)
    const todo = items.filter((it) => it.canDone && !doneItems.get().has(it.key));
    if (!todo.length) return;
    const running = keys.current.toast?.streak ? streak.current : undefined;
    const s: Streak = running ?? { items: [], work: Promise.resolve() };
    streak.current = s;
    const gone = new Set(todo.map((it) => it.key));
    const at = rows.findIndex((it) => it.key === todo[todo.length - 1]!.key);
    const left = rows.filter((it) => !gone.has(it.key));
    const next = (at < 0 ? undefined : rows.slice(at + 1).find((it) => !gone.has(it.key)) ?? left[left.length - 1])?.key;
    setSelectedKey((cur) => (cur !== undefined && gone.has(cur) ? next : cur));
    const forget = async (entries: readonly Settled[]) => {
      for (const { it } of entries) doneItems.remove(it.key);
      const ids = entries.flatMap(({ it }) => it.inboxIDs ?? []);
      if (ids.length) await client.agents({ op: "inboxUndo", ids });
    };
    const settle = async (entries: readonly Settled[], before: Promise<unknown>) => {
      // sofort aus der Liste (lokal zuerst), dann in der Datenbank abhaken; kennt sie keinen Erledigt-Wert, bleibt es dabei.
      // „e“ räumt auch die Benachrichtigungen des Eintrags aus dem Eingang; Undo holt sie zurück.
      for (const { it } of entries) if (it.kind !== "notification") doneItems.add(it.key);
      const ids = entries.flatMap(({ it }) => it.inboxIDs ?? []);
      const inbox = ids.length ? client.agents({ op: "inboxDone", ids }) : Promise.resolve();
      inbox.catch(() => undefined);
      await before;
      // Ein Kästchen aus einer Seite (BSD-686) wird in seiner Seite abgehakt. Der Reihe nach, jedes mit seinem Undo-Schritt.
      const rows = entries.filter(({ it }) => it.kind === "due" && it.pageID);
      for (const [i, d] of rows.entries()) {
        const box = d.it.due?.todoID;
        const row = d.it.pageID!;
        try {
          const r = await client.command<{ ok: boolean; step?: string }>({ op: "undoable", command: box ? { op: "completeTodo", blockID: box } : { op: "completeDue", rowID: row } });
          d.step = r.step;
          d.way = !!r.step;
          // Ohne Schritt: es gab nichts zu ändern, oder ein älteres Based-Fenster führt den Store und kennt den Befehl nicht.
          d.marked = r.ok && (!!r.step || await (box ? client.completeTodo(box) : client.completeDue(row)));
        } catch (error) {
          const failed = new Set(rows.slice(i));
          s.items = s.items.filter((x) => !failed.has(x));
          void forget([...failed]).catch(() => undefined);
          throw error;
        }
      }
      // Eine Benachrichtigung ist nur erledigt, wenn der Eingang es bestätigt; sonst bliebe „Done“ mit einem Undo ohne Wirkung (Astra, E14-017).
      try { await inbox; } catch (error) {
        s.items = s.items.filter((x) => x.it.kind !== "notification" || !entries.includes(x));
        throw error;
      }
    };
    const back = async () => {
      if (streak.current === s) streak.current = undefined;
      await s.work;
      for (const d of [...s.items].reverse()) if (d.step) { await client.command({ op: "undoStep", step: d.step }); d.step = undefined; }
      await forget(s.items);
      setDueRev((n) => n + 1);
      // Ein älteres Based-Fenster hat abgehakt, ohne einen Rückweg zu nennen: das sagen, statt still nichts zu tun (Astra, E14-015).
      const stuck = s.items.filter((d) => d.marked && !d.way);
      if (stuck.length) setError(`${stuck.length === 1 ? `“${stuck[0]!.it.title}” stays` : `${stuck.length} items stay`} done. Another Based window is out of date. Reload it, then change ${stuck.length === 1 ? "it" : "them"} in ${stuck.length === 1 ? "its page" : "their pages"}.`);
    };
    const again = async () => { await settle(s.items, s.work); setDueRev((n) => n + 1); };
    // Ein Schritt für die ganze Folge, sofort angemeldet: ⌘Z direkt danach geht nicht verloren (shell/pageUndo.ts).
    s.undo ??= offerUndo(undefined, () => { setToast(undefined); return back(); }, { label: "Marked done", redo: again, valid: () => s.items.length > 0 });
    const show = (settled: boolean) => {
      const one = s.items[0]!;
      setToast({ text: s.items.length > 1 ? `${s.items.length} marked done` : one.it.kind === "event" ? "Hidden from Home" : one.it.kind === "due" && one.it.pageID && (one.marked || !settled) ? "Marked done" : "Done", streak: true, undo: () => void s.undo?.() });
    };
    const entries: Settled[] = todo.map((it) => ({ it }));
    s.items = [...s.items, ...entries];
    show(false);
    const work = settle(entries, s.work);
    s.work = work.catch(() => undefined);
    act(() => work.finally(() => {
      setDueRev((n) => n + 1);
      if (streak.current !== s) return;
      if (s.items.length) show(true); else { streak.current = undefined; setToast(undefined); }
    }));
  };
  const done = (it: HomeItem) => doneMany([it]);

  // BSD-686: aus einem Kästchen eine Aufgabe machen. Sie steht danach unter „No date“ und im Bereich Tasks.
  const todoToTask = (it: HomeItem) => {
    const todo = it.due?.todoID;
    if (!todo) return;
    let step: string | undefined;
    const make = async () => {
      const r = await client.command<{ value?: string; step?: string }>({ op: "undoable", command: { op: "todoToTask", blockID: todo } });
      step = r.step;
      const rowID = r.value ?? await client.todoToTask(todo);
      setDueRev((n) => n + 1);
      setSelectedKey("open:" + rowID);
    };
    act(async () => {
      await make();
      say("Task created", step ? async () => { await client.command({ op: "undoStep", step: step! }); setDueRev((n) => n + 1); } : undefined, make);
    });
  };

  const dismissQuestion = (it: HomeItem) => {
    const key = questionKey(it);
    if (!key || phone) return;
    const hide = async () => {
      setSelectedKey(selectionAfterDone(rows, it.key));
      doneItems.add(key);
    };
    void hide();
    say("Hidden from Home. The question is still open.", async () => {
      doneItems.remove(key);
      setSelectedKey(it.key);
    }, hide);
  };
  const snooze = (it: HomeItem) => {
    const key = questionKey(it) ?? (it.canDone ? it.key : undefined);
    if (phone || !key) return;
    setSelectedKey(selectionAfterDone(rows, it.key));
    const until = Date.now() + 3_600_000;
    const hide = async () => updateSnoozed(current => setSnoozed(current, key, until));
    void hide();
    say("Snoozed for 1 hour", async () => {
      updateSnoozed(current => setSnoozed(current, key));
      setSelectedKey(it.key);
    }, hide);
  };

  // Ausgewählt heißt gelesen
  const unseenIDs = selected?.unseen ? selected.inboxIDs : undefined;
  useEffect(() => {
    if (unseenIDs?.length) void client.agents({ op: "inboxSeen", ids: unseenIDs }).catch(() => undefined);
  }, [client, unseenIDs?.join(",")]);

  const [retrying, setRetrying] = useState<string>();
  const runReview = reviewRun(snap, selected?.runID);
  const sourceTask = selectedTask ?? snap?.tasks.find(t => t.id === selected?.taskID || (!!selected?.runID && t.data.runID === selected.runID));
  const retryOf = (review: ReturnType<typeof reviewRun>) => !phone && state.status.state !== "readonly" && review?.retry ? () => {
    if (retrying) return;
    setRetrying(review.id);
    act(async () => {
      try { await client.agents({ op: "retryRun", id: review.id, attempt: review.attempt }); }
      finally { setRetrying(undefined); }
    });
  } : undefined;
  const lacksModel = (runID: string | undefined) => failedWithoutModel(reviewRun(snap, runID)?.reason);
  const stillNoModel = useStillNoModel(!ui.ready && (lacksModel(selected?.runID) || needsItems.some((it) => lacksModel(it.runID))));
  const setupOf = (runID: string | undefined) => stillNoModel && lacksModel(runID) ? () => onNavigate({ name: "settings", page: "agents" }) : undefined;
  const retryRun = retryOf(runReview), setUpModel = retryRun && setupOf(selected?.runID);
  const retry = setUpModel ? undefined : retryRun;
  // BSD-678: ein GitHub-Issue steht auch als Aufgabe im Tracker (abgeleitete Kennung); die Vorschau öffnet sie.
  const gh = sourceTask?.data.githubIssue;
  const issueRowID = gh && sourceTask?.data.projectID ? githubIssueRowID(sourceTask.data.projectID, gh.repo, gh.number) : undefined;
  const issueRow = issueRowID && state.titles.has(issueRowID) ? issueRowID : undefined;
  // MARK: Zuweisen in der Vorschau (Abnahme B4, 22.12.2026). Derselbe Weg wie „Assign task“ und das Feld „Assignee“
  // im Bereich Tasks (`delegate` → assignTask): der Agent steht danach im Feld der Aufgabe, der Lauf zeigt auf sie.
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const assignRow = !phone && ai && snap && state.status.state !== "readonly" && !isGuest()
    ? (selected?.kind === "due" && !selected.due?.todoID ? selected.pageID : runTaskRow) : undefined;
  const [assignInfo, setAssignInfo] = useState<{ rowID: string } & TaskAssignees>();
  const [assignRev, setAssignRev] = useState(0);
  useEffect(() => {
    if (!assignRow) return;
    let live = true;
    client.agents<TaskAssignees>({ op: "taskAssignees", rowID: assignRow }).then((info) => { if (live) setAssignInfo({ rowID: assignRow, ...info }); }, () => undefined);
    return () => { live = false; };
  }, [client, assignRow, assignRev, dueRev, snap?.runs]);
  const assignTo = (rowID: string, value: string, name: string) => act(async () => {
    const at = selectedKey;
    const ref = personRef(value);
    if (!ref) return;
    const to = ref.kind === "agent" ? { agentID: ref.id } : { squadID: ref.id };
    const result = await assignTaskTo(client, rowID, to);
    setAssignRev((n) => n + 1);
    setDueRev((n) => n + 1);
    // Der Lauf steht gewählt in der Liste, während er von „Queued“ über „Running“ nach „Finished“ wandert.
    // Nur, solange niemand etwas anderes gewählt hat: Getipptes ginge sonst an den falschen Auftrag (Astra, 27.12.2026, E14-003).
    if (keys.current.selectedKey === at && !followTarget.current) { setStep(undefined); setWantRun(result.run.id); }
    if (result.status === "duplicate") { say(`Already assigned to ${name}`); return; }
    const steps = assignSteps(client, result, to);
    const reload = () => { setAssignRev((n) => n + 1); setDueRev((n) => n + 1); };
    say(`Assigned to ${name}`, () => steps.undo().then(reload), () => steps.redo().then(reload));
  });
  const unassign = async (rowID: string) => {
    await unassignTask(client, rowID);
    setAssignRev((n) => n + 1);
    setDueRev((n) => n + 1);
  };
  const assignOptions = useMemo(() => assignables(snap), [snap]);
  const assign: PreviewAssign | undefined = assignRow && assignInfo?.rowID === assignRow && (assignInfo.assignable || assignInfo.assignees.length) && assignOptions.length ? (() => {
    const name = (v: string) => assignOptions.find((o) => o.value === v)?.name ?? (personRef(v)?.kind === "squad" ? "Squad" : "Agent");
    const runs = (snap?.runs ?? []).filter((r) => r.data.taskRowID === assignRow && typeof r.data.assignee === "string" && assignInfo.assignees.includes(r.data.assignee));
    const run = runs.find((r) => !isRunFinished(r.data.status)) ?? runs[runs.length - 1];
    return {
      assigned: assignInfo.assignees.map(name), status: run ? statusLabel(run.data.status) : undefined,
      options: assignInfo.assignable ? assignOptions.map((o) => ({ ...o, assigned: assignInfo.assignees.includes(o.value) })) : [],
      onAssign: (value) => assignTo(assignRow, value, name(value)), onUnassign: () => act(async () => { await unassign(assignRow); say("Unassigned"); }),
    };
  })() : undefined;
  const openAssign = assign ? () => homeRef.current?.querySelector<HTMLButtonElement>('[data-testid="home-preview-assign"] button:not(:disabled)')?.click() : undefined;
  const extendPick = (delta: 1 | -1) => {
    const to = selectedKey === undefined ? undefined : moveSelection(list.items, selectedKey, delta);
    if (to === undefined) return false;
    pick(to, "range");
    return true;
  };
  const keys = useRef({ list, rows, selectedKey, selected, moreKey, open, done, doneMany, batch, picked, pick, moveSelectedKey, extendPick, clearPicked, approve, toast, snooze, retry, canCapture, phone, step, startFollowUp, openAssign, sharedInput });
  keys.current = { list, rows, selectedKey, selected, moreKey, open, done, doneMany, batch, picked, pick, moveSelectedKey, extendPick, clearPicked, approve, toast, snooze, retry, canCapture, phone, step, startFollowUp, openAssign, sharedInput };
  const homeRef = useRef<HTMLDivElement>(null);
  // Die Rollbalken der Spalten erscheinen, solange gerollt wird (overview.css).
  const rolling = useRef(new Map<HTMLElement, number>());
  const markRolling = (el: EventTarget) => {
    if (phone || !(el instanceof HTMLElement)) return;
    el.dataset.rolling = "";
    window.clearTimeout(rolling.current.get(el));
    rolling.current.set(el, window.setTimeout(() => { delete el.dataset.rolling; rolling.current.delete(el); }, 900));
  };
  // Das Feld liegt über der Spalte und wächst mit dem Text: so weit lässt sich die Spalte darunter hervorrollen (overview.css).
  const bottomRef = useCallback((el: HTMLDivElement | null) => {
    if (!el || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => homeRef.current?.style.setProperty("--home-dock-height", `${el.offsetHeight}px`));
    });
    observer.observe(el);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, []);
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  const recorded = useRef(false);
  const canVisit = state.ready && !!snap && paneActive && !isGuest();
  useEffect(() => {
    if (!canVisit) {
      recorded.current = false;
      return;
    }
    const visit = () => {
      if (document.hidden) {
        recorded.current = false;
        return;
      }
      if (recorded.current) return;
      recorded.current = true;
      const now = Date.now();
      setSince(homeVisit.previous(now));
      homeVisit.record(now);
    };
    visit();
    document.addEventListener("visibilitychange", visit);
    return () => document.removeEventListener("visibilitychange", visit);
  }, [canVisit]);
  // Verschwindet die Stelle, an der man gerade war (beantwortete Freigabe, geschlossene Vorschau), bekommt die Liste den
  // Fokus. Sonst holt ihn die Auffangstelle der Hülle ins Eingabefeld zurück, und das nächste Y schreibt nur ein „y“.
  const at = useRef<Element | null>(null);
  const mark = (target: EventTarget) => { at.current = target instanceof Element && !target.closest(".home-dock") ? target.closest("button, a, [tabindex]") : null; };
  useLayoutEffect(() => {
    if (phone || !at.current || at.current.isConnected) return;
    at.current = null;
    if (document.activeElement === document.body) homeRef.current?.querySelector<HTMLElement>(".home-list")?.focus({ preventScroll: true });
  });
  // `:focus-within` als Attribut: im CSS dieser Regel (overview.css) kostete es in Safari bei jedem Fokuswechsel der App.
  const dockRef = useRef<HTMLDivElement>(null);
  const markDock = () => { const el = dockRef.current; el?.toggleAttribute("data-focus", el.contains(document.activeElement)); };
  useLayoutEffect(markDock);
  const closePreview = () => {
    const home = homeRef.current;
    flushSync(() => { setSelectedKey(undefined); lateStage.current = !!home?.querySelector(".home-list"); });
    const origin = home?.querySelector<HTMLElement>(".home-list, .phone-today button") ?? home?.querySelector<HTMLElement>(".based-switcher button");
    origin?.focus();
  };
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      // Esc im Composer gibt die Tasten an die Liste zurück
      if (e.key === "Escape" && !e.defaultPrevented && e.target instanceof HTMLElement && e.target.id === "home-ask") {
        e.target.blur();
        homeRef.current?.querySelector<HTMLElement>("[role=listbox]")?.focus({ preventScroll: true });
        return;
      }
      const k = keys.current;
      // ⌥Enter: daneben öffnen (geteilte Ansicht)
      if (e.key === "Enter" && e.altKey && !e.metaKey && !e.ctrlKey && !e.defaultPrevented && k.selected && !(e.target instanceof Element && e.target.closest("input, textarea, [contenteditable=true], [role=menu], [role=dialog]"))) {
        e.preventDefault();
        asSplit(() => k.open(k.selected!));
        return;
      }
      // ⌘A in der Liste: alles wählen, was sich erledigen lässt
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a" && !e.defaultPrevented && !k.phone
        && e.target instanceof Element && e.target.closest(".home-list") && k.list.items.some((it) => it.canDone)) {
        e.preventDefault();
        k.pick("", "all");
        return;
      }
      // mitten in einer Tastenfolge der Hülle (g …, s …) gehört die nächste Taste ihr
      if (keysBlocked(e) || document.documentElement.dataset.chord) return;
      const t = e.target instanceof Element ? e.target : null;
      // Pfeile und Enter gehören einem fokussierten Knopf; in der Liste oder ohne Fokus steuern sie die Auswahl
      const free = idleFocus(t) || !!t?.closest("[role=listbox]");
      // Buchstaben, die an einem Knopf der Vorschau stehen (A, R, F), gelten überall, wo niemand schreibt und
      // nichts eigene Tasten hat – auch auf einem Knopf, im Kopf der Fläche oder in der Leiste (shell/idleFocus.ts).
      const anywhere = areaKeysApply(t);
      const move = e.key === "j" || (free && e.key === "ArrowDown") ? 1 : e.key === "k" || (free && e.key === "ArrowUp") ? -1 : 0;
      // Shift+J/K bzw. Shift+Pfeil: Auswahl bis zur nächsten Zeile erweitern
      const extend = e.shiftKey && (e.key === "J" || (free && e.key === "ArrowDown")) ? 1 : e.shiftKey && (e.key === "K" || (free && e.key === "ArrowUp")) ? -1 : 0;
      if (extend) {
        if (k.extendPick(extend)) e.preventDefault();
      } else if (k.batch && e.key === "e" && !e.repeat) {
        e.preventDefault();
        k.doneMany(k.batch);
      } else if (k.picked.size && e.key === "Escape") {
        e.preventDefault();
        k.clearPicked();
      } else if (e.key.toLowerCase() === "x" && k.selected && !k.phone && !e.repeat) {
        e.preventDefault();
        k.pick(k.selected.key, e.shiftKey ? "range" : "toggle");
      } else if (e.key === "q" && k.canCapture && !e.repeat) {
        e.preventDefault();
        flushSync(() => setCapture(true));
      } else if (e.key === "r" && k.retry && anywhere && !e.repeat) {
        e.preventDefault();
        k.retry();
      } else if (e.key === "f" && k.startFollowUp && anywhere && !e.repeat) {
        e.preventDefault();
        k.startFollowUp();
      } else if (e.key === "h" && !k.phone && k.selected && (k.selected.canDone || questionKey(k.selected)) && !e.repeat) {
        e.preventDefault();
        k.snooze(k.selected);
      } else if (e.key === "Enter" && !k.selected && t?.closest('[data-testid="home-review-replies"][role="option"]')) {
        e.preventDefault();
        const mail = k.list.items.find(it => it.key === MAIL_REVIEW);
        if (mail) {
          t.closest<HTMLElement>(".home-list")?.focus({ preventScroll: true });
          k.open(mail);
        }
      } else if (move) {
        const cursor = t?.matches(".home-list") ? t.querySelector<HTMLElement>("[data-cursor]")?.dataset.key : undefined;
        const from = k.selected?.key ?? k.moreKey;
        const next = from ? moveSelection(k.rows, from, move)
          : cursor ?? moveSelection(k.rows, undefined, move);
        if (next === undefined) return;
        e.preventDefault();
        k.moveSelectedKey(next);
        lateStage.current = !k.phone;
      } else if (e.key === "e" && k.selected?.canDone) {
        // „e“ gedrückt halten erledigt der Reihe nach (24.12.2026); die Folge hat ein gemeinsames Undo
        e.preventDefault();
        k.done(k.selected);
      } else if (e.key === "Enter" && free && k.moreKey) {
        e.preventDefault();
        k.open(k.list.items.find((it) => it.key === k.moreKey)!);
      } else if (e.key === "Enter" && free && (k.selected || (!k.phone && t?.matches(".home-list") && k.list.items.length))) {
        e.preventDefault();
        const item = k.selected ?? k.list.items.find(it => it.key === t?.querySelector<HTMLElement>("[data-cursor]")?.dataset.key);
        if (item) k.open(item);
      } else if (free && (e.key === "Home" || e.key === "End") && k.rows.length) {
        e.preventDefault();
        setSelectedKey(k.rows[e.key === "Home" ? 0 : k.rows.length - 1]!.key);
      } else if (e.key === ASSIGN_KEY.toLowerCase() && k.openAssign && anywhere && !e.repeat) {
        e.preventDefault();
        k.openAssign();
      } else if (e.key === "z" && k.toast?.undo) {
        e.preventDefault();
        k.toast.undo();
        setToast(undefined);
      } else if (e.key === "i") {
        // zum Composer: mit Auswahl erst die Vorschau schließen, dann steht er rechts
        e.preventDefault();
        flushSync(() => setSelectedKey(undefined));
        if (k.phone) { openPhoneAsk(); return; }
        const field = keys.current.sharedInput ?? homeRef.current?.querySelector<HTMLTextAreaElement>("#home-ask");
        field?.focus();
        field?.closest(".composer")?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Escape" && (k.selectedKey !== undefined || k.step)) {
        e.preventDefault();
        closePreview();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paneActive]);

  const needs = needsItems.length;
  // Antwort direkt in der Zeile; ein Fehler steht am Eingabefeld und lässt die Zeile stehen.
  const answerApproval = async (it: HomeItem, allow: boolean) => {
    if (it.needs?.kind === "approval") await settle(it.needs, allow ? "allow" : "deny");
  };
  const summary = homeListSummary(today);
  // Only the list knows about mail and unfiled ideas. Do not repeat a narrower count in the agent update.
  const agentOnly = model && needs !== model.needsYou.length;
  const segments = model && (!agentOnly || model.done.length || model.running.length || model.queued?.length || model.planned.length)
    ? greetingSentence(agentOnly ? { ...model, needsYou: [] } : model, now, titleOf) : [];
  const empty = list.items.length === 0;
  // Ein Tag ohne Einträge: frei, oder der Kalender lädt, fehlt oder ist ausgefallen (#707).
  const freeDay = empty && !loadError && (schedule || day !== undefined);
  const limited = (since !== undefined && now - since >= HOME_FINISHED_MS)
    || allItems.items.filter(it => it.kind === "finished").length >= HOME_FINISHED_MAX;
  const request = selected?.needs?.kind === "approval" ? selected.needs : undefined;
  const pending = request && ui.approvals.find((a) => a.runID === request.runID && a.callID === request.callID);

  const showAllWork = () => { setAllWork(true); setFocusDay(undefined); setSelectedKey(undefined); };
  const agenda = prefs.calendar && <HomeAgenda lastMeeting={prefs.lastMeeting} events={events} client={client} state={state} onNavigate={onNavigate} now={now} all={daily ? today : allItems} day={day} desktop={daily} allWork={allWork}
          onAllWork={showAllWork}
          onDay={(value) => { if (!daily && prefs.view === "agents") showEvents(true); setAllWork(false); setFocusDay(value); setSelectedKey(undefined); }} />;
  const hints = [
    { keys: "J / K", label: "move" }, { keys: "Enter", label: "open" },
    ...(request && !isRequest(request.runID) ? [{ keys: ACTION_KEYS.allow, label: "allow" }, { keys: ACTION_KEYS.deny, label: "deny" }] : []),
    ...(retry ? [{ keys: "R", label: "retry" }] : []),
    ...(batch ? [{ keys: ACTION_KEYS.done, label: "done" }, { keys: "Esc", label: "clear" }] : selected?.canDone ? [{ keys: ACTION_KEYS.done, label: "done" }, { keys: "H", label: "snooze 1h" }, { keys: ACTION_KEYS.select, label: "select" }] : []),
    ...(startFollowUp ? [{ keys: "F", label: "follow up" }] : []),
    ...(assign ? [{ keys: ASSIGN_KEY, label: "assign" }] : []),
    ...(toast?.undo ? [{ keys: "Z", label: "undo" }] : []), { keys: "I", label: "ask" },
  ];
  const sentence = prefs.briefing && <p data-testid="home-sentence" className="home-sentence sr-only">
                {segments.map((s, i) => (s.marker ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
                {!snap ? <span>{state.ready ? "Loading what Based is doing…" : "Opening your workspace…"}</span> : null}
              </p>;
  const openLayout = () => { showEvents(false); setFocusDay(undefined); customize(true); };
  const openHistory = () => setHistoryStart(Math.min(since ?? now, now - HOME_FINISHED_MS));
  // Wie in jedem Bereich: ein Knopf mit Text, der Rest unter „More“ in der Kopfzeile (docs/design/elements.md).
  const hiddenQuestions = allItems.items.map(questionKey).filter((key): key is string => !!key && hidden.has(key));
  const headActions = phone ? null : <AreaActions main={canCapture ? { label: "New idea", keys: "Q", onClick: () => setCapture(true) } : undefined}
    more={[
      ...(prefs.briefing ? [{ label: "Print briefing…", onSelect: () => setBriefOpen((n) => n + 1) }] : []),
      // Elija 24.12.2026: Auf die Begrüßung folgt, was einen braucht. Älteres Fertiges steht hier statt im Kopf.
      { label: "Completed work…", onSelect: openHistory },
      { label: daily ? "Use classic Home" : "Use Daily Home",
        onSelect: () => { setSelectedKey(undefined); setAllWork(false); setFocusDay(undefined); chooseHome(daily ? "classic" : "daily"); } },
      ...(hiddenQuestions.length ? [{ label: "Restore hidden questions", onSelect: () => hiddenQuestions.forEach(doneItems.remove) }] : []),
      { label: "Customize this page…", onSelect: openLayout },
      // Elija 24.12.2026: Home dort wählen, wo man es sucht – im Menü oben rechts, aus allen Seiten.
      ...(isGuest() ? [] : [{ label: "Choose Home page…", onSelect: () => setPickingHome(true) }]),
    ]} />;
  const briefExport = prefs.briefing && <HomeBriefExport request={briefOpen} waitingReplies={replies.count} list={allItems} {...(snap ? { snap } : {})} nowMs={now} capped={briefDue.cutDays.length > 0} />;
  const overlays = <>
    {historyStart !== undefined && <FinishedHistory client={client} sinceMs={historyStart} onClose={() => setHistoryStart(undefined)}
      onOpen={item => { setHistoryStart(undefined); open(item); }} />}
    {replies.action}
  </>;
  const briefing = prefs.briefing && canChat && snap && !isGuest() && <DailyBriefLink runs={snap.runs} nowMs={now} onNavigate={onNavigate} />;
  // Die Tagesansicht beginnt mit dem Ersten, das zu tun ist: „Home“ steht schon in der Kopfzeile.
  const greet = daily ? <header className="home-greet">
    <h1 className="sr-only">Home</h1>
    <MailStatus now={now} onNavigate={onNavigate} />
    {briefExport}{overlays}
  </header> : (
        <header className="home-greet" aria-label="Greeting">
          <div className="home-title">
            <h1 className="t-greeting">{greetingWord(now)}.</h1>
            {briefExport}
          </div>
          <span className="t-meta home-date"><span data-testid="home-date">{brief.date}</span>{(replies.count || limited) && !allItems.items.length && !composerView ? null
            : <span className={prefs.briefing && segments.length ? "sr-only" : undefined}> · <span data-testid="home-summary">{composerView && !list.items.length ? composerView.head : summary}</span></span>}</span>
          {sentence}
          {briefing}
          {limited && <BasedLinkRow label="Older results" meta="Inbox"
            icon={<Icon name="inbox" size={16} />} testID="home-history" onClick={() => onNavigate({ name: "notifications" })} />}
          {overlays}
        </header>
  );
  const quickActions = (
                <div className="home-notes-row">
                  <BasedButton label="New page" icon={<Icon name="plus" size={16} />} onClick={onNewPage} />
                  {onNewDatabase ? <BasedButton label="New database" icon={<Icon name="database" size={16} />} onClick={onNewDatabase} /> : null}
                  {onImport ? <BasedButton label="Import from Notion" variant="ghost" icon={<Icon name="library" size={16} />} onClick={onImport} /> : null}
                  {onQuickFind ? (
                    <span className="home-search">
                      <BasedButton label="Search" variant="ghost" icon={<Icon name="search" size={16} />} onClick={onQuickFind} />
                    </span>
                  ) : null}
                </div>
  );
  // „Jump back in“ wie am iPhone (Elija, 25. 12. 2026: „Es soll halt stimmig sein“): zuletzt Geöffnetes mit der Farbe der Seite.
  // Im leeren Workspace steht hier der Schnellstart (Elija 24.12.2026).
  const recentCards = <section className="home-jump" aria-label={resume ? "Jump back in" : "Start here"} data-testid="home-notes">
    <header className="home-section-head"><h2 className="t-heading">{resume ? "Jump back in" : "Start here"}</h2></header>
    {recent.length ? <div className="based-jump-row" data-testid="home-recent">{recent.map((r) => <BasedJumpCard key={r.id} tone={pageTone(r.id)} title={r.title}
      icon={<IconView icon={r.icon} fallback={<PageTile database={r.kind === "database"} />} />} end={ago(recentList.find((e) => e.id === r.id)?.at ?? now, now)} onClick={() => onOpenPage(r.id)} />)}</div> : null}
    {resume ? null : quickActions}
  </section>;
  // Eine Anfrage steht als Ablauf in ihrem Projekt, solange sie offen ist oder ihre Agenten daran arbeiten.
  const handed = useMemo(() => {
    const newest = snap && !composer.id ? [...snap.tasks].sort((a, b) => b.data.createdAt - a.data.createdAt)[0] : undefined;
    if (!newest || dismissed.has(newest.id) || !snap!.runs.some((r) => r.data.taskID === newest.id && (r.data.status === "running" || r.data.status === "queued"))) return undefined;
    const card = taskCard(newest, snap!.runs, projectName);
    return card.phase === "handedOff" ? card : undefined;
  }, [snap, composer.id, dismissed]);
  const requested = composerView ?? (daily && handed?.id !== localRequest ? undefined : handed);
  // Wer der Anfrage zusieht, sieht auch ihr Ergebnis: ist sie fertig, geht an derselben Stelle ihr Eintrag auf.
  const watched = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (daily && watched.current !== localRequest && !requested) { watched.current = undefined; return; }
    if (requested) { watched.current = requested.id; return; }
    const id = watched.current;
    if (!id || phone) return;
    if (dismissed.has(id)) { watched.current = undefined; return; }
    const settled = snap?.tasks.find((t) => t.id === id)?.data.state !== "delegated";
    const item = detailItems.find((it) => it.taskID === id && (it.kind === "question" || it.kind === "approval" || (settled && it.kind === "finished")));
    if (!item) return;
    watched.current = undefined;
    if (!selectedKey && !step) selectKey(item.key);
  }, [requested?.id, detailItems, phone, daily, localRequest]);
  const openStep = (next: MapStep) => {
    // Eine Aufgabe ohne Lauf: ihre Zeile in der Liste zeigt die Vorschau (abhaken, „Open task“); sonst öffnet sie sich selbst.
    if (next.rowID && !next.runID) {
      const row = detailItems.find((it) => it.due?.rowID === next.rowID);
      if (row) setSelectedKey(row.key);
      else onOpenPage(next.rowID);
      return;
    }
    const item = detailItems.find((it) => (next.runID && it.runID === next.runID) || (next.taskID && it.taskID === next.taskID));
    // Wartet er auf dich, zeigt die Vorschau die Entscheidung; sonst steht dort, wer wann was getan hat.
    if (item && (next.state === "needs" || !next.runID)) setSelectedKey(item.key);
    // Elija 24.12.2026: ein fertiger Schritt ersetzt nicht mehr die Übersicht, er öffnet seinen Lauf (Zurück führt hierher).
    else if (next.runID) onNavigate({ name: "agent", id: next.runID });
    else onNavigate({ name: "notifications" });
  };
  const requestWork = useMemo(() => requested && snap
    ? projectMap({ ...snap, tasks: [], runs: snap.runs.filter((r) => r.data.taskID === requested.id) }, now).flatMap((p) => p.steps) : [], [snap, minute, requested?.id]);
  // Zurück schließt zuerst, was auf Home darüber liegt, und verlässt Home erst danach.
  useBackStep(!!selected || !!step, () => setSelectedKey(undefined));
  const requestCard = requested && <RequestView card={requested} asked={requestAsked(snap!, requested.id)} work={requestWork} projectName={projectName}
    testID={composerView ? "home-task-card" : "home-request"} {...taskHandlers(requested.id)} />;
  // Elija 24.12.2026: Die Anfrage ist kein Reiter der Projekte. Sie steht als eigener Abschnitt über ihnen.
  const askAbout = (id: string) => { flushSync(() => setProject(id)); (keys.current.sharedInput ?? homeRef.current?.querySelector<HTMLElement>("#home-ask"))?.focus(); };
  const projects = prefs.projects && snap ?
    <WorkStage client={client} snap={snap} work={projectWork} now={now} writable={state.status.state !== "readonly"} view={stage} omit={requested?.id} focus={available ? projectID : ""}
      onFocus={askAbout} onNavigate={onNavigate} onStep={openStep} /> : null;
  // Rechts steht nur, was die Fläche links nicht schon zeigt; ist so ein Eintrag gewählt, zeigt die Liste seine Gruppe.
  const elsewhere = phone ? undefined : new Set(["needs",
    ...(projects && !requested && view === "all" ? ["running", "queued"].filter((id) => id !== selected?.group) : [])]);
  // Ohne die Projektfläche bleibt die Anfrage als Karte am Eingabefeld.
  const cardSlot = projects ? null : (
    <div className="home-cardslot">
      {composerView ? <TaskCard card={composerView} projectName={projectName} {...taskHandlers(composerView.id)} /> : null}
    </div>
  );
  // Kein Modell eingerichtet: steht die Karte der Anfrage schon da und sagt es, entfällt der Hinweis am Feld.
  const waitingShown = [composerView, selected?.needs?.kind === "task" ? selected.needs.card : undefined]
    .some(card => card?.phase === "received" && card.waiting === "no model set up");
  const projectPicker = activeProjects.length > 0 && <BasedPicker label="Project" defaultValue="" emptyLabel="Project" value={projectID} testID="home-context"
          options={[{ id: "", label: "None" }, ...activeProjects.map(p => ({ id: p.id, label: p.name }))]} onChange={setProject} />;
  const fixedModel = delivery.replyModel ?? (delivery.openCode ? "OpenCode" : undefined);
  const planner = following ? <span className="t-meta request-context">Follow up · {runActorName(following.data, id => agentName(id, snap?.agents ?? []))}</span> : fixedModel && destination
    ? <>{projectPicker}<span className="t-meta request-context" data-testid="request-context">{[destination.name, fixedModel, delivery.replyModel ? "Read-only reply" : destination.unusual].filter(Boolean).join(" · ")}</span></> : (
    <PlannerControls ready={ui.ready} details={showDetails} client={client} snap={snap} projectID={projectID} setProject={setProject} onSaving={setSavingModel} onError={setError} setup={onNavigate}
      hideNotice={!phone || waitingShown} hideSetup={waitingShown} />
  );
  const dock = (
    <div className="home-dock" ref={dockRef} onFocus={markDock}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) markDock(); }}>
      {cardSlot}
      {sharedInput ? <div className="home-notes-row">
        <BasedButton label={projectID ? "Continue in project chat" : "Continue in main chat"} variant="ghost"
          icon={<Icon name="chat" size={16} />} disabled={!state.ready || !available || state.status.state === "readonly"}
          onClick={() => sharedInput.focus()} />
        {projectPicker}
      </div> : <RequestComposer {...projectDelivery} snap={snap} projectID={projectID} followID={following?.id} client={client} showDetails={false} onSubmit={submit}
        onDraftChange={text => {
          if (draftKey === "home") setLegacyProject(text ? projectID : undefined);
          projectDelivery?.onDraftChange(text);
        }}
        disabled={!state.ready || (!following && (!available || savingModel)) || state.status.state === "readonly"} label="Tell Based" inputID="home-ask" draftKey={draftKey} commands={slashCommands}
        {...(answering ? { busy: true, onStop: () => stopRun(answering.id) } : {})}
        placeholder={following ? `Follow up on “${selected?.title ?? "this run"}”…` : projectID && available ? "Give " + projectName(projectID) + " a next step…" : answering ? "Queue a message" : "Ask Based…"}
        modelPicker={phone ? null : planner}
        notice={<>
          {projectDelivery?.notice}
          {!phone && !waitingShown && !following && !fixedModel && !destination?.agent && <ModelState context="planner" inField ready={ui.ready} onSetup={onNavigate} />}
        </>} />}
      {phone && planner}
    </div>
  );
  // Rechts am Rechner: Termine und die Arbeitsliste
  const openOnPhone = (item: HomeItem) => {
    if (item.kind === "approval" && isRequest(item.runID)) { open(item); return; }
    flushSync(() => setSelectedKey(item.key));
    homeRef.current?.querySelector<HTMLElement>(".home-preview h2")?.focus();
  };
  const dayColumn = (
    <div className="home-main">
      {phone && section !== "pages" && !selected && (nativeScreens()
          ? <span data-native-back=""><BasedButton label="Back to Home" onClick={() => { setSection("pages"); setFocusDay(undefined); }} /></span> :
          <BasedSwitcher fill label="Home sections" testID="phone-sections" value={section}
            items={[
              { id: "pages", label: "Home" },
              { id: "agenda", label: today.items.length ? "Agenda · " + (today.items.length > 99 ? "99" : today.items.length) + (today.items.length > 99 || today.groups.some((g) => g.cut) ? "+" : "") : "Agenda" },
            ]}
            onChange={value => { setSection(value); setFocusDay(undefined); }} />
        )}
        {phone && !state.ready ? <div className="screen-loading" role="status" aria-label="Loading" /> : null}
        {phone && state.ready && section === "pages" && !selected && <>
          {briefExport}
          <PhoneStart name={state.outline?.workspaceName.trim() || "Workspace"} now={now} ai={ai} onDone={done} snap={snap} items={list.items} cut={list.groups.some((g) => g.cut && (g.id === "today" || g.id === "overdue"))} onOpenPage={onOpenPage} onNavigate={onNavigate}
            pages={[...favorites, ...otherPages].map((r) => ({ id: r.id, title: r.title, kind: r.kind, icon: r.icon, at: recentList.find((e) => e.id === r.id)?.at,
              tile: <IconView icon={r.icon} fallback={<PageTile database={r.kind === "database"} />} /> }))}
            approvals={<>{snap ? <PhoneApprovals client={client} snap={snap} items={list.items.filter((it) => it.group === "needs")} approvals={ui.approvals}
              writable={state.status.state !== "readonly"} onOpen={openOnPhone} onAll={() => onNavigate({ name: "notifications" })} /> : null}{replies.action}</>}
            onAgenda={() => { setSection("agenda"); setFocusDay(undefined); }}
            onCustomize={openLayout} error={error} mail={replies.count ? { label: mailBriefLabel(replies.count), review: replies.review } : undefined} onRefresh={() => client.syncNow()}
            onBriefing={prefs.briefing ? () => setBriefOpen((n) => n + 1) : undefined}
            onStart={!resume && !isGuest() && state.status.state !== "readonly" ? onNewPage : undefined}
            onItem={(item) => { if (item.group === "needs") openOnPhone(item); else open(item); }} />
        </>}
      {showAgenda && <>
      {agenda}
      {phone && <div className="work-heading work-views">
        <BasedSwitcher label="Show work" items={prefs.calendar ? [...workViews, { id: "events", label: "Events" }] : workViews}
          value={view} onChange={v => {
            showEvents(v === "events");
            if (v !== "events") updateLayout({ view: v === "agents" || v === "tasks" ? v : "all" });
            setSelectedKey(undefined); setFocusDay(undefined);
          }} />
        <span className="t-meta">{list.items.length}</span>
      </div>}
      {!phone && <h2 className="sr-only">Work list</h2>}
      {prefs.calendar && <CalendarStatus cal={cal} accounts={accounts} now={now} onNavigate={onNavigate} empty={freeDay} />}
      {loadError}
      {empty && (loadError || freeDay || composerView) ? null : empty ? (
        <section className="home-empty" data-testid="home-empty">
          <BasedEmpty title={view === "tasks" ? "No open tasks" : view === "events" ? "No upcoming events" : view === "agents" ? "No agent activity" : "Nothing open"}
            action={{ label: "Connect apps", onClick: () => onNavigate({ name: "connections", setup: "guided" }) }} />
        </section>
      ) : (
        <>
          <HomeList desktop={!phone} elsewhere={elsewhere} list={list} since={since} nowMs={now} selected={selected?.key ?? moreKey} picked={phone ? undefined : picked} onPick={phone ? undefined : pick} onSelect={setSelectedKey} onOpen={open} />
          <span className="home-keys"><AreaKeys testID="home-keys" hints={phone ? [{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "E", label: "done" }, { keys: "Z", label: "undo" }, { keys: "I", label: "ask" }] : hints} /></span>
        </>
      )}
      </>}
    </div>
  );
  const captureForm = capture && <CaptureDialog client={client} inline={!phone} onClose={id => {
    setCapture(false);
    if (id) { setFocusDay(undefined); setSelectedKey(undefined); }
  }} />;
  // Solange eine Idee geschrieben wird, tritt die Vorschau zurück; danach steht sie wieder da
  const writing = !phone && captureForm;
  // Die große Fläche: Projekte als Bild, bei einer Auswahl ihre Vorschau
  // Was auf dich wartet, klappt in seiner Zeile auf; alles andere bekommt die Fläche als Vorschau.
  const inline = !phone && !batch && !writing && !!selected && needsItems.some((it) => it.key === selected.key);
  const preview = selected && <HomePreview inline={inline} sourceTask={sourceTask} blocked={(runReview?.status === "failed" || runReview?.status === "cancelled") ? runReview.blocked : undefined} onRetry={retry} onSetUpModel={setUpModel} retrying={!!retrying} canRemember={!!request && canRemember(request)} approvalInput={pending?.input} agentName={agentOf(selected)} writable={state.status.state !== "readonly"} reviewInInbox={isRequest(selected.runID)} item={selected} onMeetingNotes={meetingNotes} notificationLinked={selected.kind === "notification" && !!notificationRoute(selected)} answer={answer} client={client} onClose={closePreview} onOpen={open} onDone={done} onDismiss={phone ? undefined : dismissQuestion} onSnooze={phone ? undefined : snooze} onApprove={approve}
          onStopRun={stopRun} onUndoTask={(id) => act(() => rt.runner.undo(id))} taskHandlers={taskHandlers} projectName={projectName}
          onFollowUp={startFollowUp} following={!!following} onOpenTask={(runTaskRow ?? issueRow) ? () => onOpenPage((runTaskRow ?? issueRow)!) : undefined} assign={assign}
          onTodoToTask={selected.due?.todoID && state.status.state !== "readonly" ? () => todoToTask(selected) : undefined}
            onPageEdited={() => setDueRev((n) => n + 1)} />;
  const dailySections = daily && {
    projects: !allWork && projects && snap && <ActiveProjects key="projects" snap={snap} list={today} work={projectWork} priorities={priorities} onNavigate={onNavigate} onAsk={available ? askAbout : undefined} />,
    undated: schedule && <UndatedTasks key="undated" list={today} onSelect={setSelectedKey} onAll={showAllWork} onDone={state.status.state === "readonly" ? undefined : done} />,
    recent: continuing.length > 0 && <section key="recent" className="home-continue" data-testid="home-continue">
      <h2 className="t-heading">Continue working</h2>
      {continuing.map(r => <BasedLinkRow key={r.id} label={r.title} meta={ago(r.editedAt, now)}
        icon={<Icon name="page" size={16} />} onClick={() => onOpenPage(r.id)} />)}
    </section>,
    progress: <WorkProgress key="progress" list={schedule ? today : list} onSelect={setSelectedKey} />,
  };
  const stageArea = (
    <aside className="home-side" aria-label={batch ? "Selection" : (selected && !inline) || step ? "Preview" : "Projects"}>
      <LateDetail id={batch ? "batch" : selected ? "item:" + selected.key : step ? "step" : undefined} late={lateStage.current}>
      {batch && !writing ? <HomeBatch items={batch} onDone={() => doneMany(batch)} onClear={clearPicked} /> : selected && !writing && !inline ? (
        preview
      ) : step && snap && !writing ? <StepView step={step} snap={snap} client={client} readOnly={state.status.state === "readonly"} onOpenPage={onOpenPage} onClose={() => setStep(undefined)} onStop={state.status.state === "readonly" ? undefined : (id) => { stopRun(id); setStep(undefined); }} onOpenRun={(id) => onNavigate({ name: "agent", id })} /> : (
          <section className="home-idle" aria-label="Your day">
            {writing}
            <NeedsYouRows items={needsItems} onDismiss={phone ? undefined : dismissQuestion} writable={state.status.state !== "readonly"} inInbox={(it) => !!isRequest(it.runID)} agentName={agentOf} openKey={inline ? selected?.key : undefined} detail={inline ? preview : undefined} onSelect={setSelectedKey} onOpen={open} onAnswer={answerApproval}
              retryOf={(it) => retryOf(reviewRun(snap, it.runID))} setupOf={(it) => setupOf(it.runID)} retrying={retrying}
              first={(it) => {
                // Nur, was hier auch beantwortet werden kann: der Lauf wartet noch, und seine Angaben sind da.
                // Eine Mail geht nach außen: sie wird ganz gelesen, mit allen Empfängern, bevor Allow dasteht (Review).
                const run = snap?.runs.find((r) => r.id === it.runID);
                if (!snap || !run || (it.needs?.kind === "approval" && MAIL_TOOLS.has(it.needs.tool)) || run.data.status !== "needsYou" || state.status.state === "readonly" || !(run.data.approval ?? ui.approvals.some((a) => a.runID === run.id))) return undefined;
                return <PhoneRequest desk client={client} snap={snap} runID={run.id} writable approvals={ui.approvals} onOpen={() => setSelectedKey(it.key)} />;
              }} />
            {phone ? null : <FirstDays client={client} state={state} ai ready={ui.ready} onOpenPage={onOpenPage} onNavigate={onNavigate} onChanged={() => setDueRev((n) => n + 1)}
              onDone={(id) => {
                const it = allItems.items.find((x) => x.kind === "due" && x.pageID === id && x.canDone && !x.due?.todoID);
                if (!it) return undefined;
                doneMany([it]);
                return streak.current?.work;
              }} />}
            {prefs.recent && !phone && !daily ? recentCards : null}
            {projects && requestCard ? <section className="home-request" aria-label="Your request" data-testid="home-request-section">
              <header className="home-section-head"><h2 className="t-heading">Your request</h2></header>
              {requestCard}
            </section> : null}
            {daily && briefing}
            {dailySections && dailyLayout.prefs.order.map(id => dailyLayout.prefs[id] && dailySections[id])}
            {schedule && <FinishedWork list={today} onSelect={setSelectedKey} onHistory={openHistory} />}
            {projects && (!daily || allWork) && <header className="home-section-head">
              <h2 className="t-heading">Projects</h2>
              <BasedSwitcher label="Home view" value={stage} onChange={(id) => {
                setStage(id as StageView);
                updateLayout({ stage: id as StageView });
              }} items={[{ id: "overview", label: "Overview" }, { id: "timeline", label: "Timeline" }]} />
            </header>}
            {(!daily || allWork) && projects}
            {!daily && prefs.progress && <WorkProgress list={list} onSelect={setSelectedKey} />}
            {prefs.briefing && !prefs.calendar && <MorningBrief brief={brief} cutDays={briefDue.cutDays} chart />}
            {/* Nur sichtbar, wenn sonst nichts auf der Fläche steht (dailyHome.css). */}
            {daily && snap && projectWork && !loadError && (untouched && !today.items.length
              ? <div className="home-start" data-testid="home-start"><BasedEmpty title="Create your first page" headingLevel={2} action={{ label: "New page", onClick: onNewPage }}
                  secondary={onImport && { label: "Import from Notion", onClick: onImport }} /></div>
              : <p className="t-desc home-clear" data-testid="home-clear">Nothing needs you</p>)}
          </section>
      )}
      </LateDetail>
    </aside>
  );
  const bottom = (
    <div className="home-bottom" ref={bottomRef}>
      {error ? <p className="t-desc home-error" role="alert">{error}</p> : null}
      {phone && selected && !following ? null : dock}
    </div>
  );
  // Termin und Anordnung stehen an der Stelle des Tages, nicht in einem Fenster darüber (Elija 22.12.2026)
  const beside = !customizing && !event ? null : <aside className="home-main home-beside" aria-label="Details" data-native-dialog="">
    {customizing ? <BasedInlineForm title="Customize this page" onClose={() => customize(false)} testID="overview-customize"
      actions={<BasedButton label="Done" variant="primary" onClick={() => customize(false)} />}>
      {daily ? <DailyLayoutPanel layout={dailyLayout} /> : <LayoutOptionsPanel />}
    </BasedInlineForm> : event ? <EventDialog key={event.id} client={client} event={event} calendars={cal.writable}
      readOnly={state.status.state === "readonly" || !event.ref || !!event.locked || !cal.writable.some(c => c.id === event.calendarID && !c.readOnly)}
      onClose={message => { editEvent(undefined); if (message) void calendar.refresh(true); }} /> : null}
  </aside>;
  return (
    <div className="home" data-daily={daily ? "" : undefined} data-testid="home" ref={homeRef} data-section={phone ? section : undefined} data-selected={selected && !inline ? "" : undefined}
      onFocusCapture={(e) => mark(e.target)} onPointerDownCapture={(e) => mark(e.target)} onScrollCapture={(e) => markRolling(e.target)}>
     <div className="home-inner">
      {headActions}
      {!phone && <div className="home-top">{greet}</div>}
      {phone && beside && !nativeScreens() ? beside : phone ? <>{beside}{dayColumn}{selected || step ? <>{stageArea}{bottom}</> : error ? <p className="t-desc home-error" role="alert">{error}</p> : null}</> : <>{stageArea}{bottom}{beside ?? dayColumn}</>}
     </div>

      {phone && captureForm}
      {pickingHome && <PagePickerDialog state={state} title="Choose Home" onClose={() => setPickingHome(false)} onPick={(p) => {
        const before = startPage.withAgents();
        startPage.set(p.id);
        setPickingHome(false);
        say(`Home opens “${p.label}”`, async () => startPage.set(before), async () => startPage.set(p.id));
      }} />}
      <BasedToast open={!!toast} onClose={closeToast} testID="home-toast"
        action={toast?.undo ? <BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={() => { toast.undo?.(); setToast(undefined); }} /> : undefined}>
        {toast?.text}
      </BasedToast>
    </div>
  );
}
