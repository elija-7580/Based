// Quick Find (⌘K): sucht im Store-Worker über den Volltextindex (Titel, Inhalt mit Snippet, Zeilen). Jede Eingabe bricht die vorige
// Suche ab; ohne Eingabe stehen die zuletzt geöffneten Seiten da. Pfeiltasten wählen, Enter öffnet, Esc schließt.
// BSD-206: Filter wie in Notion – nur Titel, in der aktuellen Seite, Zeitraum, Sortierung (shell/quickFindFilters.ts).
import { focusMessage, useBeeper } from "../messenger/session.js";
import { byline, entries, label, searchText } from "../messenger/model.js";
import { composing } from "../shell/composing.js";
import { guarded } from "../shell/ViewBoundary.js";
import { Fragment, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { BasedButton, BasedChip, BasedIconButton, BasedKeys } from "@based/ui/astryx";
import { countSearchFail, fold, parseObjectLink, titleInitials, typoBudget, typoDistance, type Outline, type SearchFails } from "@based/core";
import type { ObjectMentionRef } from "@based/editor";
import { useRestoreFocus } from "../shell/restoreFocus.js";
import { LibraryTypeBadge } from "./LibraryTypeBadge.js";
import { Icon, type IconName } from "../icons.js";
import { useShell } from "../shell/shellState.js";
import { aiSetting } from "../shell/ai.js";
import { diagnosticsLog } from "../shell/diagnostics.js";
import { NAV, navAvailable, matchCommands, type NavCommand } from "../shell/sidebarNav.js";
import { DATE_OPTIONS, SORT_OPTIONS, TYPE_OPTIONS, type SearchType, toSearchFilters, type QuickFindFilters } from "../shell/quickFindFilters.js";
import type { RecentEntry } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import type { QuickFindHit, SearchResult } from "../worker/protocol.js";
import { linkOf, OBJECT_NOUN, objectAttr, objectFromLink, objectMenu, routeOfObject, type ObjectAction, type ObjectContext, type ObjectRef } from "../shell/objects.js";
import { keyHints } from "../shell/keyHints.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { habitsFor, readPicks, recordPick } from "../shell/searchHabits.js";
import { useChatSearch } from "../chat/useChatSearch.js";
import { settingsRegistry } from "../screens/settings/registry.js";
import { nativeRows, nativeScreens, pageLead, symbolLead, useNativePart } from "../mobile/nativeScreens.js";
import { quickCommands, type QuickCommand } from "../shell/quickCommands.js";
import type { PaletteCommand } from "./NewPalette.js";
import { contactRows, objectDirectory, objectNoun } from "../shell/objectDirectory.js";

interface Props {
  desktop?: boolean;
  client: StoreClient;
  titles: ReadonlyMap<string, string>;
  recent: RecentEntry[];
  /** Art der zuletzt geöffneten Seiten: eine Datenbank heißt hier wie in der Library „Database“. */
  outline?: Outline | undefined;
  /** Offene Seite: bietet „In this page“ an. */
  currentPage?: { id: string; title: string } | undefined;
  /** `block`: Stelle auf der Seite, wenn nur ihr Text passt. */
  onOpen: (id: string, block?: string) => void;
  onClose: () => void;
  /** BSD-281: Befehle („All tasks“, „Graph“, „Settings“ …) – alles bleibt über ⌘K erreichbar. */
  onCommand?: (id: string) => void;
  /** Telefon: Orte im leeren Feld, als Zeilen unter dem zuletzt Geöffneten (Elijá, 24.12.2026: „kurz was nachschauen“). */
  places?: readonly { id: string; label: string; icon: IconName }[] | undefined;
  /** Was „New“ anlegen kann (App.tsx), damit ⌘K dasselbe findet. */
  create?: readonly PaletteCommand[];
  /**
   * Elijá 13.12.2026 („Art und Aktionen“): ⌘K findet jede Art (Personen, Firmen, Calls, Dateien, Projekte, Läufe,
   * Mails – das Objekt-Verzeichnis) und zeigt bei jedem Treffer die Art. → zeigt die Aktionen des Treffers (dieselben
   * wie im Rechtsklick, `objectMenu`), ⌘Enter öffnet in neuem Tab, ⌥Enter daneben. Ohne: nur Seiten (Link-Auswahl).
   */
  objects?: ObjectContext | undefined;
}

/**
 * Review 20.11.: Muss Enter auf die Treffer warten? Ja, wenn die Auswahl auf einer Seite steht (nicht auf einem Befehl –
 * die passen immer zur Eingabe) und die gezeigten Seiten noch nicht zur aktuellen Eingabe gehören.
 */
/** Befehls-ID „diesen Link öffnen“ (der Link folgt dahinter, App.tsx löst ihn auf). */
export const OPEN_LINK = "open-link:";

/**
 * Darf ein wartendes Enter das öffnen, was jetzt an seiner Stelle steht? Ein Treffer oder ein Ort ja. „Hand to the main
 * agent“ erscheint erst, wenn nichts gefunden wurde, und startet Arbeit: das braucht ein eigenes Enter.
 */
export function opensLate(it: { command: { id: string } } | object | undefined): boolean {
  return !(it && "command" in it && (it.command as { id: string }).id.startsWith("team.hand:"));
}

export function enterWaits(cur: number, commandCount: number, hitsCurrent: boolean): boolean {
  return cur >= commandCount && !hitsCurrent;
}

type Item = QuickFindHit | { command: NavCommand | QuickCommand } | { object: ObjectMentionRef; libraryType?: QuickFindHit["libraryType"] };
/** So lange bleibt beim Tippen die vorige Liste ganz stehen; danach nur, was noch zur Eingabe passt. */
const HOLD_MS = 200;
const TEXT_LATE = "Searching page text…";

type Entry = ObjectAction | { separator: true };

const filtered = (f: QuickFindFilters) => (!!f.type && f.type !== "all") || f.titleOnly || f.inPage || f.date !== "any";

const KIND_NOUN: Record<QuickFindHit["kind"], string> = { page: "Page", database: "Database", row: "Row" };
const OBJECT_ICON: Record<string, IconName> = {
  person: "person", company: "buildings", call: "phone", mail: "mail", file: "page", folder: "folder", project: "flag",
  agent: "agent", squad: "teamspace", run: "agent", plan: "graph", event: "calendar", routine: "sync", chat: "chat",
};

/**
 * Personen, Dateien, Aufnahmen usw. stehen hinter den Seiten. Wer aber genau ihren Namen tippt („angebot.pdf“), meint sie:
 * Dann stehen sie vorn, damit Enter nicht eine nur ähnliche Seite öffnet. Eine Seite mit genau diesem Namen geht vor.
 */
export function namesFirst<T extends { title: string }>(q: string, pages: readonly { title: string }[], others: readonly T[]): { ahead: T[]; rest: T[] } {
  const same = (x: { title: string }) => q !== "" && fold(x.title.trim()) === fold(q.trim());
  if (pages.some(same)) return { ahead: [], rest: [...others] };
  return { ahead: others.filter(same), rest: others.filter((o) => !same(o)) };
}

/** Das Ding hinter einem Treffer (Seiten und Zeilen sind Seiten; Befehle haben keins). */
function pageRef(hit: QuickFindHit): ObjectRef {
  return { type: "page", id: hit.pageID, ...(hit.blockID ? { block: hit.blockID } : {}) };
}

export function refOfItem(it: Item): ObjectRef | undefined {
  if ("command" in it) return undefined;
  if ("object" in it) return parseObjectLink(it.object.link);
  return pageRef(it);
}

export const QuickFind = guarded("QuickFind", QuickFindContent);
function QuickFindContent({ desktop, client, titles, recent, outline, currentPage, onOpen, onClose, onCommand, objects, create, places }: Props) {
  // Die Abschnitte der Einstellungen melden sich erst mit deren Modul an.
  const settingsVersion = useSyncExternalStore(settingsRegistry.subscribe, settingsRegistry.getVersion);
  useEffect(() => { if (onCommand) void import("../screens/Settings.js").catch(() => undefined); }, [onCommand !== undefined]);
  const showKeys = useSyncExternalStore(keyHints.subscribe, keyHints.get);
  const [filters, setFilters] = useState<QuickFindFilters>({ titleOnly: false, inPage: false, date: "any", sort: "bestMatch" });
  const { retry, attempt, failed, setFailed } = useRetry();
  const [fails, setFails] = useState<SearchFails>({});
  const lastAttempt = useRef(attempt);
  const [missing, setMissing] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ key: string; hits: QuickFindHit[]; contentPending?: true; resolving?: boolean; contacts?: Map<string, ObjectMentionRef> }>();
  const [took, setTook] = useState<number | undefined>();
  const [selected, setSelected] = useState<string>();
  const actionList = useRef<HTMLUListElement>(null);
  const [found, setFound] = useState<{ q: string; refs: ObjectMentionRef[]; partial: boolean }>();
  const [actions, setActions] = useState<{ title: string; entries: Entry[]; at: number }>();
  const [actionQuery, setActionQuery] = useState("");
  const filteredActions = useMemo(() => {
    if (!actions) return undefined;
    const aq = fold(actionQuery.trim());
    if (!aq) return actions.entries;
    const terms = aq.split(" ").filter(Boolean);
    return actions.entries.filter((e): e is ObjectAction => !("separator" in e) && terms.every((t) => fold(e.label).includes(t)));
  }, [actions, actionQuery]);
  const [since] = useState(() => Date.now());
  const directory = useMemo(() => (objects ? objectDirectory(() => undefined, desktop ? since : 0) : undefined), [objects, desktop, since]);
  const listID = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // BSD-304/421/438: Fokus (samt Schreibmarke) beim Schließen dorthin zurück, wo er vorher war (Seitenleiste,
  // Editor …) – außer man hat eine Seite oder einen Befehl geöffnet, dann bestimmt das Ziel den Fokus.
  const opened = useRef(false);
  useRestoreFocus(() => opened.current);
  useLayoutEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    void client.warmSearch().catch(() => undefined);
    return () => client.cancelSearch();
  }, [client]);

  // Review 20.11. (Beta-Weg 6): Enter, bevor die Treffer zur Eingabe da sind, öffnete den obersten Eintrag der alten Liste
  // (zuletzt geöffnete Seiten oder Treffer der vorigen Eingabe) – meist die Seite, die schon offen war. Jetzt wartet
  // Enter auf die Treffer genau dieser Eingabe; Befehle stehen sofort fest und öffnen gleich.
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const type = filters.type ?? "all";
  const pageSearch = type === "all" || type === "page" || type === "task";
  const searchDirectory = !filters.inPage && (type === "all" || (!pageSearch && type !== "chat"));
  const beeper = useBeeper();
  const types = directory && onCommand ? TYPE_OPTIONS.filter(o => ai || beeper?.threads.length || o.id !== "chat") : [];
  const searchKey = query.trim() ? JSON.stringify([query, filters, currentPage?.id, attempt]) : "";
  const hits = result?.key === searchKey ? result.hits : undefined;
  const current = !searchKey || !!hits;
  const contentPending = result?.key === searchKey && !!result.contentPending && !failed;
  // Dauert der Seitentext länger, steht es unter den frühen Treffern: Dort kommt er dazu, und keine Zeile verrutscht.
  const [slowKey, setSlowKey] = useState<string>();
  useEffect(() => {
    if (!contentPending) return;
    const timer = setTimeout(() => setSlowKey(searchKey), HOLD_MS);
    return () => clearTimeout(timer);
  }, [contentPending, searchKey]);
  // Gelernte Treffer (shell/searchHabits.ts): nicht im Gast-Tab, nicht beim Wählen einer Seite. Gelesen einmal je Öffnen.
  const learning = !!onCommand && !!objects;
  const [picks] = useState(() => (learning ? readPicks() : []));
  const habits = useMemo(() => habitsFor(query, picks), [query, picks]);
  const [late, setLate] = useState("");
  useEffect(() => {
    if (current) return;
    const timer = setTimeout(() => setLate(searchKey), HOLD_MS);
    return () => clearTimeout(timer);
  }, [searchKey, current]);
  // Audit A03: ein wartendes Enter merkt sich auch, wohin (Tab, daneben) – ⌘/⌥Enter warten genauso auf die Treffer.
  const pendingEnter = useRef<{ i: number; how?: "tab" | "split"; /** Diese Zeile war gemeint; ihr Platz kann sich noch ändern. */ id?: string } | undefined>(undefined);
  useEffect(() => {
    const retried = lastAttempt.current !== attempt;
    lastAttempt.current = attempt;
    setFailed(false);
    if (!query.trim()) {
      setResult(undefined);
      setTook(undefined);
      return;
    }
    if (!pageSearch) {
      setResult({ key: searchKey, hits: [] });
      setTook(undefined);
      return;
    }
    let alive = true, finishing = false, published = 0;
    const t0 = performance.now();
    const keepHits = () => setResult(before => before?.key === searchKey ? before : { key: searchKey, hits: [] });
    let counted = false;
    const fail = () => { setFailed(true); if (!counted) setFails((before) => countSearchFail(before, { now: Date.now(), retried })); counted = true; };
    // A busy store may still return useful hits after the warning. Keep that
    // request alive, but never reopen an item from a delayed Enter.
    const timeout = setTimeout(() => {
      pendingEnter.current = undefined;
      fail();
      keepHits();
      setTook(undefined);
      diagnosticsLog.add("warning", "quick find: worker response overdue");
    }, 10_000);
    const page = (id: string) => id.startsWith("page:") ? id.slice(5) : undefined;
    const boost = new Map([...habits.points].flatMap(([id, n]) => { const p = page(id); return p ? [[p, n] as const] : []; }));
    const first = habits.top?.exact && !filtered(filters) ? page(habits.top.id) : undefined;
    const options = { filters: toSearchFilters(filters, currentPage?.id), sort: filters.sort,
      ...(boost.size ? { habits: { boost, ...(first ? { first } : {}) } } : {}) };
    const publish = async (r: SearchResult) => {
      const version = ++published;
      const next = { key: searchKey, hits: r.hits, contentPending: r.contentPending };
      const ids = new Set(r.hits.filter(h => h.kind === "row").map(h => h.pageID));
      const resolve = desktop && type === "all" && ids.size > 0;
      if (resolve) setResult({ ...next, resolving: true });
      const contacts = resolve ? await contactRows(ids, since).catch(() => {
        if (alive && version === published) setMissing(sources => [...sources, "contact"]);
        return undefined;
      }) : undefined;
      if (!alive || version !== published) return;
      setResult({ ...next, contacts });
      setTook(performance.now() - t0);
    };
    void (async () => {
      let r = await client.search(query, undefined, { ...options, early: true });
      if (!alive) return;
      if (r?.contentPending) {
        void publish(r);
        finishing = true;
        r = await client.search(query, undefined, options);
        finishing = false;
      }
      if (!alive) return;
      if (!r) throw new Error("Missing search response");
      clearTimeout(timeout);
      setFailed(false);
      setFails({});
      await publish(r);
    })().catch((e: unknown) => {
      // BSD-643: Ein wartendes Enter verfällt; schon sichtbare Treffer bleiben.
      if (!alive) return;
      clearTimeout(timeout);
      pendingEnter.current = undefined;
      fail();
      finishing = false;
      diagnosticsLog.add("warning", `quick find: search failed (${e instanceof Error ? e.message : String(e)})`);
      keepHits();
      setTook(undefined);
    });
    return () => {
      alive = false;
      clearTimeout(timeout);
      if (finishing) client.cancelSearch();
    };
  }, [client, query, filters, currentPage?.id, attempt, setFailed, desktop, since, habits, pageSearch, type]);

  // Andere Arten aus dem Objekt-Verzeichnis (nicht bei „In this page“: das gilt nur für Seiten).
  const q = query.trim();
  useEffect(() => {
    setMissing((before) => before.length ? [] : before);
    if (!directory || !q || !searchDirectory) { setFound(undefined); return; }
    const request = new AbortController();
    const unavailable = (type: string) => {
      if (request.signal.aborted) return;
      diagnosticsLog.add("warning", `quick find: ${type} source unavailable`);
      setMissing(sources => [...sources, type]);
    };
    const publish = (refs: ObjectMentionRef[], partial: boolean) => {
      if (request.signal.aborted) return;
      setFound({ q, partial, refs: refs.filter(r => !!routeOfObject(parseObjectLink(r.link) ?? { type: "", id: "" })) });
    };
    void directory.search(q, unavailable, refs => publish(refs, true), request.signal, { type, titleOnly: filters.titleOnly })
      .then(refs => publish(refs, false), () => unavailable("directory"));
    return () => request.abort();
  }, [directory, q, searchDirectory, type, filters.titleOnly, attempt]);
  // Die Liste wurde früher mit jeder Taste kurz leer, bis der Worker antwortete. Jetzt bleibt das Vorige so lange stehen;
  // Enter wartet weiter auf die Treffer dieser Eingabe. Zeilen, deren Art noch ungeklärt ist, bleiben nicht.
  const terms = fold(q).split(" ").filter(Boolean);
  const holdAll = !current && late !== searchKey;
  const matching = (...texts: (string | undefined)[]) => terms.every((t) => texts.some((x) => x && fold(x).includes(t)));
  const fits = (...texts: (string | undefined)[]) => holdAll || matching(...texts);
  const directoryHits = !searchDirectory || !found || !q ? [] : found.q === q ? found.refs : found.refs.filter((r) => fits(r.title, r.detail));

  const recentHits: QuickFindHit[] = recent.filter((r) => titles.has(r.id)).slice(0, desktop && onCommand ? 3 : places ? 5 : 8).map((r) => ({ pageID: r.id, title: titles.get(r.id)!, path: "", kind: outline?.nodes[r.id]?.kind ?? "page" }));
  // Beim ersten Buchstaben gibt es noch keine Treffer: vom zuletzt Geöffneten nur, was wirklich passt, nie als falscher Treffer.
  const held = result ? result.hits.filter((h) => (!result.resolving || h.kind !== "row") && fits(h.title, h.snippet)) : recentHits.filter((h) => matching(h.title));
  const pages = !q ? (type === "all" ? recentHits : []) : hits ?? (type === "all" && !filters.titleOnly ? held : []);
  const snapshot = useShell(client, (s) => (onCommand ? s.agents : undefined)); // „Assign a task to …“ und laufende Läufe stehen unter den Befehlen
  // 11.12.2026: „Hand to the main agent: …“ stand bei jeder Suche mit drei Wörtern ganz oben, über den Seiten, und Enter
  // gab die Suche an den Agenten statt die gefundene Seite zu öffnen. Er kommt nur, wenn die Suche nichts gefunden hat.
  // Etappe 1 (12.12.2026): ein eingefügter Link (`based://…`, App-Adresse mit `#…`) öffnet das Ding direkt.
  const narrowed = filtered(filters);
  const linked = onCommand && type === "all" ? objectFromLink(query) : undefined;
  const chat = useChatSearch(client, directory && ai && (type === "all" || type === "chat") && !filters.inPage && !linked ? q : "", filters.titleOnly, 8, attempt);
  const unavailable = [...new Set(chat.error ? [...missing, "chat"] : missing)];
  const sourceError = missing.length > 0;
  const incomplete = failed || unavailable.length > 0;
  const stuck = failed && (fails.fails ?? 0) > 1;
  const problem = failed || unavailable.length !== 1 ? "all search results" : `${objectNoun(unavailable[0]!)} results`;
  const waiting = contentPending || chat.loading || (!!directory && !!q && searchDirectory && (found?.q !== q || found.partial) && !sourceError);
  const others: ObjectMentionRef[] = [
    ...chat.hits.map(h => ({
      title: h.title || "New chat", noun: "Chat", group: "Chats",
      link: linkOf({ type: "chat", id: h.id, ...(h.message ? { block: h.message } : {}) }),
      ...(h.snippet ? { detail: h.snippet } : {}),
    })),
    ...directoryHits.filter(h => !h.link.startsWith("based://chat/")),
  ];
  // Kontakte und Firmen sind zugleich Zeilen. Ihr Treffer öffnet direkt die vollständige Kontaktseite.
  const matched = new Set<string>();
  const pageItems: Item[] = pages.map(page => {
    const object = q ? result?.contacts?.get(page.pageID) : undefined;
    if (!object) return page;
    matched.add(object.link);
    return { object, libraryType: page.libraryType };
  });
  const linkCommand: NavCommand[] = linked && routeOfObject(linked) ? [{ id: OPEN_LINK + linkOf(linked), label: `Open linked ${OBJECT_NOUN[linked.type] ?? "item"}`, keywords: [] }] : [];
  // Private hits never enter search habits, object links or the command dispatcher.
  const messages = useMemo(() => {
    if (!beeper?.threads.length || !q || !onCommand || linked || filters.inPage || (type !== "all" && type !== "chat")) return [];
    const after = toSearchFilters(filters, undefined, new Date(since)).editedAfter;
    const matches = entries(beeper.threads, "all").filter(({ thread, message }) =>
      (after === undefined || Date.parse(message.timestamp) >= (after + 978307200) * 1000) &&
      matching(filters.titleOnly ? label(thread.chat) : searchText(thread, message, snapshot)));
    if (filters.sort.endsWith("Oldest")) matches.reverse();
    return matches.slice(0, 12)
      .map(({ thread, message }): QuickCommand & { message: typeof message } => ({
        id: "beeper:" + JSON.stringify([message.accountID, message.chatID, message.id]),
        icon: "chat", noun: "Go to", keywords: [], message,
        label: "Beeper · " + label(thread.chat) + " · " + byline(message),
        where: message.text?.slice(0, 120),
      }));
  }, [beeper, q, onCommand, linked, filters, type, since, snapshot]);
  const commands: NavCommand[] = [...linkCommand, ...(onCommand && !linked && type === "all" ? matchCommands(query, { ai }) : []).filter((c) => !c.id.startsWith("team.hand:") || (!incomplete && !waiting && current && hits !== undefined && hits.length === 0 && !others.length && !messages.length))];
  if (desktop) commands.sort((a, b) => Number(fold(b.label) === fold(q)) - Number(fold(a.label) === fold(q)));
  const jumps: Item[] = desktop && !q && onCommand && type === "all" ? NAV.filter(n => n.home === "top" && navAvailable(n.id, { ai, advanced: true }))
    .map(n => ({ command: { id: n.id, label: n.name, keywords: [] } })) : [];
  const further = !q && onCommand && places && type === "all" ? places : [];
  // Funktionen, Reiter und Einstellungen: nach den ersten Seiten, damit Enter weiter die gefundene Seite öffnet. Nur wer
  // „new …“ tippt, will anlegen und bekommt das zuerst.
  // Pfeiltasten und eintreffende Treffer ändern daran nichts: nur je Eingabe durchsuchen (alle Einstellungen, mit Tippfehlern).
  const wantsQuick = !!onCommand && !linked && !filtered(filters);
  const quick = useMemo(() => wantsQuick && create ? quickCommands(query, { ai, create }) : { create: [], more: [] }, [wantsQuick, query, ai, create, settingsVersion]);
  // „routines“ heißt genau ein Reiter: er steht vor „Agents“, das nur über ein Stichwort passt. Ohne Bereich davor
  // bleibt die Reihenfolge, dann zählt eine gleichnamige Seite mehr.
  const named = commands.length > 0 && !commands.some((c) => fold(c.label) === fold(q)) ? quick.more.filter((c) => c.noun === "Go to" && fold(c.label) === fold(q)) : [];
  const functions = quick.more.filter((c) => !named.includes(c));
  const first = [...quick.create, ...named, ...commands];
  // Befehle stehen vor den Seiten; die Auswahl läuft über beide
  const { ahead, rest } = namesFirst(q, pageItems.map((it) => "object" in it ? it.object : it as QuickFindHit), others.filter(o => !matched.has(o.link)));
  const listed: Item[] = [...first.map((c) => ({ command: c })), ...ahead.map((o) => ({ object: o })), ...pageItems.slice(0, 3), ...functions.map((c) => ({ command: c })), ...pageItems.slice(3), ...rest.map((o) => ({ object: o })), ...messages.map(command => ({ command })), ...jumps, ...further.map((c) => ({ command: { ...c, keywords: [] } }))];
  // BSD-439: Befehle fallen beim Tippen sofort weg, Treffer kommen später – die Auswahl bleibt nie hinter dem Listenende.
  const identity = (it: Item) => {
    if ("command" in it) return "command:" + it.command.id;
    if (!("object" in it)) return "page:" + it.pageID;
    const ref = parseObjectLink(it.object.link);
    return ref && (ref.type === "person" || ref.type === "company") ? "page:" + ref.id : it.object.link;
  };
  // Was man zu dieser Eingabe sonst öffnet, steht oben. War sie bisher länger, geht ein genau so heißender Eintrag vor.
  const nameOf = (it: Item) => "command" in it ? it.command.label : "object" in it ? it.object.title : it.title;
  const learned = habits.top && !narrowed && filters.sort === "bestMatch" && (habits.top.exact || !listed.some((it) => fold(nameOf(it).trim()) === fold(q))) ? habits.top.id : undefined;
  const learnedAt = learned ? listed.findIndex((it) => identity(it) === learned) : -1;
  const items = learnedAt > 0 ? [listed[learnedAt]!, ...listed.slice(0, learnedAt), ...listed.slice(learnedAt + 1)] : listed;
  // Einträge, die Enter sofort öffnen darf: Befehle vorn, solange kein gelernter Treffer mehr davor rücken kann.
  const settled = learned && learnedAt < 0 ? 0 : items.findIndex((it) => !("command" in it));
  const sure = settled < 0 ? items.length : settled;
  const resolving = (it?: Item) => !!(hits && result?.resolving && it && "kind" in it && it.kind === "row");
  // Die vorige Liste verhindert Flackern. Erst die Antwort der jeweiligen Quelle gibt ihre Ziele frei.
  const heldPages = current ? undefined : new Set(pageItems);
  const heldObjects = found?.q === q ? undefined : new Set(directoryHits);
  const stale = (it?: Item) => !!it && (heldPages?.has(it) || ("object" in it && heldObjects?.has(it.object)));
  const actionable = (it?: Item) => !!it && !("command" in it) && !stale(it) && !resolving(it);
  const earlySelection = useRef<{ key: string; id: string } | undefined>(undefined);
  const preferred = selected ?? (!contentPending && earlySelection.current?.key === searchKey ? earlySelection.current.id : undefined);
  const cur = preferred ? Math.max(0, items.findIndex(it => identity(it) === preferred)) : 0;
  useLayoutEffect(() => {
    const item = items[cur];
    if (contentPending && hits?.length && item && !stale(item)) earlySelection.current = { key: searchKey, id: identity(item) };
  });
  const select = (i: number) => {
    if (pendingEnter.current?.i !== i) pendingEnter.current = undefined;
    if (items[i] && !stale(items[i])) setSelected(identity(items[i]));
  };
  // Die Auswahl bleibt sichtbar, wenn man mit den Pfeiltasten über den Rand der Liste hinausgeht.
  useEffect(() => {
    (actions ? actionList : list).current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [cur, items.length, actions?.at, searchKey]);
  const change = (next: Partial<QuickFindFilters>) => {
    pendingEnter.current = undefined;
    earlySelection.current = undefined;
    setActionQuery("");
    setActions(undefined);
    setSelected(undefined);
    setResult(undefined);
    if (next.type || next.titleOnly !== undefined || next.inPage !== undefined) setFound(undefined);
    setFilters((f) => ({ ...f, ...next }));
  };
  const setFilter = (next: Partial<QuickFindFilters>) => {
    change(next);
    input.current?.focus(); // nach „Clear filters“ weitertippen können
  };
  const selectType = (value: SearchType) => {
    if (value === "all" || value === "task" || value === "page") change({ type: value });
    else change({ type: value, inPage: false, date: "any", sort: "bestMatch" });
  };
  const changeQuery = (value: string) => {
    pendingEnter.current = undefined;
    earlySelection.current = undefined;
    setQuery(value);
    setSelected(undefined);
    setActionQuery("");
    setActions(undefined);
  };
  const open = (i: number, how?: "tab" | "split") => {
    const it = items[i];
    if (!it || stale(it)) return;
    if (resolving(it)) {
      pendingEnter.current = { i, how, id: identity(it) };
      return;
    }
    opened.current = true;
    if ("command" in it && it.command.id.startsWith("beeper:")) {
      const hit = messages.find(m => m.id === it.command.id);
      if (hit && focusMessage(hit.message)) onCommand?.("notifications");
      return;
    }
    if (learning && q) recordPick(q, identity(it));
    if ("command" in it) { onCommand?.(it.command.id); return; }
    const ref = refOfItem(it);
    const route = ref && routeOfObject(ref);
    if (objects && route && (how || "object" in it)) { onClose(); objects.open(route, how); return; }
    if (!("object" in it)) onOpen(it.pageID, it.blockID);
  };
  /** → : Aktionen des Treffers (wie im Rechtsklick), Enter führt aus, ← oder Esc zurück zur Liste. */
  const showActions = (i: number) => {
    // Audit A03: Aktionen nie für einen Treffer der vorigen Eingabe
    const it = items[i];
    const ref = it && refOfItem(it);
    const el = list.current?.querySelector<HTMLElement>(`#${CSS.escape(`${listID}-${i}`)}`);
    if (!objects || !it || !ref || !el || !actionable(it)) return false;
    pendingEnter.current = undefined;
    const entries = objectMenu(ref, el, objects);
    select(i);
    input.current?.focus();
    setActionQuery("");
    setActions({ title: "command" in it ? "" : "object" in it ? it.object.title : it.title, entries, at: entries.findIndex((e) => !("separator" in e)) });
    return true;
  };
  const runAction = (e: Entry | undefined) => {
    if (!e || "separator" in e) return;
    opened.current = true;
    onClose();
    e.run();
  };
  const moveAction = (d: number) => {
    if (!actions || !filteredActions?.length) return;
    let at = Math.max(0, Math.min(actions.at, filteredActions.length - 1));
    for (let n = 0; n < filteredActions.length; n++) {
      at = Math.max(0, Math.min(filteredActions.length - 1, at + d));
      if (!("separator" in filteredActions[at]!)) break;
    }
    setActions({ ...actions, at });
  };
  const enter = (how?: "tab" | "split") => {
    if ((!items.length && waiting) || (!selected && (enterWaits(cur, sure, current) || stale(items[cur])))) pendingEnter.current = { i: cur, ...(how ? { how } : {}) };
    else open(cur, how);
  };
  // Die Treffer zur Eingabe sind da: ein wartendes Enter öffnet jetzt (gleiche Stelle in der neuen Liste).
  useEffect(() => {
    const p = pendingEnter.current;
    const i = p?.id === undefined ? p?.i ?? 0 : items.findIndex(it => identity(it) === p.id);
    if (p === undefined || !current || (contentPending && !hits?.length) || resolving(items[i]) || (waiting && (!items.length || stale(items[i])))) return;
    pendingEnter.current = undefined;
    const it = items[i];
    if (!opensLate(it)) return;
    // In einen Tab oder daneben geht nur, was eine Route hat; sonst wie Enter.
    open(i, p.how && it && refOfItem(it) ? p.how : undefined);
  }, [hits, result?.resolving, searchKey, waiting, items.length, found, contentPending]);

  const hint = (i: number, active = cur) => {
    if (!desktop || !showKeys) return null;
    const key = i === active ? "Enter" : !actions && i < 9 ? "Ctrl+Shift+" + (i + 1) : undefined;
    return key ? <span className="qf-key" aria-hidden="true"><BasedKeys keys={key} /></span> : null;
  };
  // A listbox option cannot contain a second interactive control. Reserve its
  // place and put one real button next to the list, aligned with the selection.
  const moreButton = useRef<HTMLSpanElement>(null);
  const active = items[cur];
  const canAct = !actions && desktop && !!objects && actionable(active);
  const more = (i: number) => desktop && objects && actionable(items[i]) && (
    <span className="qf-more-slot" aria-hidden="true">
      {showKeys && cur === i && <BasedKeys keys="ArrowRight" />}
      <span className="qf-more-anchor" />
    </span>
  );
  useLayoutEffect(() => {
    const results = list.current;
    const button = moreButton.current;
    const container = button?.parentElement;
    const anchor = results?.querySelector<HTMLElement>('[aria-selected="true"] .qf-more-anchor');
    if (!canAct || !results || !button || !container || !anchor) return;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const box = results.getBoundingClientRect();
      const dialog = container.getBoundingClientRect();
      const y = a.top + a.height / 2;
      button.style.visibility = y >= box.top + button.offsetHeight / 2 && y <= box.bottom - button.offsetHeight / 2 ? "visible" : "hidden";
      button.style.top = (y - dialog.top) + "px";
      button.style.left = (a.left + a.width / 2 - dialog.left) + "px";
    };
    // Der Beobachter meldet sich nach jedem Anmelden einmal selbst, vor dem Zeichnen und mit fertigem Layout. Selbst
    // gemessen erzwang jeder Zwischenstand der Liste ein Layout (je Taste mehrere).
    const observer = new ResizeObserver(place);
    observer.observe(results);
    observer.observe(anchor);
    results.addEventListener("scroll", place, { passive: true });
    return () => {
      results.removeEventListener("scroll", place);
      observer.disconnect();
    };
  }, [canAct, cur, active, showKeys]);
  // Ein Knopf für alle Zeilen, damit ihn nicht jede Pfeiltaste samt Tooltip neu zeichnet.
  const actOnCurrent = useRef<() => void>(() => undefined);
  actOnCurrent.current = () => void showActions(cur);
  const moreIcon = useMemo(() => <BasedIconButton label="Show actions" icon={<Icon name="more" size={18} />} onClick={() => actOnCurrent.current()} />, []);
  const back = () => { setActionQuery(""); setActions(undefined); input.current?.focus(); };
  const head = actions ? `Actions · ${actions.title || "Untitled"}`
    : waiting && !items.length ? "Searching…" : hits ? (!items.length ? "" : !ahead.length && hits.length && hits.every(h => h.approx) ? "Closest matches" : "")
    : q ? (items.length ? "" : "Searching…") : pages.length ? "Recent" : jumps.length || further.length ? "Go to" : "";
  const textLate = contentPending && slowKey === searchKey && items.length > 0;
  const none = !incomplete && !waiting && !!hits && hits.length === 0 && first.length + functions.length === 0 && others.length === 0 && !messages.length;
  const native = !desktop && !!onCommand && nativeScreens();
  const nativeList = nativeRows();
  const nativeRow = (it: Item, i: number) => {
    const text = (s: string | undefined) => s?.replace(/\s+/g, " ").trim();
    const command = "command" in it ? it.command : undefined, object = "object" in it ? it.object : undefined;
    const page = !command && !object ? it as QuickFindHit : undefined, ref = object && parseObjectLink(object.link);
    const detail = page ? text(page.snippet) || page.path : object ? text(object.detail) : undefined;
    const kind: string | undefined = command ? ("noun" in command ? String(command.noun) : undefined) : object ? object.noun : page!.task ? "Task" : page!.libraryType?.name ?? KIND_NOUN[page!.kind];
    const place = command && further.find((p) => p.id === command.id);
    return nativeList.row({ id: identity(it), title: (command?.label ?? object?.title ?? page!.title) || "Untitled", ...(detail ? { detail } : {}), ...(q && kind ? { end: kind } : {}),
      lead: page ? pageLead(outline?.nodes[page.pageID]?.icon, page.kind !== "page", page.pageID) : symbolLead(object ? OBJECT_ICON[ref?.type ?? ""] ?? "page" : place ? place.icon : command && "icon" in command ? command.icon as IconName : COMMAND_ICON[command!.id] ?? "right", command?.label) }, () => open(i));
  };
  const nativeItems = native ? items.map(nativeRow) : [], split = items.length - further.length;
  useNativePart("search", !native ? undefined : {
    sections: q ? (nativeItems.length ? [{ id: "hits", ...(head ? { title: head } : {}), rows: nativeItems }] : [])
      : [{ id: "recent", title: "Recent", rows: nativeItems.slice(0, split) }, { id: "places", title: "Go to", rows: nativeItems.slice(split) }].filter((s) => s.rows.length),
    chips: q || narrowed ? [{ id: "titleOnly", label: "Title only", on: filters.titleOnly }, ...types.filter(o => o.id !== "all").map(o => ({ id: "type:" + o.id, label: o.label, on: o.id === type })),
      ...(currentPage && pageSearch ? [{ id: "inPage", label: "In this page", on: filters.inPage }] : []),
      ...DATE_OPTIONS.filter((o) => pageSearch && o.id !== "any").map((o) => ({ id: "date:" + o.id, label: o.label, on: filters.date === o.id }))] : [],
    ...(q && !nativeItems.length && !none && !incomplete ? { status: "Searching…" } : textLate ? { status: TEXT_LATE } : {}),
    ...(none ? { empty: { title: `No results for “${q}”`, text: narrowed ? "Try without the filters." : "Try fewer words." } } : {}),
    ...(incomplete ? { retry: true as const, status: `Couldn’t load ${problem}.${stuck ? " Save any open work, then close and reopen Based." : ""}` } : {}),
  }, { ...nativeList.on, close: onClose, retry, query: changeQuery, go: () => enter(),
    chip: (id: string) => id.startsWith("type:") ? selectType(id.slice(5) === type ? "all" : id.slice(5) as SearchType) : change(id === "titleOnly" ? { titleOnly: !filters.titleOnly } : id === "inPage" ? { inPage: !filters.inPage } : { date: filters.date === id.slice(5) ? "any" : id.slice(5) as QuickFindFilters["date"] }) });
  if (native) return <div data-native-page="search" hidden />;
  return (
    <div className="qf-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Quick Find" className="qf quick-find" data-desktop={desktop || undefined} onKeyDown={(e) => {
        if (composing(e)) return;
        if (e.key === "Escape") { e.preventDefault(); if (actions) { setActionQuery(""); setActions(undefined); input.current?.focus(); } else onClose(); return; }
        // BSD-304: Tab bleibt im Dialog (aria-modal) – vom letzten Element zurück zum ersten und umgekehrt.
        if (e.key === "Tab") {
          const focusables = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button, [href], select, textarea, [tabindex]:not([tabindex='-1'])")]
            .filter((el) => !el.hasAttribute("disabled") && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
          const first = focusables[0], last = focusables[focusables.length - 1];
          if (!first || !last) return;
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      }}>
        <div className="qf-field">
          {actions ? <BasedIconButton label="Back to results" icon={<Icon name="back" size={18} />} onClick={back} />
            : <Icon name="search" size={19} />}
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={actions ? listID + "-actions" : listID}
            aria-activedescendant={actions ? (filteredActions?.[actions.at] ? `${listID}-act-${actions.at}` : undefined) : items[cur] ? `${listID}-${cur}` : undefined}
            aria-label={actions ? `Filter actions for ${actions.title || "Untitled"}` : desktop ? "Search pages, rows, people, mail, files and commands" : "Search pages"}
            placeholder={actions ? "Filter actions…" : objects ? "Search workspace…" : "Search pages…"}
            value={actions ? actionQuery : query}
            onChange={(e) => {
              if (actions) {
                const v = e.target.value;
                setActionQuery(v);
                setActions((a) => a ? { ...a, at: 0 } : a);
              } else {
                changeQuery(e.target.value);
              }
            }}
            onKeyDown={(e) => {
              if (composing(e)) return;
              if (desktop && !actions && !e.altKey && !e.metaKey && e.ctrlKey && e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
                const i = Number(e.code.slice(-1)) - 1;
                if (items[i]) { e.preventDefault(); pendingEnter.current = undefined; open(i); return; }
              }
              if (actions) {
                const shown = filteredActions ?? [];
                const atStart = e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); moveAction(e.key === "ArrowDown" ? 1 : -1); }
                else if (e.key === "Enter") {
                  e.preventDefault();
                  const idx = Math.max(0, Math.min(actions.at, shown.length - 1));
                  const picked = shown[idx] && !("separator" in shown[idx]!) ? shown[idx] : shown.find((x) => !("separator" in x));
                  runAction(picked);
                } else if (e.key === "Escape" || (e.key === "Backspace" && !actionQuery) || (e.key === "ArrowLeft" && (!actionQuery || atStart))) {
                  e.preventDefault();
                  e.stopPropagation();
                  setActionQuery("");
                  setActions(undefined);
                }
                return;
              }
              const atEnd = e.currentTarget.selectionStart === e.currentTarget.value.length && e.currentTarget.selectionEnd === e.currentTarget.value.length;
              if (e.key === "ArrowRight" && atEnd && !e.shiftKey && showActions(cur)) { e.preventDefault(); return; }
              if (e.key === "Enter" && objects && (e.metaKey || e.ctrlKey || e.altKey) && (!items[cur] || refOfItem(items[cur]!))) {
                e.preventDefault();
                enter(e.altKey ? "split" : "tab");
                return;
              }
              if (e.key === "ArrowDown") {
                e.preventDefault();
                select(Math.max(0, Math.min(items.length - 1, cur + 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                select(Math.max(0, cur - 1));
              } else if (e.key === "PageDown" || e.key === "PageUp") {
                e.preventDefault();
                select(Math.max(0, Math.min(items.length - 1, cur + (e.key === "PageDown" ? PAGE : -PAGE))));
              } else if (e.key === "Enter") {
                e.preventDefault();
                enter();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation(); // sonst schließt der Dialog ein zweites Mal
                onClose();
              }
            }}
          />
          <span className="qf-close">
            <BasedIconButton label="Close search" icon={<Icon name="close" size={20} />} onClick={onClose} />
          </span>
        </div>
        {/* Elija 22.11.2026: Filter gelten nur für die Suche – sie erscheinen mit dem ersten Zeichen (oder solange einer
            gesetzt ist). Das leere Feld zeigt nur „Recent“ und die Befehle. */}
        {!actions && (query.trim() || narrowed || filters.sort !== "bestMatch") ? <div className="qf-filters" role="group" aria-label="Filters">
          {types.length > 0 && <label className="qf-chip qf-select" data-active={type !== "all" ? "" : undefined}>
            <span className="sr-only">Content type</span>
            <select aria-label="Content type" value={type} onChange={(e) => selectType(e.target.value as SearchType)}>
              {types.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
            <Icon name="chevron" size={14} />
          </label>}
          <BasedChip label="Title only" pressed={filters.titleOnly} onChange={(on) => change({ titleOnly: on })} />
          {pageSearch && <>
          {currentPage ? (
            <BasedChip label="In this page" pressed={filters.inPage} tooltip={`Only “${currentPage.title}” and its sub-pages`} onChange={(on) => change({ inPage: on })} />
          ) : null}
          <label className="qf-chip qf-select" data-active={filters.date !== "any" ? "" : undefined}>
            <span className="sr-only">Edited</span>
            <select aria-label="Edited" value={filters.date} onChange={(e) => change({ date: e.target.value as QuickFindFilters["date"] })}>
              {DATE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
            <Icon name="chevron" size={14} />
          </label>
          <label className="qf-chip qf-select" data-active={filters.sort !== "bestMatch" ? "" : undefined}>
            <span className="sr-only">Sort</span>
            <select aria-label="Sort" value={filters.sort} onChange={(e) => change({ sort: e.target.value as QuickFindFilters["sort"] })}>
              {SORT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
            <Icon name="chevron" size={14} />
          </label>
          </>}
        </div> : null}
        {(actions || q || !desktop) && head && <div className="qf-head t-meta" data-testid="qf-head">{head}</div>}
        {actions ? (
          <ul ref={actionList} id={listID + "-actions"} role="listbox" aria-label="Actions" className="qf-list" data-testid="qf-actions">
            {(filteredActions ?? []).length ? (filteredActions ?? []).map((a, i) => "separator" in a ? <li key={"sep" + i} role="presentation" className="qf-sep" /> : (
              <li key={a.label} id={`${listID}-act-${i}`} role="option" aria-selected={i === actions.at} className="qf-item" data-danger={a.destructive ? "" : undefined}
                onPointerMove={e => { if (e.movementX || e.movementY) setActions({ ...actions, at: i }); }} onClick={() => runAction(a)}>
                <span className="tile"><Icon name={(a.icon as IconName | undefined) ?? "right"} size={18} /></span>
                <span className="grow"><strong>{a.label}</strong></span>
                {hint(i, actions.at)}
              </li>
            )) : (
              <li className="qf-none" data-testid="qf-actions-none">
                <strong>No matching actions for “{actionQuery.trim()}”</strong>
              </li>
            )}
          </ul>
        ) : null}
        <ul ref={list} id={listID} role="listbox" aria-label="Results" className="qf-list" hidden={!!actions} data-took={took === undefined ? undefined : took.toFixed(1)}>
          {items.map((h, i) => <Fragment key={"object" in h ? h.object.link : identity(h)}>
            {further.length > 0 && i > 0 && i === items.length - further.length && <li role="presentation" className="qf-head t-meta">Go to</li>}
            {desktop && !q && (i === 0 || i === pages.length) && <li role="presentation" className="qf-head t-meta">{i < pages.length ? "Recent" : "Go to"}</li>}
            {"command" in h ? (
              <li id={`${listID}-${i}`} role="option" aria-selected={i === cur} className="qf-item" data-testid="qf-command"
                onPointerMove={e => { if (!pendingEnter.current && (e.movementX || e.movementY)) select(i); }} onClick={() => open(i)}>
                <span className="tile"><Icon name={"icon" in h.command ? h.command.icon : COMMAND_ICON[h.command.id] ?? "right"} size={18} /></span>
                <span className="grow" title={h.command.label}><strong>{h.command.label}</strong>
                  {"where" in h.command && h.command.where ? <span className="t-desc qf-path"> — {h.command.where}</span> : null}
                </span>
                {q && <span className="t-desc qf-kind">{"noun" in h.command ? h.command.noun : isDestination(h.command.id) ? "Go to" : "Command"}</span>}
                {hint(i)}
              </li>
            ) : "object" in h ? (
              <li id={`${listID}-${i}`} role="option" aria-selected={i === cur} aria-disabled={stale(h) || undefined} className="qf-item" data-testid="qf-object" data-object={stale(h) ? undefined : h.object.link}
                onPointerMove={e => { if (!pendingEnter.current && (e.movementX || e.movementY)) select(i); }} onClick={() => open(i)}>
                <span className="tile"><Icon name={OBJECT_ICON[parseObjectLink(h.object.link)?.type ?? ""] ?? "right"} size={18} /></span>
                <span className="grow" title={h.object.title}>
                  <ResultTitle text={h.object.title} query={query} desktop={desktop} />
                  {h.object.detail ? <span className="t-desc qf-path"> — <Highlight text={h.object.detail} query={query} /></span> : null}
                </span>
                <span className="t-desc qf-kind">{h.libraryType ? <LibraryTypeBadge type={h.libraryType} /> : h.object.noun}</span>
                {hint(i)}{more(i)}
              </li>
            ) : (
              <li
                data-object={objects && actionable(h) ? h.blockID ? linkOf(pageRef(h)) : objectAttr("page", h.pageID) : undefined}
                id={`${listID}-${i}`}
                role="option"
                aria-disabled={stale(h) || undefined}
                aria-selected={i === cur}
                className="qf-item"
                onPointerMove={e => { if (!pendingEnter.current && (e.movementX || e.movementY)) select(i); }}
                onClick={() => open(i)}
              >
                <span className="tile"><Icon name={h.task ? "check" : h.kind === "page" ? "page" : "database"} size={18} /></span>
                <span className="grow" title={h.title}>
                  <ResultTitle text={h.title} query={query} desktop={desktop} exact={!h.approx} />
                  {h.path ? <span className="t-desc qf-path"> — {h.path}</span> : null}
                  {h.snippet ? <span className="t-desc qf-snippet" data-testid="qf-snippet"><Highlight text={h.snippet} query={query} exact={!h.approx} /></span> : null}
                </span>
                {objects ? <span className={q && (resolving(h) || h.libraryType) ? "t-desc qf-kind" : "qf-kind sr-only"}>{resolving(h) ? "Checking…" : h.libraryType ? <LibraryTypeBadge type={h.libraryType} /> : h.task ? "Task" : KIND_NOUN[h.kind]}</span> : null}
                {hint(i)}{more(i)}
              </li>
            )}
          </Fragment>)}
          {textLate && <li role="presentation" className="qf-head t-meta" data-testid="qf-text-late">{TEXT_LATE}</li>}
          {none ? (
            <li className="qf-none" data-testid="qf-none">
              <strong>No results for “{query.trim()}”</strong>
              {narrowed ? <BasedButton label="Clear filters" onClick={() => setFilter({ type: "all", titleOnly: false, inPage: false, date: "any" })} />
                : <BasedButton label="Clear search" onClick={() => { changeQuery(""); input.current?.focus(); }} />}
            </li>
          ) : null}
        </ul>
        {canAct && <span className="qf-more" ref={moreButton}>
          {moreIcon}
        </span>}
        {incomplete && <LoadProblem what={problem} retry={retry} stuck={stuck} />}
      </div>
    </div>
  );
}

const ResultTitle = memo(function ResultTitle({ text, query, desktop, exact = false }: { text: string; query: string; desktop?: boolean; exact?: boolean }) {
  if (!desktop || text.length <= 48) return <strong><Highlight text={text} query={query} exact={exact} /></strong>;
  const end = Array.from(text).slice(-12).join("");
  const split = text.length - end.length;
  const ranges = highlightRanges(text, query, exact);
  return <strong className="qf-long"><span>{highlightSlice(text, ranges, 0, split)}</span><span>{highlightSlice(text, ranges, split, text.length)}</span></strong>;
});

const isDestination = (id: string) => id === "meetings" || id === "dashboard" || NAV.some(n => n.id === id);

const COMMAND_ICON: Record<string, IconName> = { notifications: "inbox", calendar: "calendar", team: "agent", customers: "person", mail: "mail", home: "home", chat: "chat", tasks: "check", coding: "terminal", graph: "graph", meetings: "mic", meeting: "plus", library: "library", apps: "apps", templates: "template", trash: "trash", settings: "settings",
  projects: "folder", connections: "link", drive: "drive", foryou: "bulb", dashboard: "board", ideaFiling: "bulb", report: "flag" };

const PAGE = 8;

/**
 * Markiert, was die Suche gemeint hat: die Begriffe selbst (Groß/klein und Akzente egal) und – wenn ein Begriff so
 * nicht vorkommt – das Wort, das ihm bis auf Tippfehler gleicht (gleiche Regel wie die Suche im Worker).
 * `exact`: Der Treffer enthält die Begriffe genau. Was ihnen nur ähnlich sieht, war nicht gemeint.
 */
export function highlightRanges(text: string, query: string, exact = false): [number, number][] {
  const terms = fold(query.trim()).split(" ").filter(Boolean);
  if (terms.length === 0) return [];
  const folded = fold(text);
  // `fold` kann die Länge ändern (ß → ss): dann lieber nichts markieren als an der falschen Stelle.
  if (folded.length !== text.length) return [];
  // „bkf“ für „Based komplett fertigstellen“: die Anfangsbuchstaben markieren
  if (terms.length === 1 && terms[0]!.length > 1 && !folded.includes(terms[0]!) && titleInitials(folded).startsWith(terms[0]!)) {
    return [...folded.matchAll(/[\p{L}\p{N}]+/gu)].slice(0, terms[0]!.length).map((m) => [m.index, m.index + 1]);
  }
  const ranges: [number, number][] = [];
  for (const t of terms) {
    let found = false;
    for (let i = folded.indexOf(t); i >= 0; i = folded.indexOf(t, i + t.length)) { ranges.push([i, i + t.length]); found = true; }
    const budget = typoBudget(t);
    if (found || exact || budget === 0) continue;
    const letters = (x: string) => [...x].sort().join("");
    for (const m of folded.matchAll(/[\p{L}\p{N}]+/gu)) {
      const w = m[0];
      // drei Buchstaben: nur vertauscht (wie die Suche), sonst träfe fast jedes kurze Wort
      const near = t.length === 3
        ? w.length === 3 && letters(w) === letters(t) && typoDistance(w, t, 1) <= 1
        : typoDistance(w, t, budget) <= budget || (w.length > t.length && typoDistance(w.slice(0, t.length), t, budget) <= budget);
      if (w.length >= 3 && near) ranges.push([m.index, m.index + w.length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

export const Highlight = memo(function Highlight({ text, query, exact }: { text: string; query: string; exact?: boolean }) {
  return highlightSlice(text, highlightRanges(text, query, exact), 0, text.length);
});

function highlightSlice(text: string, ranges: [number, number][], start: number, end: number) {
  const out: ReactNode[] = [];
  let at = start;
  for (const [from, to] of ranges) {
    const a = Math.max(start, from), z = Math.min(end, to);
    if (z <= a) continue;
    if (a > at) out.push(text.slice(at, a));
    out.push(<mark key={a}>{text.slice(a, z)}</mark>);
    at = z;
  }
  if (at < end) out.push(text.slice(at, end));
  return <>{out}</>;
}
