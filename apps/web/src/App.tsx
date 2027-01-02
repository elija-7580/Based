// BSD-153: die Shell auf echten Daten – Seitenleiste (Struktur aus dem Store-Worker), Quick Find, Seiten, Papierkorb,
// Einstellungen. Home ist die Startseite nach Mockup v10 (Zeitbogen, Auftragskarten; BSD-162/197) mit Agent- und
// Projekt-Detail (BSD-133).
import { RunRoute } from "./team/RunRoute.js";
import { ViewBoundary } from "./shell/ViewBoundary.js";
import { tryAgain } from "./shell/chunkReload.js";
import { BasedButton } from "@based/ui/astryx";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { appearanceStore, applyAppearance, effectiveTheme, onSystemThemeChange, type AppFont } from "./appearance.js";
import { basedFontsReady, loadBasedFonts } from "./fonts.js";
import { GoneOnServerDialog } from "./components/GoneOnServerDialog.js";
import { ServerChangeDialog } from "./components/ServerChangeDialog.js";
import { ChatPage, DevOverlay, EventReminders, IdeaFilingHost, ImportDialog, NativeDialogs, NativeGuest, NativePanel, PageView, PhoneBar } from "./components/viewParts.js";
import { hybridImport } from "./worker/notionHybridClient.js";
import { toggleVoiceNote, VoiceNote } from "./inbox/VoiceNote.js";
import { CaptureDialog } from "./inbox/CaptureDialog.js";
import { readBindings } from "./shell/createPrefs.js";
import { createCommands, NewPalette, type PaletteCommand } from "./components/NewPalette.js";
import { requestCreate } from "./shell/createIntent.js";
import { holdTyping } from "./shell/holdTyping.js";
import { OPEN_LINK, QuickFind } from "./components/QuickFind.js";
import { paneTake } from "./shell/paneTake.js";
import { createOverlay, Shown } from "./shell/overlay.js";
import { pagePick } from "./shell/pagePick.js";
import { PageUndo } from "./components/PageUndo.js";
import { ShortcutHud } from "./components/ShortcutHud.js";
import { ShortcutSheet } from "./components/ShortcutSheet.js";
import { focusRenderedRoute, installArrowNav } from "./shell/arrowNav.js";
import { COMMAND_EVENT, installCommands } from "./shell/commands.js";
import { isIdeaWindow } from "./capture/ideaWindow.js";
import { bringToFront, hasAddressBar, isPageWindow, isTauri, REPORT_PROBLEM_EVENT } from "./desktop.js";
import { meetingHost } from "./editorSlot.js";
import { spotKeeper } from "./shell/sameSpot.js";
import { startMeetingDetection } from "./meeting/detect.js";
import { startReport } from "./shell/reportUI.js";
import { ReportProblemHost } from "./shell/ReportProblemHost.js";
import { nativeScreens } from "./mobile/nativeScreens.js";
import { releaseNativeStart } from "./mobile/nativeStart.js";
import { phoneNavigation, phonePlaces } from "./phone/places.js";
import { phoneShortcut } from "./phone/phonePrefs.js";
import { PhoneAskSheet } from "./phone/PhoneAskSheet.js";
import { PhoneCaptureHost } from "./phone/PhoneCaptureHost.js";
import { PHONE_CREATE } from "./phone/phoneNew.js";
import { keepPlace } from "./phone/keepPlace.js";
import { usePhoneLayout } from "./phone/usePhoneLayout.js";
import { Sidebar } from "./components/Sidebar.js";
import { AreaViewContext, type AreaView } from "./shell/areaView.js";
import { ActivePane, AreaColumn, PaneTab } from "./shell/areaSidebar.js";
import { lazyView, preloadViews } from "./shell/lazyView.js";
import { touchRule } from "./shell/touchRule.js";
import { KEY_AREA } from "./shell/keymap.js";
import { Notice } from "./components/Notice.js";
import { PromptHost } from "./components/PromptHost.js";
import { registerContextItems } from "@based/ui/native";
import { linkOf, objectAt, objectFromLink, objectMenu, objectOfRoute, routeOfObject, setObjectContext, type ObjectContext } from "./shell/objects.js";
import { CopyNote, copyNote, copyWithNote } from "./components/CopyNote.js";
import { onOpenLinks } from "./shell/openLinks.js";
import { shortcutLabel } from "@based/ui";
import { featureVisible } from "./shell/beta.js";
import { guestHome, isGuest } from "./shell/guest.js";
import { guestAllowsCommand, guestAllowsShortcut } from "./shell/guestScope.js";
import { GuestEmpty } from "./shell/GuestEmpty.js";
import { StorageAlert } from "./shell/StorageAlert.js";
import { SyncDenied } from "./shell/SyncDenied.js";
import { PaneDivider } from "./shell/PaneDivider.js";
import { dockHandlers } from "./shell/docking.js";
import { appLooks } from "./apps/look.js";
import { TabBar } from "./components/TabBar.js";
import { HomePlain, missingHomeAction } from "./screens/HomePlain.js";
import { ChatHost } from "./chat/ChatHost.js";
import { loadChatRuntime, needsModelSetup } from "./chat/load.js";
import { installHistoryGestures } from "./shell/historyGestures.js";
import { installKeyHints } from "./shell/keyHints.js";
import { Icon, type IconName } from "./icons.js";
import { sectionKey, STARTER_TEMPLATES, type StarterTemplateID } from "@based/core";
import { jumpAvailable } from "./shell/jumpKeys.js";
import { installGoKeys, type GoAction } from "./shell/goKeys.js";
import { installActionKeys, openAreaSearch } from "./shell/actionKeys.js";
import { installNewTabIntent, wantsNewTab, wantsSplit } from "./shell/newTabIntent.js";
import { cycleRegion, toggleSidebarFocus } from "./shell/regions.js";
import { browserOwnsShortcut, FIND_EVENT, matchShortcut, menuOwnsShortcut, parentPage } from "./shell/shortcuts.js";
import { sameRoute, type History, type PaneHistory, type Navigate, type Route } from "./shell/router.js";
import { firstRun, welcomeTour } from "./shell/firstRun.js";
import { firstDays } from "./home/firstDays.js";
import { ideaFiling } from "./capture/filingOpen.js";
import { aiSetting } from "./shell/ai.js";
import { CHANNEL, commandVisible } from "./shell/beta.js";
import { AreaTopbar, SplitMenu } from "./shell/AreaTopbar.js";
import { noteNewPage, watchNewPages } from "./shell/untouchedPages.js";
import { beginFreshPage, cancelFreshPage, markFreshPage } from "./shell/freshPage.js";
import { hiddenRoute } from "./shell/hiddenRoute.js";
import { fallbackHomePage, homeChoiceFor, homeStaysEmpty, homeTarget, devViewPref, meetingAutoStopPref, meetingDetectPref, newPageFormat, recentPages, spellCheckPref, startPage, type RecentEntry } from "./shell/storage.js";
import { LiveState, useShell } from "./shell/shellState.js";
import { ShellSync } from "./shell/ShellSync.js";
import type { ShellState, StoreClient } from "./worker/client.js";
import { FIRST_GOALS, type FirstGoalID, type GoalAnswer, type TrashedGoal as TrashedChoice } from "./worker/firstGoalList.js";
import { TrashedGoal } from "./shell/TrashedGoal.js";
import { initialSnapshot } from "./worker/initialSnapshot.js";

// BSD-280: selten gebrauchte Ansichten erst beim Öffnen laden (kleineres Start-Bundle, schnellerer Start).
// BSD-595: Chat, Agenten-Home und Hauptagent sind eigene Chunks – geladen erst, wenn AI an ist (auf der Beta nie).
const Projects = lazyView(() => import("./home/Projects.js").then((m) => m.Projects));
const Home = lazyView(() => import("./screens/Home.js").then((m) => m.Home));
const AgentDetailScreen = lazyView(() => import("./home/AgentDetail.js").then((m) => m.AgentDetailScreen));
const ProjectDetailScreen = lazyView(() => import("./home/ProjectDetail.js").then((m) => m.ProjectDetailScreen));
const Meetings = lazyView(() => import("./screens/Meetings.js").then((m) => m.Meetings));
const Graph = lazyView(() => import("./screens/Graph.js").then((m) => m.Graph));
const Library = lazyView(() => import("./screens/Library.js").then((m) => m.Library));
const TemplatesScreen = lazyView(() => import("./templates/TemplatesScreen.js").then((m) => m.TemplatesScreen));
const Settings = lazyView(() => import("./screens/Settings.js").then((m) => m.Settings));
const Trash = lazyView(() => import("./screens/Trash.js").then((m) => m.Trash));
const TasksScreen = lazyView(() => import("./tasks/TasksScreen.js").then((m) => m.TasksScreen));
const CallsScreen = lazyView(() => import("./calls/CallsScreen.js").then((m) => m.CallsScreen));
const CallScreen = lazyView(() => import("./calls/CallScreen.js").then((m) => m.CallScreen));
const AppsScreen = lazyView(() => import("./apps/AppsScreen.js").then((m) => m.AppsScreen));
const AppScreen = lazyView(() => import("./apps/AppScreen.js").then((m) => m.AppScreen));
const CustomersScreen = lazyView(() => import("./customers/CustomersScreen.js").then((m) => m.CustomersScreen));
const CustomerScreen = lazyView(() => import("./customers/CustomerScreen.js").then((m) => m.CustomerScreen));
const MailScreen = lazyView(() => import("./mail/MailScreen.js").then((m) => m.MailScreen));
import { connectIntent } from "./connections/intent.js";
const ConnectionsScreen = lazyView(() => import("./connections/ConnectionsScreen.js").then((m) => m.ConnectionsScreen));
const DriveScreen = lazyView(() => import("./drive/DriveScreen.js").then((m) => m.DriveScreen));
const CalendarScreen = lazyView(() => import("./calendar/CalendarScreen.js").then((m) => m.CalendarScreen));
const NotificationsScreen = lazyView(() => import("./inbox/NotificationsScreen.js").then((m) => m.NotificationsScreen));
const ForYouScreen = lazyView(() => import("./inbox/ForYouScreen.js").then((m) => m.ForYouScreen));
import { MAIN_AGENT_ID, type DelegateResult } from "@based/brain";
import { parseQuickCommand, requestSettingsSection } from "./shell/quickCommands.js";
import { parseTeamCommand, requestAssign, teamCommands } from "./team/commands.js";
import { navRoute, setDynamicCommands } from "./shell/sidebarNav.js";
const TeamScreen = lazyView(() => import("./team/TeamScreen.js").then((m) => m.TeamScreen));
// BSD-275: Willkommensbildschirm nur beim ersten Start
const Welcome = lazyView(() => import("./screens/Welcome.js").then((m) => m.Welcome));
const WelcomeTourScreen = lazyView(() => import("./screens/WelcomeTour.js").then((m) => m.WelcomeTourScreen));
const CodingScreen = lazyView(() => import("./coding/CodingScreen.js").then((m) => m.CodingScreen));

/** Die Bereiche der Leiste, nach dem Start vorgeladen (shell/lazyView.tsx); ausgeblendete werden nie geladen. */
const PRELOAD: readonly { route: Route; view: { preload(): Promise<void> }; /** Zieht Agenten-Code nach: nur mit AI (BSD-595). */ agents?: true }[] = [
  { route: { name: "home" }, view: Home, agents: true }, { route: { name: "tasks" }, view: TasksScreen, agents: true }, { route: { name: "library" }, view: Library },
  { route: { name: "notifications" }, view: NotificationsScreen, agents: true }, { route: { name: "calendar" }, view: CalendarScreen }, { route: { name: "team" }, view: TeamScreen, agents: true },
  { route: { name: "chat" }, view: ChatPage, agents: true }, { route: { name: "mail" }, view: MailScreen }, { route: { name: "customers" }, view: CustomersScreen },
  { route: { name: "calls" }, view: CallsScreen }, { route: { name: "drive" }, view: DriveScreen }, { route: { name: "graph" }, view: Graph },
  { route: { name: "team", tab: "projects" }, view: Projects, agents: true }, { route: { name: "settings" }, view: Settings, agents: true },
];

/** Schrift, die gerade am Wurzelelement steht (bis Font „Based“ geladen ist, bleibt sie stehen). */
const shownFont = (): AppFont => (document.documentElement.dataset.typeface === "based" ? "based" : "system");

/** Ziel nimmt Text auf (Eingabefeld, Textbereich, bearbeitbarer Inhalt)? Dann gehört ⌫ dem Feld. */
function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  if (t instanceof HTMLTextAreaElement) return !t.readOnly;
  if (t instanceof HTMLInputElement) return !t.readOnly && !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(t.type);
  return false;
}

const NO_COMMANDS: readonly PaletteCommand[] = [];

const isAiRoute = (route: Route) => route.name === "chat" || route.name === "team" || route.name === "coding" || route.name === "agent" || route.name === "project" || (route.name === "foryou" && !!route.at);

// Mount inside Suspense so keyboard focus follows the rendered view, even on a cold chunk load.
function RouteFocus({ route }: { route: Route }) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => focusRenderedRoute(document));
    return () => cancelAnimationFrame(frame);
  }, [route]);
  return null;
}

export function App({ client, history }: { client: StoreClient; history: History }) {
  const appearance = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get);
  const setAppearance = appearanceStore.set;
  // Nur, was die App selbst braucht (shell/shellState.tsx): Titel, Gliederung und Läufe lesen die, die sie zeigen.
  const ready = useShell(client, (s) => s.ready);
  const failure = useShell(client, (s) => s.error);
  const readOnly = useShell(client, (s) => s.status.state === "readonly");
  // Tab-Leiste und Pfad nennen eine App beim Namen (apps/look.ts).
  useEffect(() => { const take = () => appLooks.set(client.getState().outline?.apps ?? []); take(); return client.subscribe(take); }, [client]);
  const syncState = useShell(client, (s) => s.status.sync ?? s.status.state);
  const notice = useShell(client, (s) => s.notice);
  /** Ein älteres Fenster hält den Workspace: es liefert die Termine noch nicht mit. */
  const outdated = useShell(client, (s) => s.ready && !!s.agents && s.agents.workspaceEvents === undefined);
  const phone = usePhoneLayout();
  useEffect(keepPlace, []);
  const route = useSyncExternalStore(history.subscribe, () => history.route);
  const [assignmentError, setAssignmentError] = useState<{ id: number; message: string }>();
  const dismissAssignmentError = useCallback(() => setAssignmentError(undefined), []);
  // Offen oder zu steht neben der App (shell/overlay.tsx): ⌘K zeichnet sonst den ganzen Bildschirm dahinter neu.
  const [{ quickFind, palette, sheet }] = useState(() => ({ quickFind: createOverlay(), palette: createOverlay(), sheet: createOverlay() }));
  const setQuickFind = quickFind.set, setPalette = palette.set, setSheet = sheet.set;
  // Seite wählen wie mit ⌘K (Board: Seite aufs Board legen) – dieselbe Suche, die gewählte Seite geht an den Fragenden.
  const pick = useSyncExternalStore(pagePick.subscribe, pagePick.get);
  const [recent, setRecent] = useState<RecentEntry[]>(recentPages.get);
  const welcome = useSyncExternalStore(firstRun.subscribe, firstRun.get);
  // BSD-551: Einstieg erneut (Hilfe → Show Welcome Tour, ⌘K); schließt, sobald man woandershin geht.
  const tourOpen = useSyncExternalStore(welcomeTour.subscribe, welcomeTour.get);

  useEffect(() => {
    // Font „Based“ erst setzen, wenn die Dateien da sind – sonst zeigt die Oberfläche kurz die Ersatzschrift und
    // springt dann um (fonts.ts). Bis dahin bleibt die bisherige Schrift stehen.
    let live = true;
    const apply = () => applyAppearance(appearance.font === "based" && !basedFontsReady() ? { ...appearance, font: shownFont() } : appearance);
    apply();
    if (appearance.font === "based" && !basedFontsReady()) void loadBasedFonts().then(() => { if (live) applyAppearance(appearance); });
    const off = appearance.theme === "system" ? onSystemThemeChange(apply) : undefined;
    return () => { live = false; off?.(); };
  }, [appearance]);

  useEffect(() => recentPages.subscribe(setRecent), []);
  // AI-Schalter (shell/ai.ts): ohne AI kein Chat, kein Hauptagent, keine Aufträge, kein Coding; Home ist eine Seite.
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  // Hauptagent: offene Aufträge fortsetzen, Unteragenten und Zeitpläne (solange die App offen ist und AI an ist)
  useEffect(() => {
    if (!ready || !ai) return;
    // BSD-595: Chat-Code vorab laden, damit „Ask AI“ und Autofill sofort wissen, ob ein Modell eingerichtet ist.
    loadChatRuntime().catch(() => undefined);
    let stop: (() => void) | undefined, gone = false;
    void import("./tasks/runtime.js").then(({ tasksRuntime }) => {
      if (gone) return;
      const rt = tasksRuntime(client);
      rt.start();
      stop = () => rt.stop();
    });
    return () => { gone = true; stop?.(); };
  }, [ready, client, ai]);
  // Der erste Wechsel in einen Bereich soll nicht erst laden.
  useEffect(() => {
    if (!ready || isPageWindow()) return;
    return preloadViews([touchRule, ...PRELOAD.filter((p) => (ai || !p.agents) && !hiddenRoute(p.route, ai)).map((p) => p.view)]);
  }, [ready, ai]);
  // Abgleich mit Kalender, Chat und Desktop-Hinweisen: shell/ShellSync.tsx.
  const inboxOn = commandVisible("notifications");
  // ⌘K kennt die Agenten: „Assign a task to …“, laufende Läufe, Routinen, „Hand to the main agent“
  useEffect(() => {
    if (!ai) return;
    setDynamicCommands((q) => teamCommands(client.getState().agents, q));
    return () => setDynamicCommands(undefined);
  }, [ai, client]);
  useEffect(() => {
    if (!ready || !inboxOn) return;
    let stop: (() => void) | undefined, gone = false;
    void initialSnapshot(client, "agents").catch(() => undefined);
    void import("./inbox/ticker.js").then(({ inboxTicker }) => {
      if (gone) return;
      const t = inboxTicker(client);
      t.start();
      stop = () => t.stop();
    });
    return () => { gone = true; stop?.(); };
  }, [ready, client, inboxOn]);
  useEffect(() => {
    if (route.name === "page") recentPages.touch(route.id);
    welcomeTour.close();
  }, [route]);

  // ⌘-Klick / Mittelklick: in einem neuen Tab im Hintergrund (shell/newTabIntent.ts)
  // ⌥-Klick: daneben, in der geteilten Ansicht (wie Macro; ⇧-Klick wählt in der Seitenleiste schon mehrere Seiten)
  const onPhone = useRef(phone);
  onPhone.current = phone;
  const navigate = useCallback<Navigate>((target, opts) => {
    const r = target.name === "settings" && !target.page && history.route.name !== "settings"
      && isTauri() && ai && !isGuest() && needsModelSetup()
      ? { name: "settings", page: "agents" } as const : target;
    if (wantsNewTab()) { history.openTab(r, { background: true }); opts?.then?.(); }
    else if (wantsSplit()) { history.openBeside(r); opts?.then?.(); }
    // „Chat“ bei offenem Chat: man ist schon da, der offene bleibt.
    else if (r.name === "chat" && !r.id && !r.projectID && history.route.name === "chat" && !history.route.projectID) opts?.then?.();
    // Am Telefon sind die Orte der Leiste Wurzeln und die Reiter eines Bereichs keine Schritte (phone/pageSlide.ts).
    else if (onPhone.current) history.navigate(r, r.name === "team" && history.route.name === "team" ? { ...opts, replace: true } : { ...opts, up: true });
    else history.navigate(r, opts);
  }, [history, ai]);
  /** Dieselbe Ansicht schreibt ihre Adresse fort (Reiter, gezeigter Termin): kein neuer Schritt für „Zurück“. */
  const settle = useCallback((r: Route) => {
    const now = history.route;
    if (now.name === r.name && (!("id" in r) || !("id" in now) || now.id === r.id)) history.navigate(r, { replace: true });
  }, [history]);
  const desktopSplit = useSyncExternalStore(history.subscribe, () => history.split);
  const split = phone ? undefined : desktopSplit;
  const activeTab = useSyncExternalStore(history.subscribe, () => history.activeID);
  const openPage = useCallback((id: string) => navigate({ name: "page", id }), [navigate]);
  // Mail: neue Nachrichten melden und die ungelesenen zählen, auch wenn der Bereich zu ist (mail/notify.ts).
  const mailOn = featureVisible("mail") && !isGuest() && !isPageWindow();
  useEffect(() => {
    if (!ready || !mailOn) return;
    let gone = false;
    let stop: (() => void) | undefined;
    void Promise.all([import("./mail/notify.js"), import("./mail/store.js")]).then(([{ watchMail }, { mailStore }]) => {
      if (!gone) stop = watchMail(mailStore(), (thread) => navigate({ name: "mail", ...(thread ? { thread } : {}) }));
    }, () => undefined);
    return () => { gone = true; stop?.(); };
  }, [ready, mailOn, navigate]);
  // Home kann eine Seite sein (Einstellungen → My settings → Home, oder Rechtsklick → „Set as Home“); sonst das Dashboard.
  const homeChosen = useSyncExternalStore(startPage.subscribe, startPage.withAgents);
  const homeAuto = useSyncExternalStore(startPage.subscribe, startPage.auto);
  // Ohne AI besetzt die Shell Home selbst, wenn nichts gewählt ist oder der Workspace die gewählte Seite nicht kennt.
  // Die Wahl bleibt dabei gespeichert und gilt wieder, sobald ihre Seite da ist (Elija 24.12.2026).
  const homeChoice = useShell(client, (s) => (ai ? homeChosen : homeChoiceFor(homeChosen, homeAuto, s.outline)));
  // Gast-Tab (shell/guestScope.ts): „Home“ ist die geteilte Seite – die aus dem Link, sonst die erste geteilte.
  const guest = isGuest();
  const homePage = useShell(client, ({ outline }) => {
    if (guest) return guestHome() ?? (outline ? outline.sections.flatMap((s) => outline.children[sectionKey(s.id)] ?? [])[0] : undefined);
    const t = homeTarget(homeChoice, outline ? { has: (id) => Boolean(outline.nodes[id]) && !outline.trash.some((x) => x.id === id) } : undefined);
    return t.name === "page" ? t.id : undefined;
  });
  // Feedback 20. 11.: Home bleibt leer (HomePlain), wenn man sie entfernt oder die Home-Seite gelöscht hat.
  const homeEmpty = useShell(client, (s) => homeStaysEmpty(homeChoice, { cleared: startPage.cleared(), trashedID: startPage.trashed() }, s.outline));
  const homeTrashed = useShell(client, (s) => !!homeChoice && !!s.outline?.trash.some((t) => t.id === homeChoice));
  useEffect(() => {
    if (homeChoice && homeTrashed) startPage.noteTrashed(homeChoice);
  }, [homeChoice, homeTrashed]);
  const goHome = useCallback(() => navigate(homePage ? { name: "page", id: homePage } : { name: "home" }), [navigate, homePage]);
  const goHomeRef = useRef(goHome);
  goHomeRef.current = goHome;
  // Ohne AI ist Home einfach eine Seite. BSD-461: fehlt eine gewählte Home-Seite, wird eine vorhandene Seite Home
  // („Welcome to Based“, sonst die erste unter Private) – keine leere Seite „Home“ mehr. Nur ein Workspace ganz ohne
  // Seiten bekommt einmal eine. Schon angelegte Home-Seiten älterer Starts bleiben, wie sie sind.
  const creatingHome = useRef(false);
  const wantsHome = route.name === "home" || (!ai && isAiRoute(route));
  // BSD-486: ausgeblendete Ansicht (alter Tab, Lesezeichen) → Home, und die Adresse wird #home statt stehen zu bleiben.
  // Im Gast-Tab ist jede Ansicht außer den geteilten Seiten ausgeblendet; statt Home öffnet die geteilte Seite.
  const hidden = hiddenRoute(route, ai);
  useEffect(() => {
    if (!hidden) return;
    const to: Route = guest && homePage ? { name: "page", id: homePage } : { name: "home" };
    if (!sameRoute(to, history.route)) history.navigate(to, { replace: true });
  }, [hidden, history, guest, homePage]);
  // Feedback 20. 11.: Nach Löschen der Home-Seite oder „Remove as Home“ bleibt Home leer (HomePlain) – keine andere
  // Seite rückt mehr nach (homeStaysEmpty).
  const hasOutline = useShell(client, (s) => !!s.outline);
  const lacksHome = !guest && !ai && wantsHome && !homePage && ready && !welcome && !homeEmpty;
  const homeAction = missingHomeAction(syncState, readOnly);
  const existing = useShell(client, (s) => (lacksHome && s.outline ? fallbackHomePage(s.outline, s.titles) : undefined));
  // Ging das Anlegen schief, versucht es jede Änderung an der Gliederung noch einmal; sonst liest die App sie nicht.
  const retryHome = useShell(client, (s) => (lacksHome ? s.outline : undefined));
  useEffect(() => {
    if (!lacksHome || !hasOutline || creatingHome.current) return;
    if (existing) {
      startPage.set(existing, "fallback");
      return;
    }
    // A joining device must never push a synthetic page before its first pull.
    if (homeAction !== "create") return;
    creatingHome.current = true;
    void client.command<string | undefined>({ op: "createPage", title: "Home" })
      .then((id) => { if (id && startPage.get() === homeChoice && !startPage.cleared()) startPage.set(id, "fallback"); })
      .catch(() => undefined)
      .finally(() => { creatingHome.current = false; });
  }, [lacksHome, hasOutline, existing, retryHome, client, homeChoice, homeAction]);
  // Beim Verbinden mit einem Server, auf dem schon Seiten liegen, fällt die unberührte Willkommensseite weg
  // (worker/welcomePage.ts): dann ist auch der Einstieg vorbei, sonst wartete Home auf eine Seite, die es nicht gibt.
  const welcomeGone = useShell(client, (s) => !!welcome && s.ready && !!s.outline && !s.outline.nodes[welcome.page]);
  const welcomeOpen = useShell(client, (s) => !!welcome && s.ready && !!s.outline?.nodes[welcome.page] && !s.outline.trash.some((x) => x.id === welcome.page));
  useEffect(() => {
    if (welcomeGone) firstRun.done();
  }, [welcomeGone]);
  // iPhone-App: Die erste Frage bleibt stehen, bis der Workspace da ist. Kommt danach die Tour, übernimmt sie den Schirm selbst.
  const opened = !!failure || ready && hasOutline;
  useEffect(() => {
    if (!opened) return;
    const wait = setTimeout(releaseNativeStart, welcome && !failure ? 2000 : 0);
    return () => clearTimeout(wait);
  }, [opened, welcome, failure]);
  useEffect(() => installNewTabIntent(), []);
  // BSD-168: Rechtschreibprüfung (Einstellungen → My settings); contenteditable erbt `spellcheck` vom body.
  const spellCheck = useSyncExternalStore(spellCheckPref.subscribe, spellCheckPref.get);
  useEffect(() => { document.body.spellcheck = spellCheck; }, [spellCheck]);
  // BSD-244: Maustasten 4/5, ⌘←/⌘→ und Wischen; der Hinweis am Rand folgt dem Finger ohne React-Render.
  const swipeHint = useRef<HTMLDivElement>(null);
  // BSD-270: ⌘ (Strg) lange halten blendet die Kürzel-Plaketten ein
  useEffect(() => installKeyHints(window), []);
  useEffect(() => installActionKeys(window), []);
  // Tastatur überall: Pfeiltasten zwischen Bedienelementen, Seitenleiste als Liste, ⇧F10 (shell/arrowNav.ts);
  // Befehle aus dem Mac-Menü laufen über dieselben Tasten (shell/commands.ts).
  useEffect(() => installArrowNav(window), []);
  // Hülle ohne Maus (shell/goKeys.ts): g + Buchstabe springt in einen Bereich, c = Create, / = Suche, s s / s c = geteilte Ansicht.
  const goKeys = useRef<(a: GoAction) => void>(() => undefined);
  useEffect(() => installGoKeys(window, (a) => goKeys.current(a), (id) => jumpAvailable(id, ai)), [ai]);
  useEffect(() => {
    const commands = installCommands(window);
    // BSD-551: Hilfe → „Show Welcome Tour“ (menu.rs, ohne Taste) kommt über denselben Weg.
    const onCommand = (e: Event) => { const id = String((e as CustomEvent).detail); if (id === "welcomeTour") welcomeTour.show(); else commands.run(id); };
    window.addEventListener(COMMAND_EVENT, onCommand);
    return () => { window.removeEventListener(COMMAND_EVENT, onCommand); commands.dispose(); };
  }, []);
  useEffect(() => installHistoryGestures(window, history, (p) => {
    const el = swipeHint.current;
    if (!el) return;
    el.style.setProperty("--swipe", String(Math.abs(p)));
    el.dataset.side = p > 0 ? "back" : p < 0 ? "forward" : "";
  }), [history]);


  const spot = useMemo(() => spotKeeper(history), [history]);
  /** Fertig angelegt: öffnen, wenn man noch dort ist, wo man angefangen hat; sonst sagen, wo es liegt. `false`: nicht geöffnet. */
  const openMade = useCallback((id: string | undefined, here: () => boolean): boolean => {
    if (!id) return false;
    if (!here()) { client.showNotice("Your new page is ready. You’ll find it in the Library."); return false; }
    spot.opening(id);
    openPage(id);
    return true;
  }, [client, openPage, spot]);
  /** Anlegen ging nicht: sagen, warum. Die Aufrufer warten nicht auf das Ergebnis. */
  const notMade = useCallback((e: unknown): undefined => { client.showNotice(e instanceof Error && e.message ? e.message : "Couldn’t create this. Try again."); }, [client]);
  const newPage = useCallback(async (opts: { parent?: string; section?: string } = {}) => {
    // BSD-645: was man tippt, bevor der neue Titel den Fokus hat, fängt freshPage auf und gibt es dem Titel
    const token = beginFreshPage(), here = spot.mark();
    const id = await client.command<string | undefined>({ op: "createPage", ...opts, format: newPageFormat.get() }).catch((e: unknown) => {
      cancelFreshPage(token);
      return notMade(e);
    });
    if (id) noteNewPage(id);
    if (id && here()) markFreshPage(id, token);
    else cancelFreshPage(token);
    openMade(id, here);
    return id;
  }, [client, spot, openMade, notMade]);

  const newDatabase = useCallback(async () => {
    const token = beginFreshPage(), here = spot.mark();
    const id = await client.command<string | undefined>({ op: "createDatabase", title: "Untitled database" }).catch((e: unknown) => {
      cancelFreshPage(token);
      return notMade(e);
    });
    // BSD-617: wie eine neue Seite (BSD-482) – die Schreibmarke steht im Titel, wer gleich tippt, benennt sie.
    if (id && here()) markFreshPage(id, token);
    else cancelFreshPage(token);
    openMade(id, here);
  }, [client, spot, openMade, notMade]);
  useEffect(() => (ready && !isGuest() ? watchNewPages(client, history) : undefined), [ready, client, history]);

  // Aufgaben-Tracker (Elija 11.12.2026): Datenbank „Tasks“ mit Status, Priorität, Fälligkeit und Projekt, fertig eingerichtet.
  const newTaskTracker = useCallback(async () => {
    const here = spot.mark();
    const id = await client.command<string | undefined>({ op: "createDatabase", title: "Tasks", template: "tasks" }).catch(notMade);
    openMade(id, here);
  }, [client, spot, openMade, notMade]);

  const newFromTemplate = useCallback(async (template: StarterTemplateID) => {
    const here = spot.mark();
    const id = await client.command<string | undefined>({ op: "addStarterTemplate", template }).catch(notMade);
    openMade(id, here);
  }, [client, spot, openMade, notMade]);

  /** #1048: dieselben Ziele wie im Einstieg, jederzeit. Gibt es die Seite schon, geht sie wieder auf; im Papierkorb fragt Based. */
  const [trashedGoal, setTrashedGoal] = useState<{ goal: FirstGoalID; title: string }>();
  const openGoal = useCallback(async (goal: FirstGoalID, trashed?: TrashedChoice) => {
    const here = spot.mark();
    const answer = await client.command<GoalAnswer>({ op: "startGoal", goal, ...(trashed ? { trashed } : {}) });
    if ("page" in answer) openMade(answer.page, here);
    else setTrashedGoal({ goal, title: answer.trashed });
  }, [client, spot, openMade]);
  const startGoal = useCallback((goal: FirstGoalID) => openGoal(goal).catch(notMade), [openGoal, notMade]);

  const newBoard = useCallback(async () => {
    const here = spot.mark();
    const id = await client.command<string | undefined>({ op: "createBoard" }).catch(notMade);
    openMade(id, here);
  }, [client, spot, openMade, notMade]);

  const newMeeting = useCallback(async () => {
    const here = spot.mark();
    const id = await client.command<string | undefined>({ op: "createMeetingPage" }).catch(notMade);
    openMade(id, here);
  }, [client, spot, openMade, notMade]);
  // „Write anywhere“ (Mac-App, opt-in): Tastenkürzel in jedem Programm; geschrieben wird hier, mit Modell und
  // Gedächtnis. Eigener Chunk – der Browser und die Handy-Hülle laden ihn nie.
  useEffect(() => {
    if (!isTauri() || isPageWindow()) return;
    let stop: (() => void) | undefined, gone = false;
    void import("./desktop/anywhereStart.js").then((m) => {
      if (gone) return;
      stop = m.startAnywhereService(client);
    }, () => undefined);
    return () => {
      gone = true;
      stop?.();
    };
  }, [client]);

  // Feedback 18. 11.: Mac-App – startet eine Meeting-App (Zoom, Teams, Meet …) das Mikrofon, fragt ein kleines Fenster
  // oben rechts, ob Based transkribieren soll. „Start transcribing“: neues Meeting, Fenster nach vorn, Aufnahme läuft.
  useEffect(() => {
    if (!isTauri() || isPageWindow() || !meetingHost()) return;
    // Endet das Gespräch, während die Seite noch entsteht, beginnt danach keine Aufnahme mehr.
    let attempt = 0;
    const stop = startMeetingDetection({
      enabled: () => meetingDetectPref.get(),
      recording: () => meetingHost()?.getState().recording === true,
      onStart: () => void (async () => {
        const mine = ++attempt;
        await bringToFront();
        if (mine !== attempt) return;
        const id = await client.command<string | undefined>({ op: "createMeetingPage" });
        if (!id || mine !== attempt) return;
        openPage(id);
        await meetingHost()?.startOnPage(id);
      })(),
      onCallEnded: () => { if (!meetingAutoStopPref.get()) return; attempt++; void meetingHost()?.stop(); },
    });
    return () => { attempt++; stop(); };
  }, [client, openPage]);

  // Etappe 1: based://-Links von außen (Mac-App) öffnen das Ding.
  useEffect(() => onOpenLinks((link) => {
    const ref = objectFromLink(link);
    const r = ref ? routeOfObject(ref) : undefined;
    if (r) history.navigate(r);
  }), [history]);
  // Öffnen und Link kopieren für Objekt-Befehle: Rechtsklick und Aktionen in ⌘K (gleiche Liste, shell/objects.ts).
  const objectCtx = useMemo<ObjectContext>(() => ({
    open: (r: Route, how?: "tab" | "split") => (how === "tab" ? void history.openTab(r, { background: true }) : how === "split" ? history.openBeside(r) : navigate(r)),
    copy: (text: string) => void copyWithNote(text),
  }), [history, navigate]);
  useEffect(() => { setObjectContext(objectCtx); return () => setObjectContext(undefined); }, [objectCtx]);
  // Rechtsklick (Plan „Based benutzbar machen“, Etappe 1): auf einem Ding (Zeile mit `data-object`) dessen Befehle,
  // gleich in jedem Bereich; auf freier Fläche nur, was dort passt (Apple HIG: Kontextmenüs zeigen nur Passendes –
  // Zurück/Vor/Einstellungen stehen im Kopf und im Menü „Go“). In Textfeldern stehen nur die Text-Einträge.
  useEffect(() => registerContextItems((info) => {
    if (info.editable || info.selection) return [];
    // Auf einem Board gilt nur das Menü des Boards (Elija 17.11.: Menüs je Seitentyp).
    if (info.target.closest(".wb-root")) return [];
    const hit = objectAt(info.target);
    if (hit) {
      return objectMenu(hit.ref, hit.el, objectCtx, hit.route).map((a) => ("separator" in a ? a : { label: a.label, ...(a.icon ? { icon: a.icon } : {}), ...(a.hint ? { hint: a.hint } : {}), ...(a.destructive ? { danger: true } : {}), run: a.run }));
    }
    const mod = shortcutLabel;
    const apple = /Mac|iPhone|iPad/.test(navigator.platform);
    return [
      { label: "Search…", icon: "search", hint: mod("K", { apple }), run: () => setQuickFind(true) },
      ...(guestAllowsShortcut("newPage") ? [{ label: "New page", icon: "page", hint: apple ? "⌥⌘N" : "Ctrl+Alt+N", run: () => void newPage() }] : []),
    ];
  }), [history, newPage, objectCtx]);
  // BSD-204: Kürzel (shell/shortcuts.ts) und Befehlspalette „New…“ (⌘N).
  const [captureOpen, setCaptureOpen] = useState(false);
  const filingOpen = useSyncExternalStore(ideaFiling.subscribe, ideaFiling.get);
  const devView = useSyncExternalStore(devViewPref.subscribe, devViewPref.get);
  const newShortcut = useRef<() => void>(() => {});
  const [importing, setImporting] = useState<false | "pick" | "notion">(false);
  // BSD-317: unfertigen Notion-Import nach dem Start anbieten (Seitenleiste zeigt „Import paused“).
  useEffect(() => { if (ready) void hybridImport.restore(client); }, [client, ready]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // WebKit (Mac-App) navigiert bei ⌫/Entf ohne Textfeld im Fokus zurück – unser Router hängt an der
      // Browser-Historie, also sprang man nach dem Löschen von Blöcken/Zeilen auf die vorige Seite.
      if ((e.key === "Backspace" || e.key === "Delete") && !isTextTarget(e.target)) { e.preventDefault(); return; }
      if (e.key === "F6" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        // BSD-238: Bereiche per Tastatur (Seitenleiste → Kopfzeile → Seite).
        if (cycleRegion(document, e.shiftKey ? -1 : 1)) e.preventDefault();
        return;
      }
      const a = matchShortcut(e);
      // Gast-Tab: nur suchen, lesen, sich bewegen (shell/guestScope.ts); der Rest bleibt beim Browser.
      if (!a || !guestAllowsShortcut(a.kind)) return;
      // ⌥⌘5 kann eine Klammer schreiben und im Text zugleich eine Überschrift setzen: Dann hat der Editor sie genommen.
      if (e.altKey && e.defaultPrevented && (a.kind === "back" || a.kind === "forward")) return;
      // BSD-310: ⌘W in der Desktop-App ans Menü durchlassen (kein preventDefault), sonst kommt „Close Tab“ nie an.
      if (menuOwnsShortcut(a, isTauri())) return;
      if (browserOwnsShortcut(a, hasAddressBar())) return;
      if (a.kind === "find" || a.kind === "findStep") {
        // BSD-206: auf Seiten hört die Seite selbst zu (PageView); in einem Bereich ist es seine Suche, wie „/“.
        if (history.route.name !== "page") { if (a.kind === "find" && !e.defaultPrevented && openAreaSearch()) e.preventDefault(); return; }
        const ev = new CustomEvent(FIND_EVENT, { detail: a, cancelable: true });
        if (!window.dispatchEvent(ev)) e.preventDefault();
        return;
      }
      e.preventDefault();
      switch (a.kind) {
        // Sofort zeichnen, damit das Suchfeld den Fokus hat, bevor die nächste Taste kommt (schnelles Tippen nach ⌘K).
        case "quickFind": flushSync(() => { setPalette(false); setQuickFind((v) => !v); }); break;
        case "voiceNote": if (!e.repeat) toggleVoiceNote(); break;
        case "palette": if (!e.repeat) newShortcut.current(); break;
        case "newPage": void newPage(); break;
        // BSD-421: ⌘, in den Einstellungen geht zurück, wo man war
        case "settings":
          if (history.route.name !== "settings") navigate({ name: "settings" });
          else history.leaveSettings();
          break;
        case "toggleTheme": {
          const cur = appearanceStore.get();
          setAppearance({ ...cur, theme: effectiveTheme(cur) === "dark" ? "light" : "dark" });
          break;
        }
        // ⌘T/⌘W: auch der letzte Tab – dann öffnet die Startseite, die App bleibt offen.
        case "newTab": history.openTab(); break;
        case "closeTab": history.close(); break;
        case "cycleTab": history.cycle(a.delta); break;
        case "tab": {
          const tabs = history.tabs;
          const t = a.index < 0 ? tabs[tabs.length - 1] : tabs[a.index];
          if (t) history.activate(t.id);
          break;
        }
        case "back": history.back(); break;
        case "forward": history.forward(); break;
        case "reportProblem": void startReport(); break;
        case "shortcuts": setQuickFind(false); setPalette(false); setSheet((v) => !v); break;
        case "home": goHomeRef.current(); break;
        case "focusSidebar":
          // Ausgeblendete Seitenleiste erst zeigen (⌘\ über denselben Weg wie die Taste), dann hinein.
          if (!toggleSidebarFocus(document)) {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", code: "Backslash", metaKey: e.metaKey, ctrlKey: e.ctrlKey, bubbles: true }));
            requestAnimationFrame(() => requestAnimationFrame(() => toggleSidebarFocus(document)));
          }
          break;
        case "copyLink": {
          // Die Zeile mit dem Fokus, sonst was offen ist. Der Link gibt nichts frei: öffnen kann ihn, wer den Workspace hat, auch eine KI-App über MCP (`open_link`).
          const at = document.activeElement;
          const ref = (isTextTarget(at) ? undefined : objectAt(at)?.ref) ?? objectOfRoute(history.route);
          if (ref) void copyWithNote(linkOf({ type: ref.type, id: ref.id }));
          else copyNote("Open a page or choose an item to copy its link.");
          break;
        }
        case "openParent": {
          const r = history.route;
          if (r.name !== "page") break;
          const parent = parentPage(client.getState().outline, r.id);
          if (parent) navigate({ name: "page", id: parent });
          // Datenbank-Zeilen stehen nicht in der Seitenleisten-Struktur: der Worker kennt ihre Datenbankseite.
          else {
            const here = spot.mark();
            void client.command<string[]>({ op: "pageAncestors", id: r.id }).then((up) => { const p = up.at(-1); if (p && here()) navigate({ name: "page", id: p }); }, () => undefined);
          }
          break;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    // BSD-319: Mac-App, Menü Hilfe → „Report a Problem…“ (⇧⌘B liegt dort als Menükürzel)
    const onReport = () => void startReport();
    window.addEventListener(REPORT_PROBLEM_EVENT, onReport);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(REPORT_PROBLEM_EVENT, onReport);
    };
  }, [history, newPage, setAppearance, navigate, client, spot]);

  // BSD-256: Standardreihenfolge, Ziffern 1–9 wählen direkt (1 Page, 2 AI chat, 3 Meeting notes, 4 Database).
  // Ein Gast legt über die Hülle nichts an (shell/guestScope.ts): die Liste ist leer, „Create“ und ⌘N gibt es nicht.
  const commands: PaletteCommand[] = !guestAllowsCommand("create") ? [] : [
    { id: "page", title: "New page", hint: "Mod+Alt+N", icon: "page", keywords: "document note", run: () => void newPage() },
    ...(ai ? [{ id: "chat", title: "New AI chat", hint: "Mod+J", icon: "chat", keywords: "ai agent ask", run: () => navigate({ name: "chat" }, { then: () => requestCreate("chat", history.activeID) }) } satisfies PaletteCommand] : []),
    ...(commandVisible("meeting") ? [{ id: "meeting", title: "New meeting notes", icon: "mic", keywords: "meeting record transcribe notes", run: () => void newMeeting() } satisfies PaletteCommand] : []),
    { id: "database", title: "New database", icon: "database", keywords: "table board", run: () => void newDatabase() },
    // Jede Objektart, nicht nur Seiten (Elijá, 13.12.2026): der Bereich öffnet und legt dort an (shell/createIntent.ts).
    // Nach den festen Ziffern 1–4, damit sie bleiben.
    ...(inboxOn ? [{ id: "capture", title: "New idea", icon: "edit", keywords: "save to inbox file photo idea record clipboard capture screenshot link", run: () => { holdTyping(); setCaptureOpen(true); } } satisfies PaletteCommand] : []),
    ...createCommands(ai, (r, kind) => { navigate(r, { then: () => { if (kind !== "file") holdTyping(); requestCreate(kind, history.activeID); } }); }),
    ...(commandVisible("apps") ? [{ id: "app", title: "New app", icon: "apps", keywords: "builder crm sales team custom", run: () => navigate({ name: "apps" }, { then: () => requestCreate("app") }) } satisfies PaletteCommand] : []),
    { id: "import", title: "Import…", icon: "library", keywords: "markdown notion html csv", run: () => setImporting("pick") },
    // BSD-264: Board-Seite (auf beta ausgeblendet, solange es nur die Fläche gibt); nach „Import…“, damit die Ziffern 1–5 bleiben
    ...(commandVisible("board") ? [{ id: "board", title: "New board", icon: "board", keywords: "whiteboard canvas draw sticky", run: () => void newBoard() } satisfies PaletteCommand] : []),
    ...(commandVisible("meeting") ? [{ id: "voice-note", title: "Record a voice note", icon: "mic", keywords: "audio idea memo dictate record sprachnotiz", hint: "Mod+Alt+Shift+M", run: toggleVoiceNote } satisfies PaletteCommand] : []),
    // Aufgaben-Tracker: fertige Datenbank mit Status, Priorität, Fälligkeit, Projekt (nach den festen Ziffern 1–5; nicht
    // auf beta, dort bleibt die Liste, wie sie ist). Heißt „project tracker“, damit „tasks“ + Enter die Vorlage Tasks trifft.
    ...(CHANNEL !== "beta" ? [{ id: "task-tracker", title: "New project tracker", icon: "database", keywords: "priorities kanban roadmap todo", run: () => void newTaskTracker() } satisfies PaletteCommand] : []),
    // Alle Vorlagen, auch die eigenen (28.12.2026); darunter wie bisher die vier Startvorlagen ohne Umweg.
    ...(commandVisible("templates") ? [{ id: "templates", title: "Start from a template…", icon: "template", keywords: "gallery starter example", run: () => navigate({ name: "templates" }) } satisfies PaletteCommand] : []),
    // BSD-436: Startvorlagen auch später (wie im Willkommensbildschirm), oben unter Private
    ...STARTER_TEMPLATES.map((t) => ({ id: "template-" + t.id, title: `${t.title} template`, icon: t.icon as IconName, keywords: "template starter", run: () => void newFromTemplate(t.id) }) satisfies PaletteCommand),
    ...(commandVisible("tasks") ? FIRST_GOALS.map((g) => ({ id: "goal-" + g.id, title: `${g.title} (example)`, icon: g.icon as IconName, keywords: "first task example start", run: () => void startGoal(g.id) }) satisfies PaletteCommand) : []),
  ];

  // The sidebar and C always open the palette, including after assigning a direct action.
  newShortcut.current = () => {
    if (!palette.get() && !quickFind.get() && !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) {
      const { direct } = readBindings(commands);
      const command = direct && commands.find(c => c.id === direct);
      if (command) { command.run(); return; }
    }
    flushSync(() => { setQuickFind(false); setPalette(v => !v); });
  };

  // Für Home dieselben Objekte, solange dieselben Befehle da sind (Home ist `memo`): ausgeführt wird immer der jüngste.
  const latest = useRef({ commands, newPage, newDatabase });
  latest.current = { commands, newPage, newDatabase };
  const commandKey = commands.map((c) => `${c.id}\n${c.title}\n${c.hint ?? ""}\n${c.icon}\n${c.keywords ?? ""}`).join("\n");
  const forHome = useMemo(() => ({
    commands: latest.current.commands.map((c): PaletteCommand => ({ ...c, run: () => latest.current.commands.find((x) => x.id === c.id)?.run() })),
    newPage: () => void latest.current.newPage(),
    newDatabase: () => void latest.current.newDatabase(),
    importPages: () => setImporting("pick"),
    quickFind: () => setQuickFind(true),
  }), [commandKey]);

  goKeys.current = (a) => {
    if (a.kind === "create") { if (guestAllowsCommand("create")) { setQuickFind(false); setPalette(true); } }
    else if (a.kind === "search") { if (!openAreaSearch()) setQuickFind(true); }
    else if (a.kind === "shortcuts") setSheet(true);
    else if (a.kind === "closeSplit") history.closeSplit();
    else if (a.kind === "otherPane") { const sp = history.split; if (sp) { const to = sp.active === "left" ? "right" : "left"; history.activate(sp[to].id); document.querySelector<HTMLElement>(`.panel[data-pane=${to}]`)?.focus(); } }
    else if (a.id === "search") setQuickFind(true);
    else if (a.id === "home") goHome();
    else if (a.id === "meetings") navigate({ name: "meetings" });
    else navigate(navRoute(a.id));
  };

  // Eine Fläche für eine Route. In der geteilten Ansicht (history.split) gibt es zwei davon nebeneinander; `main` ist
  // die aktive Hälfte (oder die einzige Fläche), `paneHistory` der Verlauf des Tabs, den die Fläche zeigt.
  // Ein Bereich bekommt den Zustand über `live` und zeichnet nur neu, wenn sich etwas ändert, das er liest.
  const live = (area: string, screen: (state: ShellState) => ReactNode) => <LiveState key={area} client={client}>{screen}</LiveState>;
  const screenFor = (route: Route, paneHistory: PaneHistory, main: boolean) => {
    const wantsHome = route.name === "home" || (!ai && isAiRoute(route));
    const hidden = hiddenRoute(route, ai);
    // Am Telefon steht die Suche in der Leiste, eine je Bildschirm.
    const headerAction = main && !phone && !split && !isGuest() ? <SplitMenu route={route} ai={ai} homePage={homePage} onSplit={(r) => history.dock({ route: r }, "right")} /> : null;
    let screen;
  if (failure) {
    screen = (
      <div className="content"><div className="column">
        <h1 className="t-title">Based couldn't open your workspace</h1>
        <p className="t-desc">{failure}</p>
        <p><RetryOpen /></p>
      </div></div>
    );
  } else if (tourOpen && main) {
    screen = <WelcomeTourScreen onClose={welcomeTour.close} onNavigate={navigate} />;
  } else if (route.name === "page") {
    screen = live("page", (state) => <PageView splitMenu={headerAction} key={route.id} client={client} state={state} pageID={route.id} history={paneHistory} onOpenPage={openPage} onNavigate={navigate} focusBlock={route.block} />);
  } else if (route.name === "trash") {
    screen = live("trash", (state) => <Trash client={client} state={state} onOpenPage={openPage} />);
  } else if (!guest && !ai && wantsHome && !welcomeOpen) {
    // Ohne AI: Home zeigt die Home-Seite (oder lädt, bis sie angelegt ist); AI-Routen (alte Tabs, Links) landen hier.
    screen = homePage
      ? live("page", (state) => <PageView splitMenu={headerAction} key={homePage} client={client} state={state} pageID={homePage} history={paneHistory} onOpenPage={openPage} onNavigate={navigate} />)
      : ready && (homeEmpty || homeAction === "choose")
        ? live("homePlain", (state) => <HomePlain state={state} onNewPage={() => void newPage()} onQuickFind={() => setQuickFind(true)} />)
        : <div className="screen-loading" role="status" aria-label="Loading" />;
  } else if (hidden) {
    // Beta-Gate (BSD-486): ausgeblendete Ansicht – der Effekt oben schreibt gleich auf #home um. Im Gast-Tab auf die
    // geteilte Seite; ist (noch) nichts geteilt, steht das da, mit dem Weg hinaus.
    screen = guest && ready && hasOutline && !homePage ? <GuestEmpty /> : <div className="screen-loading" role="status" aria-label="Loading" />;
  } else if (route.name === "chat") {
    screen = <ChatPage client={client} history={history} route={route} />;
  } else if (route.name === "tasks") {
    screen = live("tasks", (state) => <TasksScreen request={route.request} client={client} state={state} onReview={request => navigate({ name: "notifications", request })} onOpenProject={(id) => navigate({ name: "project", id })} />);
  } else if (route.name === "team" && route.tab === "projects") {
    screen = live("projects", (state) => <Projects client={client} state={state} onNavigate={navigate} />);
  } else if (route.name === "team") {
    screen = live("team", (state) => <TeamScreen client={client} state={state} onNavigate={(r) => { if (phone && r.name === "team" && !r.item && !r.plan) history.navigate(r, { replace: true }); else navigate(r); }} planID={route.plan} tabID={route.tab} itemID={route.item} />);
  } else if (route.name === "mail") {
    screen = <MailScreen client={client} onNavigate={navigate} threadId={route.thread} />;
  } else if (route.name === "calendar") {
    screen = <CalendarScreen client={client} onNavigate={navigate} eventID={route.event} onSettle={settle} />;
  } else if (route.name === "calls") {
    screen = live("calls", (state) => <CallsScreen key="recordings" initialFilter={route.voice ? "voice" : "meetings"} client={client} state={state} onNavigate={navigate} onOpenPage={openPage} />);
  } else if (route.name === "call") {
    screen = live("call", (state) => <CallScreen key={route.id} client={client} state={state} callID={route.id} viewID={route.view} onSettle={settle} onNavigate={navigate} onOpenPage={openPage} />);
  } else if (route.name === "apps") {
    screen = live("apps", (state) => <AppsScreen client={client} state={state} onNavigate={navigate} />);
  } else if (route.name === "app") {
    screen = live("app", (state) => <AppScreen key={route.id} client={client} state={state} appID={route.id} pageID={route.page} rowID={route.row} onSettle={settle} onNavigate={navigate} onOpenPage={openPage} />);
  } else if (route.name === "customers") {
    screen = live("customers", (state) => <CustomersScreen client={client} state={state} view={route.view} onNavigate={navigate} onOpenPage={openPage} />);
  } else if (route.name === "customer") {
    screen = live("customer", (state) => <CustomerScreen key={route.id} client={client} state={state} recordID={route.id} tabID={route.tab} onSettle={settle} onNavigate={navigate} onOpenPage={openPage} />);
  } else if (route.name === "connections") {
    screen = <ConnectionsScreen client={client} navigate={navigate} setup={route.setup} />;
  } else if (route.name === "notifications" || (route.name === "foryou" && !route.at)) {
    screen = live("notifications", (state) => <NotificationsScreen request={route.name === "notifications" ? route.request : undefined} showSuggestions={ai && commandVisible("foryou")} client={client} state={state} onNavigate={navigate} />);
  } else if (route.name === "foryou") {
    screen = live("forYou", (state) => <ForYouScreen client={client} state={state} onNavigate={navigate} />);
  } else if (route.name === "drive") {
    screen = live("drive", (state) => <DriveScreen client={client} state={state} route={route} onNavigate={navigate} onLibrary={() => navigate({ name: "library" })} onConnectGoogle={() => { connectIntent.set("tool:google-drive"); navigate({ name: "connections" }); }} />);
  } else if (route.name === "coding") {
    screen = <CodingScreen client={client} session={route.session} task={route.task} onNavigate={navigate} />;
  } else if (route.name === "agent") {
    const detail = live("agentDetail", (state) => <AgentDetailScreen key={route.id} client={client} state={state} runID={route.id} onNavigate={navigate} onOpenPage={openPage} />);
    screen = route.log ? detail : <RunRoute key={route.id} client={client} runID={route.id} onRow={(id) => history.navigate({ name: "page", id }, { replace: true })}>{detail}</RunRoute>;
  } else if (route.name === "project") {
    screen = live("projectDetail", (state) => <ProjectDetailScreen key={route.id} client={client} state={state} projectID={route.id} showDetails={appearance.agentDetails} onNavigate={navigate} onOpenPage={openPage} />);
  } else if (route.name === "library") {
    screen = live("library", (state) => <Library onNewPage={() => void newPage()} client={client} state={state} onOpenPage={openPage} onSwitch={(to) => navigate(to === "customers" ? { name: "customers", view: "pipelines" } : { name: to })} />);
  } else if (route.name === "templates") {
    screen = live("templates", (state) => <TemplatesScreen client={client} state={state} page={route.from} onNavigate={navigate} onOpenPage={openPage} />);
  } else if (route.name === "graph") {
    screen = live("graph", (state) => <Graph client={client} state={state} onOpenPage={openPage} onSwitch={(to) => navigate(to === "customers" ? { name: "customers", view: "pipelines" } : { name: to })} />);
  } else if (route.name === "meetings" && commandVisible("calls")) {
    // 13.12.2026: Meeting-Notizen und Calls sind dieselben Meeting-Blöcke – eine Liste unter Calendar statt zwei Stellen.
    screen = live("calls", (state) => <CallsScreen key="recordings" initialFilter="meetings" client={client} state={state} onNavigate={navigate} onOpenPage={openPage} />);
  } else if (route.name === "meetings") {
    screen = live("meetings", (state) => <Meetings client={client} state={state} onOpenPage={openPage} onSwitch={(to) => navigate(to === "customers" ? { name: "customers", view: "pipelines" } : { name: to })} onNewMeeting={() => void newMeeting()} />);
  } else if (route.name === "settings") {
    screen = live("settings", (state) => <Settings page={route.page} value={appearance} onChange={setAppearance} client={client} state={state} onNavigate={navigate} onClose={() => history.leaveSettings()} />);
  } else if (welcome && welcomeOpen) {
    screen = <Welcome client={client} pending={welcome} onOpenPage={openPage} onNavigate={navigate} onImport={() => setImporting("pick")} />;
  } else {
    screen = live("home", (state) => <Home entry={route} client={client} showDetails={appearance.agentDetails} state={state} onOpenPage={openPage} onNavigate={navigate} onNewPage={forHome.newPage} onNewDatabase={forHome.newDatabase} onImport={forHome.importPages} onQuickFind={forHome.quickFind} commands={readOnly ? NO_COMMANDS : forHome.commands} />);
  }
    // Ein Seitenkopf für alle Bereiche (13.12.2026): Zurück/Vor und Pfad wie über einer Seite. Seiten und Settings
    // haben ihren eigenen Kopf; die Willkommensseite und Home als Seite auch.
    const ownHead = route.name === "page" || route.name === "settings" || (!ai && wantsHome) || (guest && hidden) || !!failure || (tourOpen && main) || hidden
      || (route.name === "home" && !!welcome);
    const head = !ownHead ? <AreaTopbar route={route} history={paneHistory} onNavigate={navigate} splitMenu={headerAction} /> : null;
    // Ort im Bereich als Schritt des Verlaufs (shell/areaView.tsx). Nur die aktive Hälfte wechselt ihn.
    const place: AreaView = {
      at: "at" in route ? route.at : undefined,
      go: (at, opts) => {
        if (!main || (route.name !== "tasks" && route.name !== "mail" && route.name !== "foryou" && route.name !== "notifications")) return;
        const to: Route = { name: route.name === "foryou" && !route.at ? "notifications" : route.name, ...(at ? { at } : {}) };
        if (opts?.settle || phone) history.navigate(to, { replace: true });
        else navigate(to);
      },
    };
    // Ging der Workspace nicht auf, hat diese Meldung Vorrang vor einer Ansicht, die schon vorher nicht laden konnte.
    return <AreaViewContext.Provider value={place}><ActivePane.Provider value={main}><ViewBoundary area={route.name} reset={JSON.stringify([route, failure])}>{head}{screen}</ViewBoundary></ActivePane.Provider></AreaViewContext.Provider>;
  };

  return (
    <div className="shell" data-route={route.name} data-settings={route.name === "settings" && !tourOpen ? "" : undefined} data-phone={phone ? "" : undefined} data-testid="based-root" data-ready={ready ? "" : undefined}>
      <ShellSync client={client} route={route} inboxOn={inboxOn} onNavigate={navigate} />
      {!phone || route.name === "page" ? <Sidebar split={!!split} client={client} route={route} homePage={homePage} onHome={goHome} onNavigate={navigate} onOpenPage={openPage} onNewPage={newPage} onQuickFind={() => setQuickFind(true)} onCreate={() => {
        const at = phone && document.querySelector("[data-testid=rail-create], [data-testid=sidebar-create]");
        if (at) { window.dispatchEvent(new CustomEvent(PHONE_CREATE, { detail: at })); return; }
        setQuickFind(false);
        setPalette(true);
      }} onImportStatus={() => setImporting("notion")} advanced={appearance.agentDetails} ai={ai} /> : null}
      {!phone ? <AreaColumn /> : null}
      <main className="main" {...dockHandlers(history)}>
        {!phone ? <TabBar history={history} client={client} /> : null}
        {outdated ?
          <div role="alert" className="t-desc">An older Based window is managing this workspace. Save your work, close the other Based windows and reload to finish updating.</div> : null}
        {live("syncDenied", ({ status }) => <SyncDenied status={status} route={route} onNavigate={navigate} />)}
        {live("storageAlert", ({ status }) => <StorageAlert client={client} status={status} onNavigate={navigate} onImport={() => setImporting("pick")} />)}
        <div className={"panes" + (split ? " split" : "")} data-testid={split ? "split" : undefined}>
          {(split ? [split.left, split.right] : [{ id: activeTab, route }]).map((t, i) => {
            const side = i === 0 ? "left" : "right";
            const on = !split || split.active === side;
            // Keep the same keyed panel mounted while opening, moving or closing its neighbor.
            const take = on ? {} : paneTake(() => history.activate(t.id));
            return (
              <div key={t.id} className="panel" role={split ? "region" : undefined} aria-label={split ? (i === 0 ? "Left pane" : "Right pane") : undefined}
                tabIndex={-1} data-pane={split ? side : undefined} data-active={split && on ? "" : undefined} data-key-area={KEY_AREA[t.route.name]}
                onScroll={keepPanelStill} {...take}>
                <Suspense fallback={<div className="screen-loading" role="status" aria-label="Loading" />}>
                  <PaneTab.Provider value={t.id}>{screenFor(t.route, split ? history.pane(t.id) : history, on)}</PaneTab.Provider>
                  {on && <RouteFocus route={t.route} />}
                </Suspense>
                {phone && on && nativeScreens() ? <NativePanel route={t.route} /> : null}
                <div className="area-keys" />
              </div>
            );
          })}
          {split ? <PaneDivider storageKey="based.splitShare" /> : null}
        </div>
        <div ref={swipeHint} className="swipe-hint" aria-hidden="true" data-side="">
          <span className="swipe-back"><Icon name="back" size={18} /></span>
          <span className="swipe-forward"><Icon name="forward" size={18} /></span>
        </div>
      </main>
      {phone && !guest && !failure ? (
        live("phoneBar", ({ agents }) => <PhoneBar client={client} writable={ready && !readOnly && !isGuest()} history={history} route={route} ai={ai} advanced={appearance.agentDetails}
          notifications={agents?.notifications} onHome={goHome} onNavigate={navigate} onSearch={() => setQuickFind(true)}
          create={readOnly ? undefined : commands} />)
      ) : null}
      {phone && guest ? live("nativeGuest", ({ titles }) => <NativeGuest route={route} home={homePage} title={(homePage && titles.get(homePage)) || ""} onNavigate={navigate} onSearch={() => setQuickFind(true)} />) : null}
      {!guest ? <PhoneAskSheet client={client} phone={phone} ai={ai} route={route} create={readOnly ? undefined : commands} onNavigate={navigate} /> : null}
      {!guest ? live("captureHost", ({ agents }) => <PhoneCaptureHost inbox={route.name === "notifications"} openRecording={false} writable={ready && !readOnly} notifications={agents?.notifications}
        openPage={openPage} openInbox={() => navigate({ name: "notifications" })} />) : null}
      <VoiceNote client={client} enabled={ready && !readOnly && !isGuest()} recover={!phone && !isIdeaWindow()} onSaved={openPage} />
      {ai ? <ChatHost client={client} history={history} route={route} homePage={homePage} quiet={!!failure} /> : null}
      <Notice notice={assignmentError ?? notice} onDismiss={assignmentError ? dismissAssignmentError : client.dismissNotice} />
      <PromptHost />
      {phone && nativeScreens() ? <NativeDialogs /> : null}
      {ready && !isGuest() ? <EventReminders client={client} enabled onOpen={(event) => navigate({ name: "calendar", event: event.id })} /> : null}
      {live("serverChange", ({ status }) => <ServerChangeDialog client={client} status={status} />)}
      {live("goneOnServer", ({ status }) => <GoneOnServerDialog client={client} status={status} onOpen={(id) => navigate({ name: "page", id })} />)}
      {trashedGoal ? <TrashedGoal title={trashedGoal.title} onChoose={(choice) => openGoal(trashedGoal.goal, choice)} onClose={() => setTrashedGoal(undefined)} /> : null}
      {captureOpen ? <CaptureDialog client={client} onClose={(id) => { setCaptureOpen(false); if (id) navigate({ name: "notifications" }); }} /> : null}
      <Shown when={palette}>{() => <NewPalette commands={commands} onClose={() => setPalette(false)} />}</Shown>
      {devView ? <DevOverlay onClose={() => devViewPref.set(false)} /> : null}
      <Shown when={sheet}>{() => <ShortcutSheet ai={ai} commands={commands} onClose={() => setSheet(false)} />}</Shown>
      <ShortcutHud ai={ai} commands={commands} />
      <div className="shell-cards" />
      <ReportProblemHost onOpenDiagnostics={() => history.navigate({ name: "settings", page: "diagnostics" })} />
      <PageUndo client={client} onOpenPage={openPage} />
      <CopyNote />
      {importing ? <ImportDialog client={client} initial={importing} onClose={() => setImporting(false)} onOpenPage={openPage}
        // Aus dem Schritt „context“ geöffnet, geht der Einstieg danach weiter; er endet nur mit der Wahl am Ende.
        onImported={welcome && (welcome.step ?? "start") === "start" ? () => { void client.command({ op: "addWelcomeGuides", parent: welcome.page }).catch(() => undefined); firstRun.done(); firstDays.start(); } : undefined} /> : null}
      {filingOpen && !isGuest() ? <IdeaFilingHost client={client} onClose={ideaFiling.close} /> : null}
      {pick ? live("pick", ({ titles, outline }) => <QuickFind client={client} titles={titles} outline={outline} recent={recent} onOpen={(id) => pick.resolve(id)} onClose={() => pick.resolve(undefined)} />) : null}
      <Shown when={quickFind}>{() => live("quickFind", (state) => <QuickFind desktop={!phone} places={phone && !guest ? phonePlaces(phoneNavigation({ ai, advanced: appearance.agentDetails }, phoneShortcut.get()).places, homePage, state.titles) : undefined} client={client} titles={state.titles} outline={state.outline} recent={recent} currentPage={route.name === "page" ? { id: route.id, title: state.titles.get(route.id) || "Untitled" } : undefined} onOpen={(id, block) => { setQuickFind(false); navigate({ name: "page", id, ...(block ? { block } : {}) }); }} onClose={() => setQuickFind(false)}
        // Gast-Tab: die Suche findet nur die geteilten Seiten – keine Befehle, keine anderen Dinge des Workspace.
        {...(guest ? {} : { objects: objectCtx, create: readOnly ? [] : commands })}
        onCommand={(id) => {
          setQuickFind(false);
          const team = parseTeamCommand(id, state.agents);
          if (team) {
            if (team.kind === "watch") navigate({ name: "agent", id: team.runID, log: true });
            else if (team.kind === "run") void client.agents({ op: "runSchedule", id: team.scheduleID }).then(() => navigate({ name: "team" }), (e: unknown) => client.showNotice(e instanceof Error && e.message ? e.message : "Couldn’t run this routine. Try again."));
            else if (team.kind === "hand" && ai && !isGuest() && !readOnly) {
              void client.agents<DelegateResult>({ op: "delegate", to: { agentID: MAIN_AGENT_ID }, text: team.task }).then(result => {
                if (result.status === "rejected") setAssignmentError({ id: Date.now(), message: result.message });
                else navigate({ name: "agent", id: result.run.id });
              }, () => setAssignmentError({ id: Date.now(), message: "Couldn’t assign the task. Check your workspace." }));
            } else if (team.kind === "hand") setAssignmentError({ id: Date.now(), message: "Assignment is unavailable in this workspace." });
            else { requestAssign(team); navigate({ name: "team" }); }
            return;
          }
          const quick = parseQuickCommand(id);
          if (quick) {
            if ("create" in quick) commands.find((c) => c.id === quick.create)?.run();
            else { requestSettingsSection(quick.section); navigate(quick.route); }
            return;
          }
          if (id.startsWith(OPEN_LINK)) {
            const ref = objectFromLink(id.slice(OPEN_LINK.length));
            const r = ref ? routeOfObject(ref) : undefined;
            if (r) navigate(r);
            return;
          }
          if (!commandVisible(id)) return;
          if (id === "meeting") void newMeeting();
          else if (id === "home") goHome();
          else if (id === "dashboard") navigate({ name: "home" });
          else if (id === "report") void startReport();
          else if (id === "shortcuts") setSheet(true);
          else if (id === "ideaFiling") ideaFiling.open();
          else if (id === "welcomeTour") welcomeTour.show();
          else if (id === "projects") navigate(navRoute(id));
          else if (id === "chat" || id === "tasks" || id === "team" || id === "calendar" || id === "connections" || id === "drive" || id === "apps" || id === "calls" || id === "customers" || id === "mail" || id === "foryou" || id === "notifications" || id === "coding" || id === "graph" || id === "templates" || id === "meetings" || id === "library" || id === "trash" || id === "settings") navigate({ name: id });
        }} />)}</Shown>
    </div>
  );
}

/** Die Inhaltsfläche rollt nur senkrecht: ein seitlicher Versatz (Trackpad, scrollIntoView, Code) wird sofort,
 *  noch vor dem Zeichnen, zurückgesetzt. */
/** Der Workspace ging nicht auf: noch einmal öffnen. Bleibt der Knopf stehen, ist noch keine Verbindung da. */
function RetryOpen() {
  const [busy, setBusy] = useState(false);
  return <BasedButton label="Try again" variant="primary" busy={busy} testID="open-again" onClick={() => { setBusy(true); void tryAgain().finally(() => setBusy(false)); }} />;
}

function keepPanelStill(e: { currentTarget: HTMLElement }) {
  if (e.currentTarget.scrollLeft !== 0) e.currentTarget.scrollLeft = 0;
}
