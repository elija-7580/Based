// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Customers“ (Elija 11.12.2026, Aufbau nach Vorbild Macro): Firmen, Personen und Pipelines. Die Daten sind
// gewöhnliche Datenbanken (worker/customers.ts); hier stehen die Listen mit Suche, Filter und Sortierung, je
// Pipeline das Board der Datenbank-Ansicht und „Sales“: Prognose je Pipeline, Deals, die einen Schritt brauchen, und
// Personen, bei denen es Zeit für einen Kontakt ist – alles gerechnet, nichts davon gespeichert.
import { EmptyDesk } from "../screens/Desk.js";
import { LibraryTabs } from "../components/LibraryTabs.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { guarded } from "../shell/ViewBoundary.js";
import { LoadFailure } from "../shell/useSnapshot.js";
import type { WorkspaceStore } from "@based/core";
import { BasedButton, BasedEmpty, BasedPicker, BasedSwitcher, BasedToolbar, BasedField, BasedToast } from "@based/ui/astryx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNow } from "../home/hooks.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import { slots } from "../slots.js";
import type { PageReplica, ShellState, StoreClient } from "../worker/client.js";
import { PagePickerDialog } from "../components/MoveDialog.js";
import { PeopleDatabaseDialog } from "./PeopleDatabaseDialog.js";
import { PhoneDirectoryDialog } from "./PhoneDirectoryDialog.js";
import { connectIntent } from "../connections/intent.js";
import type { BulkResult, CompanyItem, ContactSuggestion, CustomersQuery, DealItem, ImportResult, PersonItem, PipelineInfo, SalesOverview } from "../worker/customers.js";
import { companiesCSV, companiesFromCSV, contactsFromCSV, decodeText, peopleCSV } from "./csv.js";
import { COMPANIES_BLOCK_ID, COMPANIES_DB_ID, PEOPLE_BLOCK_ID, PEOPLE_DB_ID, personVCard } from "@based/brain/crm";
import { saveFile } from "./download.js";
import { contactsFromVCard } from "./vcard.js";
import { CONTACTED, DEFAULT_SORT, amount, countLabel, dueLabel, filterCompanies, filterPeople, fullDate, parseView, percent, relativeTime, sortCompanies, sortPeople, toggleSort, viewFor, type Contacted, type ListName, type Sort } from "./model.js";
import { MergeForm } from "./MergeForm.js";
import { RowCheck, SelectionBar, usePeopleSelection } from "./selection.js";
import { CustomersSidebar } from "./CustomersSidebar.js";
import { useListPreference } from "../shell/batchSelection.js";
import { useAreaSidebarShown } from "../shell/areaSidebar.js";
import { AddEntryDialog, NewCompanyDialog, NewContactDialog, NewPipelineDialog, RowLink, Tile, companyLabel, message, personLabel, useEncounters, useOverview } from "./parts.js";
import { useListKeys } from "../shell/areaKeys.js";
import { useScreenKeys } from "../shell/screenKeys.js";
import { idleFocus } from "../shell/idleFocus.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { AreaActions } from "../shell/AreaActions.js";
import "./customers.css";
import { runUndoable, runUndoableResult } from "../shell/pageUndo.js";
import { writeMailTo } from "./mailTo.js";
import { useCreateIntent } from "../shell/createIntent.js";

/** Reihenfolge wie in der Leiste; die Tasten 1–4 folgen ihr. */
const LISTS: readonly { id: ListName; label: string }[] = [{ id: "people", label: "People" }, { id: "companies", label: "Companies" }, { id: "sales", label: "Sales" }, { id: "pipelines", label: "Pipelines" }];
const VISIBILITY = [{ id: "visible", label: "Visible" }, { id: "archived", label: "Archived" }] as const;
/** So viele Zeilen stehen sofort da; „Show more“ holt die nächsten (1 000+ Firmen bleiben flüssig). */
const PAGE = 400;

// Die Reihenfolge bleibt beim Wechsel zwischen Companies und People und beim Zurückkommen stehen (pro Sitzung).
let keptSort: Sort = DEFAULT_SORT;

type Editing = { kind: "company" } | { kind: "contact" } | { kind: "pipeline" } | { kind: "entry"; pipeline: PipelineInfo } | { kind: "merge"; items: (CompanyItem | PersonItem)[] } | undefined;

function useReplica(client: StoreClient, pageID: string | undefined): { store?: WorkspaceStore; failed?: boolean } {
  const [state, setState] = useState<{ id?: string; store?: WorkspaceStore; failed?: boolean }>({});
  useEffect(() => {
    if (!pageID) return;
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(pageID).then((r) => {
      if (alive) { opened = r; setState({ id: pageID, store: r.store }); } else r.close();
    }, () => { if (alive) setState({ id: pageID, failed: true }); });
    return () => { alive = false; opened?.close(); };
  }, [client, pageID]);
  const store = state.id === pageID ? state.store : undefined;
  useSyncExternalStore(store ? (fn) => store.observe(() => fn()) : () => () => undefined, () => store?.revision ?? -1);
  return state.id === pageID ? state : {};
}

function PipelineBoard({ client, pipeline, onOpenPage }: { client: StoreClient; pipeline: PipelineInfo; onOpenPage: (id: string) => void }) {
  const { store, failed } = useReplica(client, pipeline.blockID);
  const View = slots.DatabaseView;
  if (failed) return <p className="t-desc">This pipeline can't be shown.</p>;
  if (!store || !View) return <p className="t-desc" aria-busy="true">Loading…</p>;
  return <View store={store} blockID={pipeline.blockID} databaseID={pipeline.id} readOnly={store.isReadOnly} onOpenPage={onOpenPage} />;
}

const dealNeeds = (d: DealItem, now: number): string =>
  d.attention === "overdue" && d.nextMs !== undefined ? dueLabel(d.nextMs, now).replace(/^due today$/, "Due today").replace(/^(\d+ days? overdue)$/, "$1") : d.attention === "close" ? "Close date passed" : "No next step";

/** „Sales“: Zahlen je Pipeline, dann was als Nächstes dran ist. */
function SalesView({ client, state, now, onNavigate, onNewPipeline, onCount, onNotice }: { client: StoreClient; state: ShellState; now: number; onNavigate: (r: Route) => void; onNewPipeline: () => void; onCount: (n: number | undefined) => void; onNotice: (text: string) => void }) {
  const [data, setData] = useState<SalesOverview>();
  const [failed, setFailed] = useState(false);
  const [suggested, setSuggested] = useState<ContactSuggestion[]>([]);
  const [tick, setTick] = useState(0);
  const revision = useObjectRevision(client);
  const seen = useEncounters();
  useEffect(() => {
    if (!state.ready) return;
    if (!seen.length) return setSuggested([]);
    let live = true;
    client.customers<ContactSuggestion[]>({ op: "suggest", seen }).then((list) => { if (live) setSuggested(list); }, () => undefined);
    return () => { live = false; };
  }, [client, state.ready, state.titles, revision, seen, tick]);
  const addSuggested = async (c: ContactSuggestion) => {
    try {
      await client.customers({ op: "createContact", email: c.email, name: c.name });
      setTick((n) => n + 1);
      onNotice(`${c.name} added to People`);
    } catch (e) { onNotice(message(e)); }
  };
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    setFailed(false);
    client.customers<SalesOverview>({ op: "sales" }).then((d) => { if (live) { setData(d); onCount(d.attentionTotal + d.reconnects.length); } }, () => { if (live) { setFailed(true); onCount(undefined); } });
    return () => { live = false; };
  }, [client, state.ready, state.titles, revision, onCount, tick]);
  useEffect(() => () => onCount(undefined), [onCount]);
  if (failed) return <LoadFailure label="sales activity" retry={() => setTick((n) => n + 1)} />;
  if (!data) return <p className="t-desc" aria-busy="true">Loading…</p>;
  if (!data.pipelines.length && !data.reconnects.length && !suggested.length) return (
    <div className="cust-empty" data-testid="customers-empty">
      <p className="t-desc">Nothing to follow up yet. Sales adds up your pipelines (open value and forecast by stage), lists deals whose next step is due, and people you want to stay in touch with.</p>
      <BasedButton label="New pipeline" onClick={onNewPipeline} />
    </div>
  );
  return (
    <>
      {data.pipelines.map((p) => (
        <section key={p.id} className="cust-section cust-list" aria-label={`Forecast: ${p.name}`} data-testid="sales-pipeline">
          <div className="cust-section-head">
            <h2 className="t-section">{p.name}</h2>
            <BasedButton label="Open board" variant="ghost" ariaLabel={`Open the ${p.name} board`} onClick={() => onNavigate({ name: "customers", view: "pipeline-" + p.id })} />
          </div>
          {p.open.count + p.won.count + p.lost.count === 0 ? null : <dl className="cust-totals">
            <div><dt className="t-meta">Open</dt><dd>{amount(p.open.amount)} · {countLabel(p.open.count, "deal", "deals")}</dd></div>
            <div><dt className="t-meta">Forecast</dt><dd data-testid="sales-forecast">{amount(p.open.weighted)}</dd></div>
            <div><dt className="t-meta">Won</dt><dd>{amount(p.won.amount)} · {countLabel(p.won.count, "deal", "deals")}</dd></div>
            <div><dt className="t-meta">Lost</dt><dd>{countLabel(p.lost.count, "deal", "deals")}</dd></div>
          </dl>}
          {p.open.count ? (
            <>
              <div className="cust-head" aria-hidden="true">
                <span className="t-meta cust-col-main">Stage</span><span className="t-meta cust-num">Deals</span><span className="t-meta cust-num">Value</span><span className="t-meta cust-num">Forecast</span>
              </div>
              <ul className="group">
                {p.stages.filter((s) => s.count > 0).map((s) => (
                  <li key={s.name}>
                    <span className="row cust-static">
                      <span className="grow cust-text"><strong>{s.name}</strong><span className="t-desc">{s.amount > 0 ? `${percent(s.weighted / s.amount)} likely` : "No value yet"}</span></span>
                      <span className="cust-num">{s.count}</span><span className="cust-num">{amount(s.amount)}</span><span className="cust-num">{amount(s.weighted)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="t-desc">{p.won.count + p.lost.count === 0 ? "Nothing in this pipeline yet." : "No open deals."} Forecast is each open deal's value times the likelihood of its stage.</p>}
        </section>
      ))}
      {data.attention.length ? (
        <section className="cust-section cust-list" aria-label="Next steps" data-testid="sales-attention">
          <h2 className="t-section">Next steps</h2>
          <ul className="group">
            {data.attention.map((d) => (
              <li key={d.rowID}>
                <RowLink to={{ name: "page", id: d.rowID }} onNavigate={onNavigate} label={`${d.title}: ${d.next ?? dealNeeds(d, now)}`}>
                  <span className="tile"><Icon name="board" /></span>
                  <span className="grow cust-text">
                    <strong>{d.title}</strong>
                    <span className="t-desc">{[d.next, d.pipelineName, d.stage, d.amount !== undefined ? amount(d.amount) : undefined].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="t-meta cust-col-time">{dealNeeds(d, now)}</span>
                </RowLink>
              </li>
            ))}
          </ul>
          {data.attentionTotal > data.attention.length ? <p className="t-desc">{data.attentionTotal - data.attention.length} more open deals have no next step. Open the pipeline to see them all.</p> : null}
        </section>
      ) : null}
      {suggested.length ? (
        <section className="cust-section cust-list" aria-label="From your calendar" data-testid="sales-suggested">
          <h2 className="t-section">From your calendar</h2>
          <ul className="group">
            {suggested.map((c) => (
              <li key={c.email} className="cust-pair">
                <span className="row cust-static">
                  <Tile name={c.name} fallback={c.email} />
                  <span className="grow cust-text">
                    <strong>{c.name}</strong>
                    <span className="t-desc">{[c.email, c.companyName, c.count > 1 ? `${c.title} and ${c.count - 1} more` : c.title].filter(Boolean).join(" · ")}</span>
                  </span>
                </span>
                <BasedButton label="Add" ariaLabel={`Add ${c.name} to People`} onClick={() => void addSuggested(c)} />
              </li>
            ))}
          </ul>
          <p className="t-desc">People in your upcoming events who aren't in Customers yet. Nothing is added until you choose Add.</p>
        </section>
      ) : null}
      {data.reconnects.length ? (
        <section className="cust-section cust-list" aria-label="Stay in touch" data-testid="sales-reconnects">
          <h2 className="t-section">Stay in touch</h2>
          <ul className="group">
            {data.reconnects.map((r) => (
              <li key={r.id}>
                <RowLink to={{ name: "customer", id: r.id }} onNavigate={onNavigate} label={r.name}>
                  <Tile name={r.name} />
                  <span className="grow cust-text">
                    <strong>{r.name}</strong>
                    <span className="t-desc">{[r.companyName, r.rhythm, r.lastMs !== undefined ? `last contacted ${relativeTime(r.lastMs, now).replace(/^Just now$/, "just now").replace(/^Yesterday$/, "yesterday")}` : "not contacted yet"].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="t-meta cust-col-time">{dueLabel(r.dueMs, now)}</span>
                </RowLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function SortHead({ label, column, sort, onSort }: { label: string; column: Sort["key"]; sort: Sort; onSort: (s: Sort) => void }) {
  const active = sort.key === column;
  const order = !active ? "" : column === "name" ? (sort.reversed ? ", Z to A" : ", A to Z") : sort.reversed ? ", oldest first" : ", newest first";
  return (
    <BasedButton label={label} variant="ghost" ariaLabel={`Sort by ${label.toLowerCase()}${order}`}
      {...(active ? { icon: <Icon name={sort.reversed ? "up" : "down"} size={16} /> } : {})} onClick={() => onSort(toggleSort(sort, column))} />
  );
}

export const CustomersScreen = guarded("CustomersScreen", CustomersScreenContent);
function CustomersScreenContent({ client, state, view, onNavigate, onOpenPage }: { client: StoreClient; state: ShellState; view: string | undefined; onNavigate: (r: Route) => void; onOpenPage: (id: string) => void }) {
  const { data, failed, reload } = useOverview(client, state);
  // Steht die Leiste des Bereichs (Companies, People, Follow-ups, Pipelines), fällt derselbe Umschalter im Kopf weg.
  const sideShown = useAreaSidebarShown();
  const isPhone = useIsPhone();
  // Etappe 4b: eigene Personen-Datenbank verknüpfen
  const [peopleDB, setPeopleDB] = useState(false);
  // Telefonregister fürs iPhone (CardDAV vom Server)
  const [phone, setPhone] = useState(false);
  const at = parseView(view);
  // Suche und Archiv bleiben stehen, wenn man eine Person öffnet und zurückkommt (dieser Tab, diese Sitzung).
  const [query, setQuery] = useListPreference("people.search");
  const [shelf, setShelf] = useListPreference("people.shelf");
  const archived = shelf === "archived";
  const setArchived = (on: boolean) => setShelf(on ? "archived" : "");
  const [contactedID, setContacted] = useListPreference("people.contacted", "any");
  const contacted: Contacted = CONTACTED.find((c) => c.id === contactedID)?.id ?? "any";
  // Ist beim Zurückkommen nichts mehr archiviert (die letzte Person gelöscht oder zurückgeholt), wieder alle zeigen.
  const opened = useRef(false);
  useEffect(() => {
    if (!data || opened.current) return;
    opened.current = true;
    if (archived && !(at.list === "companies" ? data.companies : data.people).some((r) => r.archived)) setArchived(false);
  }, [data]);
  const [sort, setSortState] = useState<Sort>(keptSort);
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<Editing>();
  // „Neu… → Person / Company“ aus der Hülle (shell/createIntent.ts)
  useCreateIntent("person", () => setEditing({ kind: "contact" }));
  useCreateIntent("company", () => setEditing({ kind: "company" }));
  const [notice, setNotice] = useState<string>();
  const [followUps, setFollowUps] = useState<number>();
  const now = useNow(60_000);
  const fileRef = useRef<HTMLInputElement>(null);
  const importing = useRef<"companies" | "contacts">("companies");
  const rootRef = useRef<HTMLDivElement>(null);
  // j/k und Pfeile wandern durch die Zeilen, Enter öffnet (shell/areaKeys.ts). Vorschläge aus dem Kalender sind
  // Zeilen mit ihrem Knopf „Add“; auf dem Board einer Pipeline führt j zur Karte, die Pfeile gehören dort dem Board.
  const board = at.list === "pipelines";
  useListKeys(rootRef, board ? ".dbui-card-open, .dbui-list-title, .dbui-cal-entry, .dbui-tl-bar" : "ul.group a.row, [data-testid=sales-suggested] li button", board);

  const setSort = (s: Sort) => { keptSort = s; setSortState(s); };
  const go = (list: ListName, pipelineID?: string) => onNavigate({ name: "customers", ...(viewFor(list, pipelineID) ? { view: viewFor(list, pipelineID)! } : {}) });
  useEffect(() => { setShown(PAGE); }, [at.list, query, archived, contacted, sort]);

  const companies = useMemo(() => (data ? sortCompanies(filterCompanies(data.companies, { query, archived, contacted, now }), sort) : []), [data, query, archived, contacted, now, sort]);
  const people = useMemo(() => (data ? sortPeople(filterPeople(data.people, { query, archived, contacted, now }), sort) : []), [data, query, archived, contacted, now, sort]);
  const pipelines = data?.pipelines ?? [];
  // Ein Link auf eine entfernte Pipeline öffnet keine andere: deren Karten und „New deal“ wären nicht gemeint (E8-016).
  const pipeline = at.pipelineID ? pipelines.find((p) => p.id === at.pipelineID) : pipelines[0];
  const made = useRef<string>(undefined);
  const pipelineGone = !!at.pipelineID && !pipeline && pipelines.length > 0;
  // Die Zahl gehört zu dem, was die Liste zeigt: im Archiv die archivierten.
  const total = !data ? "" : at.list === "companies" ? countLabel(data.companies.filter((c) => c.archived === archived).length, archived ? "archived company" : "company", archived ? "archived companies" : "companies")
    : at.list === "people" ? countLabel(data.people.filter((p) => p.archived === archived).length, archived ? "archived person" : "person", archived ? "archived people" : "people")
    : at.list === "sales" ? (followUps === undefined ? "" : followUps === 0 ? "Nothing to follow up" : `${followUps.toLocaleString("en-US")} to follow up`) : countLabel(pipelines.length, "pipeline", "pipelines");

  const pickFile = (kind: "companies" | "contacts") => {
    importing.current = kind;
    fileRef.current?.click();
  };
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const kind = importing.current; // gleich: während des Lesens kann schon der nächste Import gewählt sein (E8-006)
    try {
      const text = decodeText(new Uint8Array(await file.arrayBuffer()));
      // Adressbuch-Export (vCard) erkennt man am Inhalt, nicht an der Endung.
      const parsed = kind === "companies" ? companiesFromCSV(text) : /^\s*BEGIN:VCARD/i.test(text) ? contactsFromVCard(text) : contactsFromCSV(text);
      if ("error" in parsed) return setNotice(parsed.error);
      const said = (r: ImportResult) => {
        const skipped = r.skipped + parsed.skipped;
        return `${countLabel(r.added, kind === "companies" ? "company" : "contact", kind === "companies" ? "companies" : "contacts")} added${r.updated ? `, ${r.updated} got their LinkedIn profile` : ""}${skipped ? `, ${skipped} skipped` : ""}`;
      };
      // Mit Undo: die falsche Datei legt sonst Hunderte Personen an, die man einzeln löschen müsste.
      const done = await runUndoableResult<ImportResult>(client, { op: "crm", q: kind === "companies" ? { op: "importCompanies", rows: parsed.rows as never } : { op: "importContacts", rows: parsed.rows as never } }, said);
      if (!done.undoable) setNotice(said(done.value));
      reload();
      go(kind === "companies" ? "companies" : "people");
    } catch (e) {
      setNotice(message(e));
    }
  };

  const noun = at.list === "people" ? "people" : "companies";
  const readOnly = state.status.state === "readonly";
  // Tasten auf der gewählten Zeile: E legt ins Archiv (im Archiv: holt zurück), M schreibt eine Mail.
  const picked = () => {
    const id = document.activeElement?.closest<HTMLElement>("[data-record]")?.dataset.record;
    return id ? data?.people.find((p) => p.id === id) ?? data?.companies.find((c) => c.id === id) : undefined;
  };
  // Die Zeile, die nachrückt, bekommt den Fokus im selben Durchgang, in dem die alte verschwindet: die Auffangstelle
  // (shell/arrowNav.ts) kommt erst danach und fand sie in WebKit nicht immer.
  const leaving = useRef<{ id: string; to: string | undefined } | undefined>(undefined);
  useLayoutEffect(() => {
    const l = leaving.current;
    const find = (id: string) => rootRef.current?.querySelector<HTMLElement>(`a.row[data-record="${id}"]`);
    if (!l || find(l.id)) return;
    leaving.current = undefined;
    if (l.to && idleFocus(document.activeElement)) find(l.to)?.focus();
  });
  const listed = at.list === "people" || at.list === "companies";
  const order = useMemo(() => (at.list === "people" ? people : at.list === "companies" ? companies : []).slice(0, shown).map((r) => r.id), [at.list, people, companies, shown]);
  const selection = usePeopleSelection(order, rootRef, listed && !readOnly && !editing);
  useEffect(() => { selection.clear(); }, [at.list, archived]);
  const chosen = (): (CompanyItem | PersonItem)[] => { const pool = at.list === "people" ? people : companies; return selection.ids.flatMap((id) => pool.find((r) => r.id === id) ?? []); };
  const named = (n: number) => countLabel(n, at.list === "people" ? "person" : "company", noun);
  /** Zeilen der eigenen Personen-Datenbank kennen weder Archiv noch Pipelines noch Zusammenführen; sie bleiben, wie sie sind. */
  const ownRows = (items: readonly (CompanyItem | PersonItem)[]) => items.filter((r) => !("source" in r && r.source));
  const skippedText = (n: number) => (n ? `, ${n.toLocaleString("en-US")} skipped` : "");
  /** Eine Aktion auf alle Gewählten: ein Schritt für ⌘Z, ein Satz als Hinweis, danach ist nichts mehr gewählt. */
  const forAll = async (q: Extract<CustomersQuery, { op: "archiveMany" | "removeMany" | "addEntries" }>, said: (r: BulkResult) => string) => {
    try {
      const r = await runUndoableResult<BulkResult>(client, { op: "crm", q }, said);
      if (!r.undoable) setNotice(said(r.value));
      if (r.value.done) selection.clear();
      reload();
    } catch (e) { setNotice(message(e)); }
  };
  const archive = async () => {
    if (readOnly) return;
    if (selection.ids.length) {
      const own = ownRows(chosen()), left = selection.ids.length - own.length;
      if (!own.length) return setNotice("These people come from your own database. Change the rows there.");
      return forAll({ op: "archiveMany", ids: own.map((r) => r.id), archived: !archived }, (r) => `${named(r.done)} ${archived ? "restored" : "archived"}${skippedText(r.skipped + left)}`);
    }
    const item = picked();
    if (!item) return;
    const name = "domains" in item ? companyLabel(item) : personLabel(item);
    if (!("domains" in item) && item.source) return setNotice(`${name} comes from ${item.source}. Change the row there.`);
    const row = document.activeElement!.closest("li");
    const recordOf = (li: Element | null | undefined) => li?.querySelector<HTMLElement>("[data-record]")?.dataset.record;
    leaving.current = { id: item.id, to: recordOf(row?.nextElementSibling) ?? recordOf(row?.previousElementSibling) };
    try {
      await runUndoable(client, { op: "crm", q: { op: "update", id: item.id, patch: { archived: !item.archived } } }, item.archived ? `${name} restored` : `${name} archived`);
      reload();
    } catch (e) { leaving.current = undefined; setNotice(message(e)); }
  };
  const addressesOf = (r: CompanyItem | PersonItem) => ("domains" in r ? (data?.people ?? []).filter((p) => p.companyID === r.id && !p.archived && p.email).map((p) => p.email!) : r.email ? [r.email] : []);
  const mail = async () => {
    const one = picked();
    const items = selection.ids.length ? chosen() : one ? [one] : [];
    if (!items.length) return;
    const to = [...new Set(items.flatMap(addressesOf))];
    if (!to.length) return setNotice(items.length > 1 ? "None of them has an email address yet" : `${"domains" in items[0]! ? companyLabel(items[0]) : personLabel(items[0]!)} has no email address yet`);
    await writeMailTo(to, () => onNavigate({ name: "mail" }));
  };
  const addAll = (p: PipelineInfo) => {
    const own = ownRows(chosen()), left = selection.ids.length - own.length;
    if (!own.length) return setNotice("These people come from your own database. Add them to Customers first.");
    void forAll({ op: "addEntries", pipelineID: p.id, ids: own.map((r) => r.id) }, (r) => (r.done ? `${named(r.done)} added to ${p.name}${skippedText(r.skipped + left)}` : `Already in ${p.name}`));
  };
  const mergeAll = () => {
    const own = ownRows(chosen());
    if (own.length < 2) return setNotice("Choose at least two people from Customers to merge.");
    setEditing({ kind: "merge", items: own });
  };
  const removeAll = () => void forAll({ op: "removeMany", ids: selection.ids }, (r) => `${named(r.done)} moved to Trash${skippedText(r.skipped)}`);
  const fits = pipelines.filter((p) => p.tracks === (at.list === "people" ? "contact" : "company"));
  const togglePicked = (range: boolean) => { const id = picked()?.id; if (id && listed && !readOnly) selection.toggle(id, range); };
  useScreenKeys(rootRef, {
    ...Object.fromEntries(LISTS.map((l, i) => [String(i + 1), () => go(l.id)])),
    ...(listed && !editing ? { [ACTION_KEYS.done]: () => void archive(), M: () => void mail(), [ACTION_KEYS.select]: () => togglePicked(false), [ACTION_KEYS.selectRange]: () => togglePicked(true) } : {}),
    ...(selection.ids.length ? { Escape: selection.clear } : {}),
  });

  const clear = () => { setQuery(""); setArchived(false); setContacted("any"); };
  const filtered = query.trim() !== "" || contacted !== "any";

  const emptyList = (count: number) => {
    if (!data || count > 0) return null;
    if (filtered) return (
      <div className="cust-empty" data-testid="customers-empty">
        <p className="t-desc">No {archived ? "archived " : ""}{noun} {query.trim() ? <>match “{query.trim()}”{contacted !== "any" ? " and this filter" : ""}. Try a different name{at.list === "people" ? " or email address" : " or domain"}.</> : "match this filter."}</p>
        <BasedButton label={query.trim() ? "Clear search" : "Clear filter"} onClick={clear} />
      </div>
    );
    if (archived) return (
      <div className="cust-empty" data-testid="customers-empty">
        <p className="t-desc">No archived {noun}. Archive a {at.list === "people" ? "person" : "company"} from its page to keep it out of the list without deleting it.</p>
        <BasedButton label={`Show visible ${noun}`} onClick={() => setArchived(false)} />
      </div>
    );
    // Leerer Bereich: derselbe Baustein wie in Calendar, Drive, Mail (Polish 12.12.).
    return at.list === "people" ? (
      <BasedEmpty testID="customers-empty" figure={<EmptyDesk area="people" />} title="No people yet" description="Add a person, or connect the contacts of your Google, iCloud or Infomaniak account."
        action={{ label: "New person", onClick: () => setEditing({ kind: "contact" }) }}
        // Abnahme K2 (22.12.2026): der leere Bereich führt mit einem Klick zu dem, was Kontakte verbindet.
        secondary={{ label: "Connect contacts…", onClick: () => { connectIntent.set("part:contacts"); onNavigate({ name: "connections" }); } }} />
    ) : (
      <BasedEmpty testID="customers-empty" figure={<EmptyDesk area="people" />} title="No companies yet" description="Add a company, or import a list of companies from a CSV file."
        action={{ label: "New company", onClick: () => setEditing({ kind: "company" }) }} secondary={{ label: "Import companies…", onClick: () => pickFile("companies") }} />
    );
  };

  // Ohne Zeit bleibt die Spalte leer stehen, sonst rückt „Company“ unter die falsche Überschrift.
  const time = (ms: number | undefined) => (ms === undefined ? <span className="cust-col-time" /> : <time className="t-meta cust-col-time" dateTime={new Date(ms).toISOString()} title={fullDate(ms)}>{relativeTime(ms, now)}</time>);

  const companyRow = (c: CompanyItem) => (
    <li key={c.id} className="cust-row" data-picked={selection.has(c.id) ? "" : undefined}>
      <RowLink to={{ name: "customer", id: c.id, kind: "company" }} onNavigate={onNavigate} label={companyLabel(c)} id={c.id} onRange={readOnly ? undefined : () => selection.toggle(c.id, true)}>
        <Tile name={c.name} fallback={c.domains[0] ?? ""} />
        <span className="grow cust-text">
          <span className="cust-name"><strong>{companyLabel(c)}</strong>{c.archived ? <span className="t-meta cust-flag">Archived</span> : null}</span>
          {c.domains[0] && c.name ? <span className="t-desc">{c.domains[0]}{c.domains.length > 1 ? ` +${c.domains.length - 1}` : ""}</span> : null}
        </span>
        {time(c.lastMs)}
      </RowLink>
      {readOnly ? null : <RowCheck selection={selection} id={c.id} label={companyLabel(c)} />}
    </li>
  );
  // Die Spalte steht nur da, wenn jemand in der Liste eine Rolle hat.
  const roles = people.some((p) => p.title);
  const personRow = (p: PersonItem) => (
    <li key={p.id} className="cust-row" data-picked={selection.has(p.id) ? "" : undefined}>
      <RowLink to={{ name: "customer", id: p.id }} onNavigate={onNavigate} label={personLabel(p)} id={p.id} onRange={readOnly ? undefined : () => selection.toggle(p.id, true)}>
        <Tile name={p.name} fallback={p.email ?? ""} />
        <span className="grow cust-text">
          <span className="cust-name"><strong title={personLabel(p)}>{personLabel(p)}</strong>{p.archived ? <span className="t-meta cust-flag">Archived</span> : null}</span>
          {p.email && p.name ? <span className="t-desc" title={p.email}>{p.email}</span> : null}
        </span>
        {roles ? <span className="t-desc cust-col-side cust-col-role" title={p.title}>{p.title ?? ""}</span> : null}
        <span className="t-desc cust-col-side" title={p.companyName}>{p.companyName ?? ""}</span>
        {time(p.lastMs)}
      </RowLink>
      {readOnly ? null : <RowCheck selection={selection} id={p.id} label={personLabel(p)} />}
    </li>
  );

  const rows = at.list === "people" ? people : companies;
  const source = at.list === "people" ? { id: PEOPLE_DB_ID, blockID: PEOPLE_BLOCK_ID }
    : at.list === "companies" ? { id: COMPANIES_DB_ID, blockID: COMPANIES_BLOCK_ID }
    : at.list === "pipelines" ? pipeline : undefined;
  const listName = LISTS.find(item => item.id === at.list)?.label ?? "People";
  const title = (source && state.titles.get(source.blockID)) || listName;
  const favorite = source && state.outline?.favorites.includes(source.blockID);
  const [embedding, setEmbedding] = useState<string>();
  // Nur eine bewusste Aktion richtet in einem leeren Workspace die beiden Tabellen ein.
  const openSource = async (databaseID: string, star?: boolean) => {
    try {
      const id = await client.customers<string>({ op: "openDatabase", databaseID });
      if (star === undefined) onOpenPage(id);
      else await client.command({ op: "favorite", ids: [id], on: star });
    } catch (error) { setNotice(message(error)); }
  };
  const embed = async (databaseID: string, pageID: string) => {
    setEmbedding(undefined);
    try {
      const block = await client.customers<string>({ op: "embedDatabase", databaseID, pageID });
      onNavigate({ name: "page", id: pageID, block });
    } catch (error) { setNotice(message(error)); }
  };

  return (
    <div className="content" data-testid="customers-screen" data-loaded={data ? "" : undefined} ref={rootRef} data-arrow-nav="off">
      <AreaKeys testID="people-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" },
        ...(listed ? [{ keys: ACTION_KEYS.select, label: "select" }, { keys: ACTION_KEYS.done, label: archived ? "restore" : "archive" }, { keys: "M", label: "email" }, { keys: ACTION_KEYS.search, label: "search" }] : []),
        { keys: "1–4", label: "people, companies, follow-ups, pipelines" }]} />
      <CustomersSidebar data={data} titles={state.titles} list={at.list} pipelineID={pipeline?.id ?? (pipelineGone ? at.pipelineID : undefined)} followUps={followUps} onNavigate={(to) => { setEditing(undefined); onNavigate(to); }} onNewPipeline={() => setEditing({ kind: "pipeline" })} />
      <div className={at.list === "pipelines" && pipeline ? "column cust-wide" : "column"}>
        <AreaActions count={<>
            {/* Eigener Name der Datenbank oder Pipeline; der Pfad links nennt nur die Liste. */}
            {title !== listName ? <span className="t-meta area-count">{title}</span> : null}
            <p className="t-meta area-count" data-head-count="" data-testid="customers-count">{total}</p>
          </>}
          // Angelegt wird, was die Liste zeigt; alles andere steht unter „Create“ in der Leiste (C).
          main={editing ? undefined : at.list === "people" ? { label: "New person", onClick: () => setEditing({ kind: "contact" }) }
            : at.list === "companies" ? { label: "New company", onClick: () => setEditing({ kind: "company" }) }
            : at.list === "pipelines" && pipeline ? { label: pipeline.tracks === "company" ? "New deal" : "New person", onClick: () => setEditing({ kind: "entry", pipeline }) }
            : { label: "New pipeline", onClick: () => setEditing({ kind: "pipeline" }) }}
          more={[
            ...(at.list === "pipelines" && pipeline ? [{ label: "New pipeline…", description: "Stages for deals or another repeatable process", onSelect: () => setEditing({ kind: "pipeline" }) }, {}] : []),
            ...(source ? [
              { label: "Open as database", description: "Edit properties, rows and views", onSelect: () => void openSource(source.id) },
              { label: "Embed in page…", description: "Same rows, independent filters and layout", disabled: readOnly, onSelect: () => setEmbedding(source.id) },
              ...(readOnly ? [] : [{ label: favorite ? "Remove from Favorites" : "Add to Favorites", onSelect: () => void openSource(source.id, !favorite) }]),
              {},
            ] : []),
            { label: "Sync contacts…", description: "iCloud, Google, Outlook and other address books", onSelect: () => setPhone(true) },
            { label: "Import companies…", description: "CSV with a Domain column", onSelect: () => pickFile("companies") },
            { label: "Import people…", description: "vCard from iCloud or Google, a LinkedIn export, or CSV", onSelect: () => pickFile("contacts") },
            { label: "Your people database…", description: "Use a database of your own for people", onSelect: () => setPeopleDB(true) },
            {},
            { label: "Export companies", description: "All companies as CSV", onSelect: () => saveFile("companies.csv", companiesCSV(data?.companies ?? [])), disabled: !data?.companies.length },
            { label: "Export people", description: "All people as CSV", onSelect: () => saveFile("people.csv", peopleCSV(data?.people ?? [])), disabled: !data?.people.length },
            { label: "Export vCards", description: "Active people in one .vcf file", onSelect: () => saveFile("contacts.vcf", (data?.people ?? []).filter((p) => !p.archived).map(personVCard).join("")), disabled: !data?.people.some((p) => !p.archived) },
          ]} />
        {/* Anlegen steht anstelle der Liste (elements.md, „Fenster nur im Notfall“); sie bleibt dahinter, wie sie war. */}
        {editing?.kind === "company" ? <NewCompanyDialog data={data} client={client} onClose={() => setEditing(undefined)} onDone={(r) => { setEditing(undefined); reload(); onNavigate({ name: "customer", id: r.id, kind: "company" }); }} /> : null}
        {editing?.kind === "contact" ? <NewContactDialog data={data} client={client} onClose={() => setEditing(undefined)} onDone={(r) => { setEditing(undefined); reload(); onNavigate({ name: "customer", id: r.id }); }} /> : null}
        {editing?.kind === "pipeline" ? <NewPipelineDialog client={client} onClose={() => setEditing(undefined)} onDone={(p) => { made.current = p.id; setEditing(undefined); reload(); go("pipelines", p.id); }} /> : null}
        {editing?.kind === "entry" && data ? <AddEntryDialog client={client} pipeline={editing.pipeline} data={data} onClose={() => setEditing(undefined)} onDone={(text) => { setEditing(undefined); setNotice(text); reload(); }} /> : null}
        {editing?.kind === "merge" ? <MergeForm client={client} items={editing.items} onClose={() => setEditing(undefined)} onDone={() => { setEditing(undefined); selection.clear(); reload(); }} /> : null}
        <div className="form-behind" hidden={!!editing}>
        {selection.ids.length ? (
          <SelectionBar count={selection.ids.length} archived={archived} onMail={() => void mail()} onArchive={() => void archive()} onMerge={mergeAll} onDelete={removeAll} onClear={selection.clear}
            pipelines={[...fits.map((p) => ({ label: p.name, onSelect: () => addAll(p) })), ...(fits.length ? [{}] : []), { label: "New pipeline…", onSelect: () => setEditing({ kind: "pipeline" }) }]} />
        ) : <BasedToolbar label="Contacts tools" className="based-tools based-tools-filters cust-bar">
          {/* Am Rechner führt der Pfad im Kopf zur Library. Am Telefon fehlt er neben „Back“, dort bleibt der Weg nach oben hier. */}
          {isPhone && !sideShown ? <LibraryTabs value="customers" onNavigate={to => { if (to !== "customers") onNavigate({ name: to }); }} /> : null}
          {sideShown ? null : <BasedSwitcher label="List" value={at.list} onChange={(v) => go(LISTS.find((l) => l.id === v)?.id ?? "companies")} items={[...LISTS]} testID="customers-lists" />}
          {at.list === "pipelines" ? (
            pipeline ? (
              <>
                {pipelines.length > 1 && !sideShown ? <BasedPicker label="Pipeline" options={pipelines.map((p) => ({ id: p.id, label: p.name }))} value={pipeline.id} onChange={(id) => go("pipelines", id)} testID="customers-pipeline-picker" /> : null}
              </>
            ) : null
          ) : at.list === "sales" ? null : (
            <>
              <BasedPicker label="Show" options={[...VISIBILITY]} value={archived ? "archived" : "visible"} defaultValue="visible" brief onChange={(v) => setArchived(v === "archived")} testID="customers-visibility" />
              <BasedPicker label={at.list === "people" ? "Contacted" : "Last interaction"} options={CONTACTED} value={contacted} defaultValue="any" emptyLabel={at.list === "people" ? "Contacted" : "Last interaction"} onChange={setContacted} testID="customers-contacted" />
              <span className="based-tools-search cust-search">
                <BasedField label={at.list === "people" ? "Search people" : "Search companies"} labelHidden type="search" value={query} onChange={setQuery}
                  placeholder={at.list === "people" ? "Search people" : "Search companies"} />
              </span>
            </>
          )}
        </BasedToolbar>}

        {failed && <LoadFailure label="Customers" retry={reload} />}
        {!data && failed ? null : !data ? <p className="t-desc" aria-busy="true">Loading…</p> : at.list === "pipelines" ? (
          pipeline ? (
            <section className="cust-pipeline" aria-label={pipeline.name} data-testid="customers-pipeline">
              <PipelineBoard key={pipeline.id} client={client} pipeline={pipeline} onOpenPage={onOpenPage} />
            </section>
          ) : pipelineGone && at.pipelineID === made.current ? <p className="t-desc" aria-busy="true">Loading…</p> : pipelineGone ? (
            <div className="cust-empty" data-testid="customers-pipeline-gone">
              <p className="t-desc">This pipeline isn't here anymore. It may have been deleted; look in Trash to restore it.</p>
              <BasedPicker label="Pipeline" emptyLabel="Choose another pipeline" defaultValue="" options={pipelines.map((p) => ({ id: p.id, label: p.name }))} value="" onChange={(id) => go("pipelines", id)} />
            </div>
          ) : (
            <div className="cust-empty" data-testid="customers-empty">
              <p className="t-desc">No pipelines yet. A pipeline is a board that moves companies or contacts through stages, from a first conversation to a customer.</p>
              <BasedButton label="New pipeline" onClick={() => setEditing({ kind: "pipeline" })} />
            </div>
          )
        ) : at.list === "sales" ? (
          <SalesView client={client} state={state} now={now} onNavigate={onNavigate} onNewPipeline={() => setEditing({ kind: "pipeline" })} onCount={setFollowUps} onNotice={setNotice} />
        ) : rows.length === 0 ? emptyList(rows.length) : (
          <section className="cust-list" aria-label={at.list === "people" ? "People" : "Companies"}>
            <div className="cust-head">
              <span className="cust-col-main"><SortHead label={at.list === "people" ? "Person" : "Company"} column="name" sort={sort} onSort={setSort} /></span>
              {at.list === "people" && roles ? <span className="t-meta cust-col-side cust-col-role">Role</span> : null}
              {at.list === "people" ? <span className="t-meta cust-col-side">Company</span> : null}
              <span className="cust-col-time"><SortHead label={at.list === "people" ? "Last contacted" : "Last interaction"} column="last" sort={sort} onSort={setSort} /></span>
            </div>
            <ul className="group lines" data-picking={selection.ids.length ? "" : undefined} data-testid={at.list === "people" ? "customers-people" : "customers-companies"}>
              {at.list === "people" ? people.slice(0, shown).map(personRow) : companies.slice(0, shown).map(companyRow)}
            </ul>
            {rows.length > shown ? (
              <div className="cust-more">
                <BasedButton label={`Show ${Math.min(PAGE, rows.length - shown).toLocaleString("en-US")} more`} variant="ghost" onClick={() => setShown((n) => n + PAGE)} />
              </div>
            ) : null}
          </section>
        )}
        </div>
      </div>

      <input ref={fileRef} type="file" accept=".csv,.vcf,text/csv,text/vcard,text/plain" hidden aria-hidden="true" tabIndex={-1} data-testid="customers-file"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onFile(f); }} />

      {embedding ? <PagePickerDialog state={state} pagesOnly title="Embed in page" onClose={() => setEmbedding(undefined)} onPick={page => void embed(embedding, page.id)} /> : null}
      {phone ? <PhoneDirectoryDialog onClose={() => setPhone(false)} onConnections={() => { setPhone(false); onNavigate({ name: "connections" }); }} /> : null}
      {peopleDB ? <PeopleDatabaseDialog client={client} onClose={() => setPeopleDB(false)} onDone={() => { setPeopleDB(false); reload(); }} /> : null}
      <BasedToast open={notice !== undefined} onClose={() => setNotice(undefined)} testID="customers-notice">{notice}</BasedToast>
    </div>
  );
}
