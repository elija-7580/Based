// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbindungen (Elija 11.12.2026): eine Seite für alles, was Based mit der Außenwelt verbindet. Oben die Suche, dann
// die bestehenden Verbindungen in drei Gruppen (Mail & calendar, Agent tools, AI models) mit ihrem Zustand
// (connected, paused, reconnect), darunter, was sich noch verbinden lässt. Die Suche filtert beides. Woher die Zeilen
// kommen, steht in ./sources.ts (Registry) und ./builtin.tsx; gerechnet wird in ./model.ts.
//
// Abnahme K2/K3 (22.12.2026; Elijá: „zu inkonsistent, vieles doppelt“, „Buttons oft sehr random“): der Marktplatz
// ordnet nach Anbieter (./providers.ts), jede Zeile sagt, was sie verbindet, wo es wirkt und was schon verbunden ist.
// Die Menüs „Apple“ und „Google“ über der Liste (derselbe Inhalt ein zweites Mal) und die vier Knöpfe im Inhalt gibt
// es nicht mehr: Orte stehen unter „More“ im Kopf (docs/design/elements.md, „Ordnung der Knöpfe“).
import { NotionView } from "../notion/NotionView.js";
import { AreaActions } from "../shell/AreaActions.js";
import { guarded } from "../shell/ViewBoundary.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { BasedSwitcher, BasedButton, BasedConfirm, BasedField, BasedMenu, BasedPicker, BasedToast, type BasedMenuItem } from "@based/ui/astryx";
import { afterConnect, isMailOffer, newRow, offerStatus, withoutBundled, withoutBundles, type OfferStatus } from "./providers.js";
import { openOverlay } from "@based/ui/native";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as FieldKey, useContext } from "react";
import { useListPreference } from "../shell/batchSelection.js";
import { idleFocus } from "../shell/idleFocus.js";
import { setupSteps } from "./setup.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { Icon } from "../icons.js";
import { syncConfig } from "../shell/storage.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { isGuest } from "../shell/guest.js";
import type { Navigate } from "../shell/router.js";
import { AI_OPTION, aiSetting } from "../shell/ai.js";
import type { StoreClient } from "../worker/client.js";
import { MARKET_ORDER, registerBuiltinConnections } from "./builtin.js";
import { registerServerAgentConnections } from "./serverAgents.js";
import { calendarConnection, partCategory, serverLabel, grouped, listKey, marketCategories, marketplace, mergeAccounts, moveRow, offerFacts, primaryAction, searchConnections, searchOffers, sortConnections, STATE_LABEL, summary } from "./model.js";
import { connectIntent } from "./intent.js";
import { connectionSources, type ConnectionAction, type ConnectionItem, type ConnectionOffer } from "./sources.js";
import { SetupDialog, type SetupState } from "./SetupDialog.js";
import { ConnectionIcon } from "./ConnectionIcon.js";
import "./connections.css";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Setzt den Fokus ins erste Feld eines Formulars, sonst auf seinen ersten Knopf. Falsch, solange es beides nicht gibt. */
function focusFirstField(form: HTMLElement): boolean {
  const first = form.querySelector<HTMLElement>("input:not([type=hidden], :disabled, [aria-disabled=true], [readonly]), textarea:not(:disabled)")
    ?? form.querySelector<HTMLElement>("button:not(:disabled)");
  first?.focus();
  return !!first;
}

function offerBadge(status: OfferStatus) {
  if (status.broken) return { state: "reconnect", label: "Needs attention" };
  if (status.paused) return { state: "paused", label: "Paused" };
  if (status.mailOnly) return { state: "configured", label: "Mail only" };
  if (status.connecting) return { state: "connecting", label: "Connecting…" };
  if (status.empty) return { state: "configured", label: "No calendars found" };
  return { state: "connected", label: "Connected" };
}

function connectionStatus(item: ConnectionItem, calendarOnly: boolean) {
  const { serviceStates, calendarRead } = item;
  const raw = serviceStates?.calendar ?? (item.icon === "calendar" ? item.state : undefined);
  const calendar = raw === "configured" && calendarRead && !calendarRead.empty ? "connected" : raw;
  const state = calendar && (calendarOnly || !serviceStates) ? calendar : item.state;
  const mailOnly = item.finishInEdit && state === "connected";
  const empty = calendarRead?.empty && state !== "reconnect";
  const label = mailOnly ? "Mail only" : empty ? "No calendars found" : STATE_LABEL[state];
  const detail = [
    item.detail,
    serviceStates && "Mail: " + STATE_LABEL[serviceStates.mail],
    serviceStates && calendar && !empty && "Calendar: " + STATE_LABEL[calendar],
    item.stateText, calendarRead?.detail,
  ].filter(Boolean).join(" · ");
  const needsRetry = calendarRead?.empty || (state === "reconnect" && (!item.fixInEdit || calendarOnly));
  const fix = needsRetry ? item.actions.find(a => a.id === "reconnect") : undefined;
  return { label, detail, fix, state: mailOnly || empty ? "configured" : state };
}

type Open =
  | { kind: "add"; offer: ConnectionOffer }
  | { kind: "edit"; /** Kennung der Zeile: Namen können doppelt vorkommen. */ id: string; name: string; Edit: NonNullable<ConnectionItem["Edit"]> }
  | { kind: "confirm"; name: string; action: ConnectionAction };

type MailNote = { text: string; offer: ConnectionOffer; id?: string };

export interface ConnectionsScreenProps {
  client: StoreClient;
  /** In den Einstellungen: die Seite dort hat schon Titel und Rand. */
  embedded?: boolean;
  setup?: "welcome" | "guided" | `notion/${string}`;
  navigate?: Navigate;
}

export const ConnectionsScreen = guarded("ConnectionsScreen", function Connections(props: ConnectionsScreenProps) {
  if (props.setup?.startsWith("notion/") && !isGuest()) return <NotionView key={props.setup} {...props} id={props.setup.slice(7)} />;
  return <ConnectionsScreenContent {...props} />;
});
function ConnectionsScreenContent({ client, embedded = false, setup, navigate }: ConnectionsScreenProps) {
  registerBuiltinConnections(client);
  registerServerAgentConnections();
  const version = useSyncExternalStore(connectionSources.subscribe, connectionSources.getVersion);
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>();
  // Der Schritt der Einrichtung übersteht das Neuladen; „Finish“ und Schließen vergessen ihn.
  const [keptStep, keepStep] = useListPreference("connections.setup");
  const [guideNote, setGuideNote] = useState("");
  const guide: SetupState = { step: setupSteps(AI_OPTION).find((s) => s === keptStep) ?? "mail", note: guideNote };
  const setGuide = (g: SetupState) => { keepStep(g.step); setGuideNote(g.note); };
  /** Zeilen, an denen gerade etwas läuft; `wait` bricht eine Anmeldung ab, die auf den Browser wartet. */
  const [busy, setBusy] = useState<ReadonlyMap<string, { wait?: AbortController }>>(new Map());
  const [notice, setNote] = useState<string | MailNote>();
  const hideNote = useCallback(() => setNote(undefined), []);
  useEffect(() => { connectionSources.refresh(); }, []);

  // `version` ist der Stand der Quellen: ändert er sich, wird neu gelesen.
  const all = useMemo(() => sortConnections(mergeAccounts(connectionSources.items())), [version]);
  const offers = useMemo(() => connectionSources.offers(), [version]);
  // Mail meldet die Anmeldung vor dem ersten Abgleich. Nur der noch offene Hinweis folgt dem Stand seiner Zeile.
  const note = typeof notice === "object"
    ? `${notice.text} ${afterConnect(notice.offer, all.find(i => i.id === notice.id))}`.trim()
    : notice;
  const problem = useMemo(() => connectionSources.problem(), [version]);
  const unreachable = useMemo(() => connectionSources.unreachable(), [version]);
  const [category, setCategory] = useState("all");
  // Aus einem anderen Bereich gekommen: ein Angebot (Drive → „Connect Google Drive“) öffnet gleich seinen Dialog; ein
  // Teil (Calendar → „Connect a calendar“, `part:calendar`) zeigt nur, was diesen Teil verbindet.
  useEffect(() => {
    const want = connectIntent.take();
    if (want?.startsWith("part:")) return setCategory(want);
    if (want?.startsWith("row:")) return setCurrent(want.slice(4));
    const offer = want ? offers.find((o) => o.id === want) : undefined;
    if (offer) setOpen({ kind: "add", offer });
  }, []);
  const view = { ai };
  const [scope, setScope] = useState("all");
  const mcp = ai && scope === "mcp";
  const [browse, setBrowse] = useState(false);
  const searching = query.trim() !== "";
  const showOffers = !mcp || browse || searching;
  const custom = ai ? offers.find((o) => o.id === "tool:custom") : undefined;
  // Eine Zeile mit offenen Feldern und ein offenes Angebot bleiben stehen, was auch gesucht oder gefiltert wird: sonst wäre das
  // Getippte weg und die Liste gesperrt (Astra Runde 2, E8-010).
  const editing = open?.kind === "edit" ? open.id : undefined;
  const calendarOnly = !mcp && category === partCategory("calendar");
  const visible = grouped(all, view).flatMap((g) => g.items).filter(i =>
    i.id === editing || (calendarOnly ? calendarConnection(i) : !mcp || i.id.startsWith("tool:")));
  // „All connections“: Googles Werkzeuge als ein Eintrag; „MCP servers“: die einzelnen Server.
  const catalog = mcp ? withoutBundles(offers.filter((o) => o.id.startsWith("tool:") && o !== custom)) : withoutBundled(offers);
  const googleActions = !mcp && category === "all" ? grouped(catalog, view).flatMap(group => group.items).flatMap(offer => {
    if (offer.provider !== "google" || offer.id.startsWith("calendar:")) return [];
    return [{ label: offer.name, description: offer.worksIn ?? offer.purpose, onSelect: () => setOpen({ kind: "add" as const, offer }) }];
  }) : [];
  const calendarActions = !mcp && (calendarOnly || category === "all") ? [
    ["caldav:google", "Google Calendar", "Sign in to read and edit events"],
    ["account:icloud", "iCloud", "Read and edit events with an Apple app password"],
    ["caldav:other", "Manual setup", "Read and edit events on a CalDAV server"],
    ["calendar:ics", "Calendar link (.ics)", "Subscribe to a read-only calendar"],
  ].flatMap(([id, label, description]) => {
    const offer = catalog.find(o => o.id === id);
    return offer ? [{ label: label!, description: description!, onSelect: () => setOpen({ kind: "add" as const, offer }) }] : [];
  }) : [];
  const found = new Set(searchConnections(visible, query));
  const groups = grouped(visible.filter((i) => found.has(i) || i.id === editing), view);
  // MCP-Server stehen im Workspace, nicht am Server der Konten: dort fehlt dann nichts.
  const unread = mcp ? undefined : problem;
  const market = { ...view, order: MARKET_ORDER };
  const categories = marketCategories(catalog, market);
  const matching = !showOffers ? [] : marketplace(searchOffers(calendarOnly ? catalog.filter(o => o.group === "accounts") : catalog, query), { ...market, ...(category !== "all" ? { category } : {}) });
  // Wo das Formular beim Öffnen steht (in der Karte oder oben auf der Seite), dort bleibt es bis zum Schließen.
  const place = useRef<{ of: Open; card: boolean }>(undefined);
  if (open?.kind !== "add") place.current = undefined;
  else if (place.current?.of !== open) place.current = { of: open, card: matching.some((g) => g.items.some((o) => o.id === open.offer.id)) };
  const inCard = open?.kind === "add" && place.current?.card ? open.offer : undefined;
  const shownOffers = new Set([...matching.flatMap((g) => g.items.map((o) => o.id)), ...(inCard ? [inCard.id] : [])]);
  const available = marketplace([...catalog, ...(inCard && !catalog.some((o) => o.id === inCard.id) ? [inCard] : [])].filter((o) => shownOffers.has(o.id)), market);
  const offerCount = available.reduce((n, g) => n + g.items.length, 0);

  // 11.12.2026: Aktionen laufen nacheinander statt verworfen zu werden. Vorher ging ein zweites p (fortsetzen) verloren,
  // wenn die Zeile schon „Paused“ zeigte, das erste Anhalten aber noch nicht ganz fertig war.
  // Jede Zeile hat ihre eigene Reihe: eine Anmeldung, die auf den Browser wartet, hält die anderen Verbindungen nicht auf.
  const queues = useRef(new Map<string, Promise<unknown>>());
  const waiting = useRef(new Set<AbortController>());
  const signing = useRef(new Set<string>());
  useEffect(() => () => { for (const w of waiting.current) w.abort(); }, []);
  const run = (item: ConnectionItem, action: ConnectionAction) => {
    // Eine Anmeldung, die schon läuft oder ansteht, nicht ein zweites Mal
    if (action.waits && signing.current.has(item.id)) return;
    const wait = action.waits ? new AbortController() : undefined;
    if (wait) { waiting.current.add(wait); signing.current.add(item.id); }
    // „Cancel“ gehört zu dem, was gerade läuft, nicht zum zuletzt Angestellten (E8-029)
    setBusy((now) => (now.has(item.id) ? now : new Map(now).set(item.id, {})));
    const next = (queues.current.get(item.id) ?? Promise.resolve()).then(() => {
      if (wait?.signal.aborted) return;
      setBusy((now) => new Map(now).set(item.id, wait ? { wait } : {}));
      return action.run(wait?.signal);
    }).catch((e: unknown) => { if (!wait?.signal.aborted) setNote(message(e)); });
    queues.current.set(item.id, next);
    void next.finally(() => {
      if (wait) { waiting.current.delete(wait); signing.current.delete(item.id); }
      if (queues.current.get(item.id) !== next) return;
      queues.current.delete(item.id);
      setBusy((now) => { const rest = new Map(now); rest.delete(item.id); return rest; });
    });
  };
  const pick = (item: ConnectionItem, action: ConnectionAction) => (action.danger ? setOpen({ kind: "confirm", name: item.name, action }) : run(item, action));
  const menu = (item: ConnectionItem): BasedMenuItem[] => [
    ...(item.Edit ? [{ label: "Edit…", onSelect: () => setOpen({ kind: "edit", id: item.id, name: item.name, Edit: item.Edit! }) }] : []),
    ...item.actions.filter((a) => !a.danger).map((a) => ({ label: a.label, onSelect: () => pick(item, a) })),
    {},
    ...item.actions.filter((a) => a.danger).map((a) => ({ label: a.label, danger: true, onSelect: () => pick(item, a) })),
  ];
  // Eine späte Antwort schließt nur das Formular, aus dem sie kommt: inzwischen kann ein anderes offen sein (E8-009).
  const openNow = useRef(open);
  openNow.current = open;
  const leave = (mine: Open) => { if (openNow.current === mine) setOpen(undefined); };
  // Nach dem Verbinden: die Meldung sagt, wo die Verbindung jetzt wirkt, und die neue Zeile ist gewählt (dort steht
  // „Manage“ mit Pause und Remove). `fresh` merkt sich, was vorher da war, bis die Quelle die neue Zeile meldet.
  const fresh = useRef<Parameters<typeof newRow>[0] | undefined>(undefined);
  const before = useRef<Set<string>>(new Set());
  // Formulare rufen `onDone` aus dem Stand ihres Klicks: der aktuelle Stand der Liste kommt deshalb über eine Referenz.
  const latest = useRef(all);
  latest.current = all;
  const adding = open?.kind === "add" ? open.offer.id : undefined;
  // Stand beim Öffnen des Dialogs: manche Quelle meldet die neue Zeile schon, bevor das Formular „fertig“ sagt.
  useEffect(() => { if (adding) before.current = new Set(latest.current.map((i) => i.id)); }, [adding]);
  const connected = (mine: Open & { kind: "add" }, text?: string, id?: string) => {
    const { offer } = mine, still = openNow.current === mine;
    leave(mine);
    if (!text) return;
    const want = { id, offer, before: before.current };
    const added = still || id ? newRow(want, offers, latest.current) : undefined;
    setNote((still || id) && isMailOffer(offer.id)
      ? { text, offer, id: added?.id ?? id }
      : `${text} ${afterConnect(offer, added)}`.trim());
    if (!still) return;
    if (added) select(added.id);
    else fresh.current = want;
  };

  // Tastatur (wie Home und Notifications): j/k oder Pfeile wandern durch Verbundenes und Verbindbares, Enter öffnet,
  // p hält an oder setzt fort, r verbindet neu, ⌫ entfernt (mit Rückfrage), Esc löst die Auswahl. „/“, „c“, „g“ und „s“ gehören der Hülle.
  const [current, setCurrent] = useState<string>();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rows = [...groups.flatMap((g) => g.items.map((i) => ({ key: i.id, item: i }))), ...available.flatMap((g) => g.items.map((o) => ({ key: "add:" + o.id, offer: o })))];
  const formOpen = open?.kind === "add" || open?.kind === "edit";
  const live = useRef({ rows, current, busy: open !== undefined, formOpen, calendarOnly });
  live.current = { rows, current, busy: open !== undefined, formOpen, calendarOnly };
  const select = (key: string | undefined) => {
    setCurrent(key);
    if (key) queueMicrotask(() => listRef.current?.querySelector(`[data-row="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  // Treffer der Einstellungssuche: Filter weg, damit die Zeile zu sehen ist, und auswählen (Enter öffnet sie).
  useEffect(() => connectIntent.onShow((row) => { setScope("all"); setCategory("all"); setQuery(""); setOpen(undefined); setCurrent(row); }), []);
  const act = useRef({ run, pick, select, setOpen });
  act.current = { run, pick, select, setOpen };
  useEffect(() => {
    const want = fresh.current;
    if (!want) return;
    const added = newRow(want, offers, all);
    if (!added) return;
    fresh.current = undefined;
    setNote(n => typeof n === "object" && n.offer === want.offer && !n.id ? { ...n, id: added.id } : n);
    act.current.select(added.id);
  }, [all]);
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      const cmd = listKey(e);
      const { rows, current, busy } = live.current;
      // ⌫ ohne Textfeld hält die App immer an (WebKit ginge sonst zurück): das zählt hier nicht als verbraucht.
      if (!cmd || busy || (e.defaultPrevented && cmd !== "remove")) return;
      // Ein eben geschlossener Dialog ist schon unsichtbar (display: none), trägt aber bis zum nächsten Effekt noch `open`
      // und den Fokus. In WebKit kam die erste Taste danach (Esc, End …) oft genau dann: sie zählt jetzt für die Liste.
      const raw = e.target as Element | null;
      const holder = raw?.closest?.("dialog");
      const target = holder && !shown(holder) ? null : raw;
      // Textfelder, Menüs, Dialoge und Tabellen behalten ihre Tasten (dieselbe Regel wie in der Hülle).
      if (ownsPlainKeys(target)) return;
      // Enter auf einem Knopf mit Fokus drückt den Knopf, nicht die gewählte Zeile.
      if (cmd === "open" && target?.closest?.("button, a")) return;
      if (e.repeat && cmd !== "next" && cmd !== "prev") return;
      // Geschlossene Dialoge bleiben im DOM (<dialog> ohne open): nur offene zählen.
      if (openOverlay(document, "[role=menu], [role=listbox]") || Array.from(document.querySelectorAll("dialog[open]")).some(shown)) return;
      const row = rows.find((r) => r.key === current);
      const item = row && "item" in row ? row.item : undefined;
      const byID = (id: string) => item?.actions.find((a) => a.id === id);
      const go = () => { e.preventDefault(); };
      if (cmd === "next" || cmd === "prev") { go(); (document.activeElement as HTMLElement | null)?.blur?.(); act.current.select(moveRow(rows.map((r) => r.key), current, cmd === "next" ? 1 : -1)); return; }
      if (cmd === "first" || cmd === "last") { if (rows.length) { go(); act.current.select(rows[cmd === "first" ? 0 : rows.length - 1]!.key); } return; }
      if (cmd === "leave") { if (current !== undefined) { go(); act.current.select(undefined); } return; }
      if (!row) return;
      if (cmd === "open") {
        go();
        if ("offer" in row) return act.current.setOpen({ kind: "add", offer: row.offer });
        if (live.current.calendarOnly && row.item.Finish && !row.item.fixInEdit) {
          return act.current.setOpen({ kind: "edit", id: row.item.id, name: row.item.name, Edit: row.item.Finish });
        }
        // An MCP row opens details even if disconnected. Reconnect has a separate action.
        if (row.item.id.startsWith("tool:") && row.item.Edit) {
          return act.current.setOpen({ kind: "edit", id: row.item.id, name: row.item.name, Edit: row.item.Edit });
        }
        const first = primaryAction(row.item);
        if (first?.kind === "edit") act.current.setOpen({ kind: "edit", id: row.item.id, name: row.item.name, Edit: row.item.Edit! });
        else if (first) act.current.pick(row.item, byID(first.id)!); // „Enable sync“ fragt vorher
        return;
      }
      if (cmd === "reconnect" && item?.fixInEdit && item.Edit) { go(); return act.current.setOpen({ kind: "edit", id: item.id, name: item.name, Edit: item.Edit }); }
      const action = cmd === "pause" ? byID("pause") ?? byID("resume") ?? byID("enable") : cmd === "reconnect" ? byID("reconnect") : byID("remove");
      if (item && action) { go(); act.current.pick(item, action); }
    };
    // Felder in der Karte oder Zeile sind kein Dialog: Esc schließt sie, wo immer der Fokus steht (auch bevor das
    // Formular ihn bekommt). In der Fangphase, damit kein anderer Esc-Griff der Hülle zuerst zugreift; offene Menüs,
    // Listen und Fenster sowie das Suchfeld (Esc leert es) gehen vor.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !live.current.formOpen) return;
      if (openOverlay(document, "[role=menu], [role=listbox], [role=dialog], dialog[open]")) return;
      if (e.target instanceof HTMLElement && e.target.closest("[role=searchbox], input[type=search]")) return;
      e.preventDefault();
      e.stopPropagation();
      act.current.setOpen(undefined);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onEscape, true);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keydown", onEscape, true); };
  }, [paneActive]);
  // Aus der Suche: ↓ oder Enter geht in die Liste, Esc leert erst das Feld und gibt es dann frei.
  const onSearchKey = (e: FieldKey<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.blur();
      select(rows[0]?.key);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (query) { setQuery(""); setCurrent(undefined); }
      else e.currentTarget.blur();
    }
  };

  const search = (
    <span className="conn-search" data-testid="connections-search">
      <BasedField label="Search connections" labelHidden type="search" placeholder="Search connections" value={query} onChange={(v) => { setQuery(v); setCurrent(undefined); }} inputRef={searchRef} onKeyDown={onSearchKey} />
    </span>
  );

  const categoryPicker = (
    <BasedPicker label="Category" testID="connections-category" value={category} defaultValue="all" onChange={(v) => { setCategory(v); setCurrent(undefined); }}
    options={categories.some((c) => c.id === category) ? categories : [...categories, { id: category, label: category }]} />
  );

  const status = useSyncExternalStore(client.subscribe, () => client.getState().status);
  const target = syncConfig.get();
  // Orte, keine Aktionen: sie stehen unter „More“ im Kopf, mit einem Satz, was dort ist (vorher vier Knöpfe im Inhalt).
  const places: BasedMenuItem[] = navigate && !isGuest() ? [
    { label: "Guided setup", description: "Mail, calendar and a model, step by step", onSelect: () => navigate({ name: "connections", setup: "guided" }) },
    { label: "Sync & server", description: `Workspace on ${target ? serverLabel(target.url) : "this device"} · ${status.sync ?? status.state}`, onSelect: () => navigate({ name: "settings", page: "sync" }) },
    { label: "Apps with access", description: "Based MCP: apps and agents that may read or change Based", onSelect: () => navigate({ name: "settings", page: "ai-apps" }) },
    { label: "Cloud storage", description: "Drive folders and what agents may use", onSelect: () => navigate({ name: "drive" }) },
    ...(!ai && AI_OPTION ? [{ label: "Models", description: "Enable AI to connect agent tools and models", onSelect: () => navigate({ name: "settings", page: "agents" }) }] : []),
  ] : [];
  // Elijá, 22.12.2026: „popups reduzieren … eher so einzelne Felder“. Verbinden und Bearbeiten stehen als Felder in der
  // Karte bzw. Zeile, kein Dialog. Nur die Rückfrage vor dem Entfernen bleibt ein Dialog.
  const closeForm = () => setOpen(undefined);
  const onFormKey = (e: FieldKey<HTMLDivElement>) => { if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); closeForm(); } };
  const mine = open;
  const addForm = mine?.kind === "add" ? (
    <div className="conn-inline" role="group" tabIndex={-1} aria-label={`Connect ${mine.offer.name}`} data-testid="connection-dialog" onKeyDown={onFormKey}>
      {/* Nach dem Hinzufügen steht die neue Verbindung oben; die alte Auswahl (das Angebot) wird gelöst, damit j sie wählt. */}
      <mine.offer.Form onDone={(text, id) => {
        if (openNow.current === mine) {
          if (mcp) { setBrowse(false); setQuery(""); setCategory("all"); }
          setCurrent(undefined);
          if (setup) setGuideNote(text ?? "Settings saved.");
        }
        connected(mine, text, id);
      }} onCancel={closeForm} />
    </div>
  ) : null;
  const editForm = mine?.kind === "edit" ? (
    <div className="conn-inline" role="group" tabIndex={-1} aria-label={`Edit ${mine.name}`} data-testid="connection-dialog" onKeyDown={onFormKey}>
      <mine.Edit key={mine.id} onDone={(text) => { leave(mine); if (text) setNote(text); }} />
      <span className="conn-form-actions"><BasedButton label="Close" ariaLabel={`Close ${mine.name}`} variant="ghost" onClick={closeForm} /></span>
    </div>
  ) : null;
  const addID = open?.kind === "add" ? open.offer.id : undefined;
  const addInCard = inCard !== undefined;
  // Die Zeile zum offenen Formular gibt es nicht mehr (woanders entfernt): dann ist auch nichts mehr zu bearbeiten.
  const lost = editing !== undefined && !all.some((i) => i.id === editing);
  useEffect(() => { if (lost) setOpen(undefined); }, [lost]);
  // Die geführte Einrichtung und andere Bereiche öffnen eine Karte, die weiter unten steht: dorthin rollen.
  useEffect(() => {
    if (addID) listRef.current?.querySelector(`[data-row="${CSS.escape("add:" + addID)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [addID]);
  // Der Fokus geht ins geöffnete Formular und beim Schließen zurück zum Knopf, der es öffnete. Manche Formulare holen
  // ihn sich selbst; bei Google Workspace und OpenAI blieb er liegen, wo eben noch der Knopf stand, und Tab lief beim
  // nächsten Anbieter weiter. Am Telefon nicht: dort schöbe sich die Tastatur über das, was man erst lesen soll.
  const formKey = open?.kind === "add" ? "add:" + open.offer.id : open?.kind === "edit" ? open.id : undefined;
  const lastForm = useRef<string | undefined>(undefined);
  const isPhone = useIsPhone();
  useEffect(() => {
    const from = lastForm.current;
    lastForm.current = formKey;
    if (isPhone) return;
    let fields: MutationObserver | undefined;
    const t = requestAnimationFrame(() => {
      const root = listRef.current;
      if (formKey) {
        const form = root?.querySelector<HTMLElement>(".conn-inline");
        if (!form || form.contains(document.activeElement)) return;
        if (focusFirstField(form)) return;
        // Google prüft erst die Anmeldung und zeigt so lange kein Feld. Bis dahin hält das Formular den Fokus: Sonst läge er
        // frei, und die Hülle gäbe ihn der nächsten Karte. Wer inzwischen weitergeht, behält seine Stelle.
        form.focus({ preventScroll: true });
        fields = new MutationObserver(() => { if (document.activeElement !== form || focusFirstField(form)) fields?.disconnect(); });
        fields.observe(form, { childList: true, subtree: true });
      } else if (from && idleFocus(document.activeElement)) root?.querySelector<HTMLElement>(`[data-row="${CSS.escape(from)}"] button`)?.focus({ preventScroll: true });
    });
    return () => { cancelAnimationFrame(t); fields?.disconnect(); };
  }, [formKey, isPhone]);
  const body = (
    <>
      {!embedded ? <AreaActions count={<p className="t-meta area-count" data-head-count="" data-testid="connections-count">{summary(visible, unread !== undefined)}</p>} more={places} /> : null}
      <div className="conn-bar">
        {ai ? <BasedSwitcher label="Connections view" value={scope} onChange={(v) => { setScope(v); setBrowse(false); setCurrent(undefined); setCategory("all"); setQuery(""); }}
          items={[{ id: "all", label: "All connections" }, { id: "mcp", label: "MCP servers" }]} /> : null}
        {googleActions.length ? <BasedMenu label="Connect Google" items={googleActions} align="end" /> : null}
        {calendarActions.length ? <BasedMenu label="Add calendar" items={calendarActions} align="end" /> : null}
        {search}{showOffers ? categoryPicker : null}
        {custom && mcp ? <BasedButton label="Add MCP server" icon={<Icon name="plus" />} onClick={() => setOpen({ kind: "add", offer: custom })} /> : null}
        {mcp && !searching && catalog.length ? <BasedButton label={browse ? "Hide integrations" : "Browse integrations"}
          onClick={() => { setBrowse(!browse); setCategory("all"); setCurrent(undefined); }} /> : null}
        {/* Zahl und „More“ bleiben zusammen am Ende der Zeile, auch wenn sie umbricht (kein Knopf allein im Inhalt). */}
        {embedded ? <span className="conn-tail"><span className="t-meta conn-count" data-testid="connections-count">{summary(visible, unread !== undefined)}</span>
          {places.length ? <AreaActions more={places} /> : null}</span> : null}
      </div>
      {mcp ? <p className="t-desc conn-explain">Open a server to check its address and who can use its tools. For apps that access Based, choose More → Apps with access.</p>
        : !ai && AI_OPTION && navigate && !isGuest() ? <p className="t-desc conn-explain" data-testid="connections-ai-off">Agent tools and AI models appear here once AI is enabled (More → Models).</p> : null}
      <AreaKeys testID="connections-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "P", label: "pause or resume" }, { keys: "R", label: "reconnect" }, { keys: "Backspace", label: "remove" }]} />

      {/* Angebot, das in keiner sichtbaren Karte steht (aus einem anderen Bereich oder aus der Einrichtung): oben auf der Seite. */}
      {addForm && !addInCard && open?.kind === "add" ? (
        <section className="conn-card conn-top" data-open="" aria-label={`Connect ${open.offer.name}`} ref={(el) => el?.scrollIntoView({ block: "nearest" })}>
          <span className="conn-card-head"><span className="tile"><ConnectionIcon offer={open.offer.id} fallback={open.offer.icon} /></span><strong role="heading" aria-level={3}>Connect {open.offer.name}</strong></span>
          {addForm}
        </section>
      ) : null}
      {unread ? <div className="conn-unread" role="status" data-testid="connections-unread">
        <p className="t-desc">{visible.length ? "Some connections could not be loaded." : "Your connections could not be loaded."} {unread}</p>
        <BasedButton label="Try again" onClick={() => connectionSources.refresh()} />
      </div> : null}
      {unreachable.length && !unread ? (
        <section className="load-failure" role="status" data-testid="connections-unreachable">
          <p className="t-desc">{unreachable.join(" and ")} could not be checked: your Based server did not answer.</p>
          <BasedButton label="Try again" onClick={() => connectionSources.refresh()} />
        </section>
      ) : null}
      {visible.length === 0 && !searching && !unread ? (
        <p className="t-desc conn-empty" data-testid="connections-empty">
          {mcp ? "No MCP servers yet. Add a server by address or browse integrations." : "Nothing is connected yet."}
        </p>
      ) : null}

      {groups.map((g) => (
        <section key={g.id} className="conn-group" aria-label={g.title} data-testid={`connections-${g.id}`}>
          <h2 className="t-meta conn-title">{mcp ? "Your MCP servers" : g.title}</h2>
          <ul className="group lines">
            {g.items.map((item) => {
              const { label, state, detail, fix } = connectionStatus(item, calendarOnly);
              return (
                <li key={item.id} className="row conn-row" aria-label={item.name} data-testid="connection" data-state={state} aria-busy={busy.has(item.id) || undefined} data-row={item.id} aria-current={current === item.id || undefined}
                  onClick={(e) => {
                    const el = e.target as Element;
                    if (!e.currentTarget.contains(el) || el.closest("button, a, .conn-menu, .conn-inline")) return;
                    if (calendarOnly && item.Finish && !item.fixInEdit) setOpen({ kind: "edit", id: item.id, name: item.name, Edit: item.Finish });
                    else if (item.Edit) setOpen({ kind: "edit", id: item.id, name: item.name, Edit: item.Edit });
                    else e.currentTarget.querySelector<HTMLButtonElement>(".conn-menu button")?.click();
                  }}>
                  <span className="tile"><ConnectionIcon offer={item.offerID ?? (item.group === "models" ? item.id : undefined)} fallback={item.icon} /></span>
                  <span className="grow conn-text">
                    <strong title={item.name}>{item.name}</strong>
                    {detail ? <span className="t-desc" data-services={!!(item.serviceStates || item.calendarRead || item.finishInEdit) || undefined} title={detail} data-testid="connection-detail">{detail}</span> : null}
                  </span>
                  <span className="conn-side">
                    <span className="conn-state" data-state={state} data-testid="connection-state">{label}</span>
                    {item.offerID === "tool:notion" && item.state === "connected" && !isGuest() ? <BasedButton label="Open Notion" onClick={() => {
                      if (navigate) navigate({name:"connections", setup:"notion/browse"});
                      else location.hash="notion/browse";
                    }} /> : null}
                    {mcp && item.Edit ? <BasedButton label="Details" ariaLabel={"Details for " + item.name}
                      onClick={() => setOpen({ kind: "edit", id: item.id, name: item.name, Edit: item.Edit! })} /> : null}
                    {item.fixInEdit && item.Edit && !(open?.kind === "edit" && open.id === item.id) ? <BasedButton label="Fix sign-in" ariaLabel={`Fix sign-in for ${item.name}`} onClick={() => setOpen({ kind: "edit", id: item.id, name: item.name, Edit: item.Edit! })} /> : null}
                    {item.finishInEdit && !item.fixInEdit && !fix && (item.Finish || item.Edit) && !(open?.kind === "edit" && open.id === item.id) ? <BasedButton label={item.finishInEdit} ariaLabel={`${item.finishInEdit} for ${item.name}`} onClick={() => setOpen({ kind: "edit", id: item.id, name: item.name, Edit: item.Finish ?? item.Edit! })} /> : null}
                    {fix ? <BasedButton label={fix.label} ariaLabel={`${fix.label} ${item.name}`} onClick={() => run(item, fix)} busy={busy.has(item.id)} /> : null}
                    {busy.get(item.id)?.wait ? <BasedButton label="Cancel" variant="ghost" ariaLabel={`Cancel sign-in for ${item.name}`} onClick={() => busy.get(item.id)?.wait?.abort()} /> : null}
                    <span className="conn-menu" data-testid="connection-menu"><BasedMenu label="Manage" ariaLabel={`Manage ${item.name}`} variant="ghost" align="end" items={menu(item)} /></span>
                  </span>
                  {open?.kind === "edit" && open.id === item.id ? editForm : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {available.length ? (
        <section className="conn-group" aria-label="Marketplace" data-testid="connections-available">
          <div className="conn-market-head">
            {/* Am iPhone stünde sonst eine Überschrift gleich auf der nächsten („Google“). */}
            <h2 className="t-heading conn-add-title" data-native-skip={visible.length ? undefined : ""}>{mcp ? "Available MCP integrations" : visible.length ? "Add a connection" : "Connect your apps"}</h2>
            <span className="t-meta" data-testid="connections-offer-count" data-native-skip="">{offerCount === 1 ? "1 app" : `${offerCount} apps`}</span>
          </div>
          {available.map((g) => (
            <div key={g.id} className="conn-group" {...(g.provider ? { "data-provider": g.provider.id, "data-testid": "connections-provider" } : {})}>
              <h3 className="t-meta conn-title">{g.title}</h3>
              {/* Ein Anbieter mit mehreren Einträgen: ein Satz, wie viele Anmeldungen er braucht. */}
              {/* Ein Anbieter mit mehreren Einträgen: ein Satz, wie viele Anmeldungen er braucht. */}
              {g.provider ? <p className="t-desc conn-family-note" data-testid="provider-note">{g.provider.note}</p> : null}
              <ul className="conn-cards" aria-label={`Add to ${g.title}`}>
                {g.items.map((o) => {
                  const facts = offerFacts(o);
                  const has = offerStatus(o, offers, all, calendarOnly);
                  const badge = has && offerBadge(has);
                  const on = inCard?.id === o.id;
                  return (
                    <li key={o.id} className="conn-card conn-offer" aria-label={o.name} data-testid="connection-offer" data-row={"add:" + o.id} aria-current={current === "add:" + o.id || undefined} data-open={on || undefined}
                      onClick={(e) => { if (!on && !(e.target as Element).closest("button")) setOpen({ kind: "add", offer: o }); }}>
                      <span className="conn-card-head"><span className="tile"><ConnectionIcon offer={o.id} fallback={o.icon} /></span><strong>{o.name}</strong>
                        {on || (has && o.id === "tool:notion") ? null : <BasedButton label={has ? "Add another" : "Connect"} ariaLabel={has ? `Connect another ${o.name}` : `Connect ${o.name}`} onClick={() => setOpen({ kind: "add", offer: o })} />}</span>
                      <span className="t-desc">{o.purpose}</span>
                      {/* K3: was schon besteht, steht am Angebot – niemand meldet sich aus Versehen ein zweites Mal an. */}
                      {has && badge ? <span className="conn-state" data-state={badge.state} data-testid="offer-state" title={has.detail}>{badge.label}<span className="conn-state-detail"> · {has.detail}</span></span> : null}
                      {/* Umbruch nur zwischen den Angaben, nie mitten in „Sign in with Google“. */}
                      {/* In der iPhone-App stehen die Angaben erst am geöffneten Angebot, vor der Anmeldung: In der Liste wurde jede Zeile sechs Zeilen hoch. */}
                      {facts ? <span className="t-meta conn-how" data-testid="connection-how" {...(on ? {} : { "data-native-skip": "" })}>{facts.split(" · ").map((part, i, all) => <span key={part} className="conn-fact">{part}{i < all.length - 1 ? " · " : ""}</span>)}</span> : null}
                      {on ? addForm : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ) : null}

      {searching && groups.length === 0 && available.length === 0 ? (
        <p className="t-desc conn-empty" data-testid="connections-no-results">Nothing matches “{query.trim()}”.{ai ? " You can connect any other tool as a custom MCP server." : ""}</p>
      ) : null}

      {setup && navigate && !isGuest() && !open ? <SetupDialog items={all} offers={offers} ai={ai} state={guide} onState={setGuide}
        onPick={(offer) => { setScope("all"); setCategory("all"); setQuery(""); setOpen({ kind: "add", offer }); }}
        onClose={() => { keepStep(""); navigate(setup === "welcome" ? { name: "home" } : { name: "connections" }, { up: true }); }} /> : null}
      <BasedConfirm open={open?.kind === "confirm"} onClose={() => setOpen(undefined)} title={open?.kind === "confirm" ? `${open.action.confirmTitle ?? open.action.label} ${open.name}?` : ""}
        description={open?.kind === "confirm" ? open.action.confirm ?? "This cannot be undone." : ""} actionLabel={open?.kind === "confirm" ? open.action.label : "Remove"}
        onConfirm={async () => { if (open?.kind === "confirm") await Promise.resolve(open.action.run()).catch((e: unknown) => setNote(message(e))); }} />
      <BasedToast open={note !== undefined} onClose={hideNote} testID="connections-message">{note}</BasedToast>
    </>
  );

  if (embedded) return <div className="conn" data-testid="connections" ref={listRef} data-arrow-nav="off" data-list-keys="">{body}</div>;
  return (
    <div className="content" data-testid="connections-screen">
      <div className="column conn" data-testid="connections" ref={listRef} data-arrow-nav="off" data-list-keys="">{body}</div>
    </div>
  );
}

/** Sichtbar, nicht nur offen: Astryx blendet einen geschlossenen Dialog sofort aus und ruft `close()` erst im Effekt danach. */
function shown(el: Element): boolean {
  return typeof (el as HTMLElement).checkVisibility === "function" ? (el as HTMLElement).checkVisibility() : getComputedStyle(el).display !== "none";
}
