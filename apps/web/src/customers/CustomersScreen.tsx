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
import { BasedButton, BasedInlineForm, BasedEmpty, BasedPicker, BasedSwitcher, BasedToolbar, BasedField, BasedToast } from "@based/ui/astryx";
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
import type { BulkResult, CompanyItem, ReviewAction, TransferDeal, ContactSuggestion, CustomersOverview, Encounter, CustomersQuery, DealFilter, DealItem, ImportResult, PersonItem, PipelineInfo, SalesOverview } from "../worker/customers.js";
import { toCSV, dealHeaders, dealsFromCSV, dealsCSV, contactConflicts, salesCSV, companiesCSV, companiesFromCSV, contactsFromCSV, decodeText, mappedCSV, parseCSV, peopleCSV } from "./csv.js";
import { COMPANIES_BLOCK_ID, COMPANIES_DB_ID, PEOPLE_BLOCK_ID, PEOPLE_DB_ID, personVCard } from "@based/brain/crm";
import { saveFile } from "./download.js";
import { contactsFromVCard } from "./vcard.js";
import { CONTACTED, DEFAULT_SORT, amount, countLabel, dueLabel, filterCompanies, filterPeople, fullDate, parseView, percent, relativeTime, sortCompanies, sortPeople, toggleSort, viewFor, type Contacted, type ListName, type Sort } from "./model.js";
import { LinkedTask } from "../components/LinkedTask.js";
import { workspaceKey } from "../shell/localWorkspace.js";
import { SalesViews } from "./SalesViews.js";
import { MailSuggestions } from "./MailSuggestions.js";
import { companyGroups } from "./companyGroups.js";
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
const VISIBILITY = [{ id: "visible", label: "Active" }, { id: "archived", label: "Archived" }] as const;
/** So viele Zeilen stehen sofort da; „Show more“ holt die nächsten (1 000+ Firmen bleiben flüssig). */
const PAGE = 400;
/** So viele Zeilen nimmt ein Import (customers/csv.ts). */
const IMPORT_LIMIT = 10_000;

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

function DealProject({ client, deal, onNavigate }: { client: StoreClient; deal: DealItem; onNavigate: (r: Route) => void }) {
  const [name, setName] = useState(deal.title);
  const [kickoff, setKickoff] = useState("");
  const [day, setDay] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    if (busy || !name.trim() || (kickoff && !day)) return;
    setBusy(true);
    try {
      const id = await client.customers<string>({ op: "handoffDeal", rowID: deal.rowID, name, ...(kickoff ? { kickoffDay: day } : {}) });
      onNavigate({ name: "project", id });
    } catch (e) { setError(message(e)); setBusy(false); }
  };
  if (!open) return <BasedButton label="Start project" variant="ghost" ariaLabel={`Start project for ${deal.title}`} onClick={() => setOpen(true)} />;
  return <BasedInlineForm title="Start project"
    busy={busy} onClose={() => setOpen(false)} onSubmit={() => void create()} actions={<>
      <BasedButton label="Cancel" disabled={busy} onClick={() => setOpen(false)} />
      <BasedButton label="Create or open project" variant="primary" busy={busy} disabled={!name.trim() || (!!kickoff && !day)} onClick={() => void create()} />
    </>}>
    <BasedField label="Project name" value={name} onChange={setName} autoFocus />
    <BasedPicker label="Project template" value={kickoff} options={[{ id: "", label: "Blank" }, { id: "kickoff", label: "Client kickoff" }]} onChange={setKickoff} />
    {kickoff ? <>
      <BasedField label="Follow-up date (YYYY-MM-DD)" value={day} onChange={setDay} />
      <p className="t-desc">Adds one follow-up for you in Tasks. No message is sent.</p>
    </> : null}
    {error ? <p className="t-desc" role="alert">{error}</p> : null}
  </BasedInlineForm>;
}

const dealCount = (p: SalesOverview["pipelines"][number]) => p.open.count + p.won.count + p.lost.count;

/** „Sales“: Zahlen je Pipeline, dann was als Nächstes dran ist. */
function SalesView({ client, state, now, onNavigate, onNewPipeline, onCount, overview }: { overview: CustomersOverview; client: StoreClient; state: ShellState; now: number; onNavigate: (r: Route) => void; onNewPipeline: () => void; onCount: (n: number | undefined) => void }) {
  const [report, setReport] = useState<{ scope: string; data: SalesOverview }>();
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<{ seen: Encounter[]; callID: string; list: ContactSuggestion[]; actions: ReviewAction[] }>();
  const [suggestionError, setSuggestionError] = useState(false);
  const [tick, setTick] = useState(0);
  const revision = useObjectRevision(client);
  const calendar = useEncounters();
  const [mail, setMail] = useState<Encounter[]>([]);
  const [review, setReview] = useState<string>();
  const [filter, setFilter] = useState<DealFilter>();
  const [team, setTeam] = useListPreference(workspaceKey("sales.team"));
  const [owner, setOwner] = useListPreference(workspaceKey("sales.owner"));
  const [period, setPeriod] = useListPreference(workspaceKey("sales.close"));
  const month = new Date(now);
  const fromMs = new Date(month.getFullYear(), month.getMonth(), 1).getTime();
  const untilMs = new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime();
  const scope = JSON.stringify([team, owner, period, period ? fromMs : 0]);
  const data = report?.scope === scope ? report.data : undefined;
  const [task, setTask] = useState<string>();
  const [callID, setCallID] = useState("");
  const [calls, setCalls] = useState<{ id: string; title: string; atMs: number }[]>();
  const seen = useMemo(() => [...calendar, ...mail], [calendar, mail]);
  const reviewResult = result?.seen === seen && result.callID === callID ? result : undefined;
  const suggested = reviewResult?.list ?? [];
  const readOnly = state.status.state === "readonly";
  useEffect(() => {
    if (!state.ready) return;
    setSuggestionError(false);
    if (readOnly || (!seen.length && !callID)) return;
    let live = true;
    client.customers<{ list: ContactSuggestion[]; actions: ReviewAction[] }>({ op: "reviewSuggestions", seen, ...(callID ? { callID } : {}) }).then((response) => { if (live) setResult({ seen, callID, ...response }); }, () => { if (live) { setResult(undefined); setSuggestionError(true); } });
    return () => { live = false; };
  }, [client, state.ready, state.titles, revision, seen, tick, callID, readOnly]);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    setFailed(false);
    client.customers<SalesOverview>({ op: "sales", scope: { team, owner, ...(period === "month" ? { fromMs, untilMs } : {}) }, ...(filter ? { filter } : {}) }).then((d) => { if (live) { setReport({ scope, data: d }); onCount(d.attentionTotal + d.reconnects.length); } }, () => { if (live) { setFailed(true); onCount(undefined); } });
    return () => { live = false; };
  }, [client, state.ready, state.titles, revision, onCount, tick, filter, now, owner, team, period, fromMs, untilMs, scope]);
  useEffect(() => () => onCount(undefined), [onCount]);
  if (failed) return <LoadFailure label="sales activity" retry={() => setTick((n) => n + 1)} />;
  if (!data) return <p className="t-desc" aria-busy="true">Loading…</p>;
  const detail = data.detail;
  const scoped = !!(team || owner || period);
  const selected = suggested.find(c => c.email === review);
  return (
    <>
      {!data.pipelines.length && !data.reconnects.length && !suggested.length && !reviewResult?.actions?.length ? (
        <BasedEmpty testID="customers-empty" icon={<Icon name="flag" size={20} />} title="Nothing to follow up yet" description="Due steps and forecasts come from your pipelines."
          action={{ label: "New pipeline", onClick: onNewPipeline }} />
      ) : null}
      {scoped || data.pipelines.some((p) => dealCount(p)) ? <SalesViews current={{ team, owner, period }} apply={view => {
        setFilter(undefined);
        setTeam(view.team);
        setOwner(view.owner);
        setPeriod(view.period);
      }}>
        {data.teams?.length || team ? <BasedPicker label="Team" value={team} defaultValue="" emptyLabel="Team" options={[{ id: "", label: "All teams" }, ...(data.teams ?? []).map(id => ({ id, label: id }))]} onChange={setTeam} /> : null}
        {data.owners?.length || owner ? <BasedPicker label="Owner" value={owner} defaultValue="" emptyLabel="Owner" options={[{ id: "", label: "All owners" }, ...(data.owners ?? []).map(id => ({ id, label: id }))]} onChange={setOwner} /> : null}
        <BasedPicker label="Close date" value={period} defaultValue="" emptyLabel="Close date" options={[{ id: "", label: "All dates" }, { id: "month", label: "This month" }]} onChange={setPeriod} />
        <BasedButton label="Export totals" variant="ghost" onClick={() => saveFile("sales.csv", salesCSV(data.pipelines))} />
      </SalesViews> : null}
      {data.pipelines.map((p) => (
        <section key={JSON.stringify([p.id, p.currency])} className="cust-section cust-list" aria-label={`Forecast: ${p.name}`} data-testid="sales-pipeline">
          <div className="cust-section-head">
            <h2 className="t-section">{p.name}</h2>
            <BasedButton label="Open board" variant="ghost" ariaLabel={`Open the ${p.name} board`} onClick={() => onNavigate({ name: "customers", view: "pipeline-" + p.id })} />
          </div>
          {/* Nur, was es gibt: keine Null und kein Strich. */}
          {dealCount(p) ? <dl className="cust-totals">
            {p.open.count ? <>
              <div><dt className="t-meta">Open</dt><dd>{p.open.amount ? `${amount(p.open.amount)} · ` : ""}{countLabel(p.open.count, "deal", "deals")}</dd></div>
              {p.open.amount ? <div title="Each open deal's value times the likelihood of its stage"><dt className="t-meta">Forecast</dt><dd data-testid="sales-forecast">{amount(p.open.weighted)}</dd></div> : null}
            </> : null}
            {p.won.count ? <div><dt className="t-meta">Won</dt><dd>{p.won.amount ? `${amount(p.won.amount)} · ` : ""}{countLabel(p.won.count, "deal", "deals")}</dd></div> : null}
            {p.won.count + p.lost.count ? <div title="Of closed deals"><dt className="t-meta">Win rate</dt><dd>{percent(p.won.count / (p.won.count + p.lost.count))}</dd></div> : null}
            {p.overdue ? <div><dt className="t-meta">Overdue steps</dt><dd>{p.overdue}</dd></div> : null}
            {p.lost.count ? <div><dt className="t-meta">Lost</dt><dd>{countLabel(p.lost.count, "deal", "deals")}</dd></div> : null}
          </dl> : null}
          {dealCount(p) ? <BasedPicker label="Source deals" testID="sales-sources"
            value={filter?.pipelineID === p.id && filter.currency === p.currency ? filter.state : ""} defaultValue="" emptyLabel="View deals"
            options={[{ id: "", label: "Hide deals" }, { id: "open", label: "Open" }, { id: "overdue", label: "Overdue" }, { id: "won", label: "Won" }, { id: "lost", label: "Lost" }]}
            onChange={value => setFilter(value === "open" || value === "overdue" || value === "won" || value === "lost" ? { pipelineID: p.id, currency: p.currency, state: value, limit: 50 } : undefined)} /> : null}
          {filter?.pipelineID === p.id && filter.currency === p.currency ? detail?.pipelineID === p.id && detail.currency === p.currency && detail.state === filter.state ? (
            <div data-testid="sales-source-deals">
              {detail.total ? <ul className="group">{detail.rows.map(d => (
                <li key={d.rowID}>
                  <RowLink to={{ name: "page", id: d.rowID }} onNavigate={onNavigate} label={d.title}>
                    <span className="grow cust-text"><strong>{d.title}</strong><span className="t-desc">{[d.stage, d.owner, d.team, d.next, d.nextMs !== undefined ? fullDate(d.nextMs) : undefined].filter(Boolean).join(" · ")}</span></span>
                    {d.amount !== undefined ? <span className="cust-num">{amount(d.amount)}</span> : null}
                  </RowLink>
                  {!readOnly && d.state === "won" ? <DealProject client={client} deal={d} onNavigate={onNavigate} /> : null}
                </li>
              ))}</ul> : <p className="t-desc">No matching deals.</p>}
              {detail.total > detail.rows.length ? <BasedButton label="Show more deals" onClick={() => setFilter({ ...filter, limit: filter.limit + 50 })} /> : null}
            </div>
          ) : <p className="t-desc" aria-busy="true">Loading…</p> : null}
          {p.open.count ? (
            <>
              <div className="cust-head" aria-hidden="true">
                <span className="t-meta cust-col-main">Stage</span><span className="t-meta cust-num">Deals</span><span className="t-meta cust-num">Value</span><span className="t-meta cust-num">Forecast</span>
              </div>
              <ul className="group">
                {p.stages.filter((s) => s.count > 0).map((s) => (
                  <li key={s.name}>
                    <span className="row cust-static">
                      <span className="grow cust-text"><strong>{s.name}</strong>{s.amount > 0 ? <span className="t-desc">{percent(s.weighted / s.amount)} likely</span> : null}</span>
                      <span className="cust-num">{s.count}</span><span className="cust-num">{s.amount ? amount(s.amount) : ""}</span><span className="cust-num">{s.amount ? amount(s.weighted) : ""}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : scoped && !dealCount(p) ? <p className="t-desc">No matching deals.</p> : null}
        </section>
      ))}
      {data.attention.length ? (
        <section className="cust-section cust-list" aria-label="Next steps" data-testid="sales-attention">
          <h2 className="t-section">Next steps</h2>
          <ul className="group">
            {data.attention.map((d) => (
              <li key={d.rowID} className="cust-pair">
                <RowLink to={{ name: "page", id: d.rowID }} onNavigate={onNavigate} label={`${d.title}: ${d.next ?? dealNeeds(d, now)}`}>
                  <span className="tile"><Icon name="board" /></span>
                  <span className="grow cust-text">
                    <strong>{d.title}</strong>
                    <span className="t-desc">{[d.next, d.pipelineName, d.stage, d.amount !== undefined ? amount(d.amount) : undefined].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="t-meta cust-col-time">{dealNeeds(d, now)}</span>
                </RowLink>
                {readOnly ? null : <span className="cust-quiet"><BasedButton label="New task" variant="ghost" ariaLabel={`New task for ${d.title}`} onClick={() => setTask(d.rowID)} /></span>}
              </li>
            ))}
          </ul>
          {!readOnly && task && data.attention.some(d => d.rowID === task) ? <LinkedTask inline key={task} client={client} id={task} close={() => setTask(undefined)} /> : null}
          {data.attentionTotal > data.attention.length ? <p className="t-desc">{countLabel(data.attentionTotal - data.attention.length, "more deal needs", "more deals need")} a step. See the board.</p> : null}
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
      {suggestionError ? <LoadFailure label="suggested people" retry={() => setTick(n => n + 1)} /> : null}
      {!readOnly && reviewResult?.actions?.length ? <section className="cust-section cust-list" aria-label="Suggested updates">
        <h2 className="t-section">Suggested updates</h2>
        <ul className="group">{reviewResult.actions.map(({ event, person, colleague, deal }) => (
          <li key={deal ? JSON.stringify([deal.rowID, deal.field]) : JSON.stringify([person.id, colleague?.id])}>
            <RowLink to={event.source!.kind === "mail" ? { name: "mail", thread: event.source!.id } : event.source!.kind === "call" ? { name: "call", id: event.source!.id } : { name: "calendar", event: event.source!.id }} onNavigate={onNavigate} label={event.title}>
              <span className="grow cust-text"><strong>{event.title}</strong><span className="t-desc">{fullDate(event.atMs)} · {person.name}</span></span>
            </RowLink>
            {colleague ? <BasedButton label={`Link ${person.name} and ${colleague.name} as colleagues`} onClick={() => {
              void client.customers<{ error?: string }>({ op: "link", fromID: person.id, toID: colleague.id, type: "crmRelColleague" })
                .then(r => r.error ? setSuggestionError(true) : setTick(n => n + 1), () => setSuggestionError(true));
            }} /> : null}
            {deal ? <BasedButton label={`Review ${deal.title} in ${deal.pipeline} · ${deal.current} → ${deal.candidate}`} onClick={() => onNavigate({ name: "page", id: deal.rowID })} /> : null}
          </li>
        ))}</ul>
      </section> : null}
{readOnly ? null : (
        <section className="cust-section" aria-label="Suggested people">
          <h2 className="t-section">Suggested people</h2>
          <div className="cust-actions cust-suggest">
            <MailSuggestions onChange={setMail} />
            {calls?.length ? <BasedPicker label="Include attendees and transcript" value={callID} onChange={setCallID}
              options={[{ id: "", label: "None" }, ...calls.map(c => ({ id: c.id, label: c.title + " · " + fullDate(c.atMs) }))]} />
              : calls ? <p className="t-desc">No calls available.</p>
              : <BasedButton label="Choose a call to review" variant="ghost" onClick={() => void client.customers<{ id: string; title: string; atMs: number }[]>({ op: "reviewCalls" }).then(setCalls, () => setSuggestionError(true))} />}
          </div>
          {suggested.length ? <div className="cust-list" data-testid="sales-suggested">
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
                <BasedButton label="Review" ariaLabel={`Review ${c.name}`} onClick={() => setReview(c.email)} />
              </li>
            ))}
          </ul>
          {selected ? <>
            <ul className="group" aria-label="Sources">
              {selected.sources?.map(({ source, title, atMs }) => source ? (
                <li key={JSON.stringify([source.kind, source.id, atMs])}>
                  <RowLink to={source.kind === "mail" ? { name: "mail", thread: source.id } : source.kind === "call" ? { name: "call", id: source.id } : { name: "calendar", event: source.id }} onNavigate={onNavigate} label={title}>
                    <span className="grow cust-text"><strong>{title}</strong><span className="t-desc">{source.kind === "mail" ? "Mail" : source.kind === "call" ? "Call" : "Calendar"} · {fullDate(atMs)}</span></span>
                  </RowLink>
                </li>
              ) : null)}
            </ul>
            <NewContactDialog key={selected.email} data={overview} client={client} suggestion={{ ...selected, context: "Only save details you want to share in this workspace." }}
              onClose={() => setReview(undefined)} onDone={r => { setReview(undefined); onNavigate({ name: "customer", id: r.id }); }} />
          </> : null}
          </div> : null}
        </section>
      )}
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
  const at = parseView(view);
  const [groupID, setGroupID] = useListPreference(workspaceKey("companies.pipeline"));
  const { data, failed, reload } = useOverview(client, state, at.list === "companies" ? groupID : undefined);
  // Steht die Leiste des Bereichs (Companies, People, Follow-ups, Pipelines), fällt derselbe Umschalter im Kopf weg.
  const sideShown = useAreaSidebarShown();
  const isPhone = useIsPhone();
  // Etappe 4b: eigene Personen-Datenbank verknüpfen
  const [peopleDB, setPeopleDB] = useState(false);
  // Telefonregister fürs iPhone (CardDAV vom Server)
  const [phone, setPhone] = useState(false);
  // Suche und Archiv bleiben stehen, wenn man eine Person öffnet und zurückkommt (dieser Tab, diese Sitzung).
  const [query, setQuery] = useListPreference(workspaceKey("people.search"));
  const [shelf, setShelf] = useListPreference(workspaceKey("people.shelf"));
  const archived = shelf === "archived";
  const setArchived = (on: boolean) => setShelf(on ? "archived" : "");
  const [contactedID, setContacted] = useListPreference(workspaceKey("people.contacted"), "any");
  const contacted: Contacted = CONTACTED.find((c) => c.id === contactedID)?.id ?? "any";
  // Ist beim Zurückkommen nichts mehr archiviert (die letzte Person gelöscht oder zurückgeholt), wieder alle zeigen.
  const opened = useRef(false);
  useEffect(() => {
    if (!data || opened.current) return;
    opened.current = true;
    if (archived && !(at.list === "companies" ? data.companies : data.people).some((r) => r.archived)) setArchived(false);
  }, [data]);
  const [sort, setSortState] = useState<Sort>(keptSort);
  const [lastCompany, setLastCompany] = useListPreference(workspaceKey("companies.return"));
  const restore = useRef(at.list === "companies" ? lastCompany : "");
  const [shown, setShown] = useState(PAGE);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ deals?: boolean; refresh?: () => void; conflicts?: string[]; columns?: string[]; remap?: (fields: Record<string, string>) => void; invalid?: string; file: string; count: number; skipped: number; sample: string[]; apply: () => Promise<void> }>();
  const [editing, setEditing] = useState<Editing>();
  // „Neu… → Person / Company“ aus der Hülle (shell/createIntent.ts)
  useCreateIntent("person", () => setEditing({ kind: "contact" }));
  useCreateIntent("company", () => setEditing({ kind: "company" }));
  const [notice, setNotice] = useState<string>();
  const [followUps, setFollowUps] = useState<number>();
  const now = useNow(60_000);
  const fileRef = useRef<HTMLInputElement>(null);
  const importing = useRef<"companies" | "contacts" | "deals">("companies");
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
  const grouping = at.list === "companies" && groupID ? pipelines.find(p => p.tracks === "company" && p.id === groupID) : undefined;
  const groups = useMemo(() => grouping && data?.grouping?.pipelineID === grouping.id
    ? companyGroups(companies, grouping, data.grouping.assignments) : undefined, [companies, grouping, data]);
  const orderedCompanies = useMemo(() => groups?.flatMap(g => g.rows) ?? companies, [groups, companies]);
  useLayoutEffect(() => {
    if (!restore.current || !data || (grouping && !groups)) return;
    const i = orderedCompanies.findIndex(c => c.id === restore.current);
    if (i >= shown) { setShown(Math.ceil((i + 1) / PAGE) * PAGE); return; }
    if (i >= 0) {
      const row = rootRef.current?.querySelector<HTMLElement>(`a[data-record="${CSS.escape(restore.current)}"]`);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    }
    restore.current = "";
    setLastCompany("");
  }, [data, grouping, groups, orderedCompanies, shown]);
  // Ein Link auf eine entfernte Pipeline öffnet keine andere: deren Karten und „New deal“ wären nicht gemeint (E8-016).
  const pipeline = at.pipelineID ? pipelines.find((p) => p.id === at.pipelineID) : pipelines[0];
  const made = useRef<string>(undefined);
  const pipelineGone = !!at.pipelineID && !pipeline && pipelines.length > 0;
  // Die Zahl gehört zu dem, was die Liste zeigt. Sichtbar ist sie nur, wenn sie etwas sagt: gefiltert oder fällig.
  const narrowed = query.trim() !== "" || contacted !== "any";
  const total = !data ? "" : at.list === "companies" ? countLabel(companies.length, archived ? "archived company" : "company", archived ? "archived companies" : "companies")
    : at.list === "people" ? countLabel(people.length, archived ? "archived person" : "person", archived ? "archived people" : "people")
    : at.list === "sales" ? (!followUps ? "" : `${followUps.toLocaleString("en-US")} to follow up`) : countLabel(pipelines.length, "pipeline", "pipelines");

  useEffect(() => { setPreview(undefined); }, [view]);
  const [saving, setSaving] = useState(false);
  const applyImport = async () => {
    if (!preview || preview.invalid || Object.keys(mapping).length || saving) return;
    setSaving(true);
    try { await preview.apply(); setPreview(undefined); }
    catch (e) { setNotice(message(e)); }
    finally { setSaving(false); }
  };
  const pickFile = (kind: "companies" | "contacts" | "deals") => {
    importing.current = kind;
    fileRef.current?.click();
  };
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const kind = importing.current; // gleich: während des Lesens kann schon der nächste Import gewählt sein (E8-006)
    try {
      const original = decodeText(new Uint8Array(await file.arrayBuffer()));
      await prepareImport(file.name, kind, original);
    } catch (e) { setNotice(message(e)); }
  };
  const prepareImport = async (file: string, kind: "companies" | "contacts" | "deals", original: string, map?: Record<string, string>) => {
    try {
      const text = map ? mappedCSV(original, map) : original;
      setMapping({});
      const columns = /^\s*BEGIN:VCARD/i.test(original) ? undefined : parseCSV(original)[0];
      const remap = (fields: Record<string, string>) => prepareImport(file, kind, original, fields);
      if (kind === "deals" && pipeline) {
        const pipelineID = pipeline.id;
        const label = file + " · " + pipeline.name;
        try {
          const rows = dealsFromCSV(text);
          const q = { op: "transferDeals", pipelineID, rows } as const;
          const plan = await client.customers<ImportResult & { conflicts: string[]; revision: number }>(q);
          const said = (r: ImportResult) => `${r.added} deals added, ${r.updated ?? 0} updated, ${r.skipped} skipped`;
          setPreview({ deals: true, file: label, columns, remap, refresh: () => void prepareImport(file, kind, original, map), conflicts: plan.conflicts, count: rows.length, skipped: plan.skipped,
            sample: rows.slice(0, 5).map(r => [r.externalID, r.title, r.customer, r.stage, r.amount, r.currency, r.owner, r.outcome].filter(Boolean).join(" · ")),
            apply: async () => {
              const done = await runUndoableResult<ImportResult>(client, { op: "crm", q: { ...q, previewRevision: plan.revision } }, said);
              if (!done.undoable) setNotice(said(done.value));
              reload();
            } });
        } catch (e) {
          setPreview({ deals: true, file: label, columns, remap, invalid: message(e), count: 0, skipped: 0, sample: [], apply: async () => {} });
        }
        return;
      }
      if (kind === "deals") throw new Error("Choose a pipeline first.");
      // Adressbuch-Export (vCard) erkennt man am Inhalt, nicht an der Endung.
      const parsed = kind === "companies" ? companiesFromCSV(text) : /^\s*BEGIN:VCARD/i.test(text) ? contactsFromVCard(text) : contactsFromCSV(text);
      if ("error" in parsed) {
        if (!columns?.length) return setNotice(parsed.error);
        setPreview({ file, columns, remap, invalid: parsed.error, count: 0, skipped: 0, sample: [], apply: async () => {} });
        return;
      }
      const said = (r: ImportResult) => {
        const skipped = r.skipped + parsed.skipped;
        return `${countLabel(r.added, kind === "companies" ? "company" : "contact", kind === "companies" ? "companies" : "contacts")} added${r.updated ? `, ${r.updated} updated` : ""}${skipped ? `, ${skipped} skipped` : ""}`;
      };
      const sample = parsed.rows.slice(0, 5).map(r => "domains" in r
        ? [r.name, r.domains.join(", ")].filter(Boolean).join(" · ")
        : [r.name, r.email, r.phone, r.company, r.title, r.externalID].filter(Boolean).join(" · "));
      const conflicts = kind === "contacts" ? contactConflicts(parsed.rows, data?.people ?? []) : [];
      setPreview({ file, columns, remap, conflicts, count: parsed.rows.length, skipped: parsed.skipped, sample, apply: async () => {
        // Mit Undo: die falsche Datei legt sonst Hunderte Personen an, die man einzeln löschen müsste.
        const done = await runUndoableResult<ImportResult>(client, { op: "crm", q: kind === "companies" ? { op: "importCompanies", rows: parsed.rows as never } : { op: "importContacts", rows: parsed.rows as never } }, said);
        if (!done.undoable) setNotice(said(done.value));
        reload();
        go(kind === "companies" ? "companies" : "people");
      } });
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
  const order = useMemo(() => (at.list === "people" ? people : at.list === "companies" ? orderedCompanies : []).slice(0, shown).map((r) => r.id), [at.list, people, orderedCompanies, shown]);
  const selection = usePeopleSelection(order, rootRef, listed && !readOnly && !editing && !preview);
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
    const index = order.indexOf(item.id);
    leaving.current = { id: item.id, to: index >= 0 ? order[index + 1] ?? order[index - 1] : recordOf(row?.nextElementSibling) ?? recordOf(row?.previousElementSibling) };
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
    if (!own.length) return setNotice("These people come from your own database. Add them to People first.");
    void forAll({ op: "addEntries", pipelineID: p.id, ids: own.map((r) => r.id) }, (r) => (r.done ? `${named(r.done)} added to ${p.name}${skippedText(r.skipped + left)}` : `Already in ${p.name}`));
  };
  const mergeAll = () => {
    const own = ownRows(chosen());
    if (own.length < 2) return setNotice("Merging needs at least two people saved in People.");
    setEditing({ kind: "merge", items: own });
  };
  const removeAll = () => void forAll({ op: "removeMany", ids: selection.ids }, (r) => `${named(r.done)} moved to Trash${skippedText(r.skipped)}`);
  const fits = pipelines.filter((p) => p.tracks === (at.list === "people" ? "contact" : "company"));
  const togglePicked = (range: boolean) => { const id = picked()?.id; if (id && listed && !readOnly) selection.toggle(id, range); };
  useScreenKeys(rootRef, {
    ...Object.fromEntries(LISTS.map((l, i) => [String(i + 1), () => go(l.id)])),
    ...(listed && !editing && !preview ? { [ACTION_KEYS.done]: () => void archive(), M: () => void mail(), [ACTION_KEYS.select]: () => togglePicked(false), [ACTION_KEYS.selectRange]: () => togglePicked(true) } : {}),
    ...(selection.ids.length ? { Escape: selection.clear } : {}),
  });

  const clear = () => { setQuery(""); setArchived(false); setContacted("any"); };
  const known = at.list === "people" ? data?.people : data?.companies;
  const showTools = listed && (!data || !!known?.length);
  // Solange der leere Bereich das Anlegen selbst anbietet, steht es nicht noch einmal im Kopf. People bietet dort am Rechner „Connect contacts…“.
  // Am Telefon stünde der Knopf bis zum Laden in der Leiste und spränge dann in die Mitte: Ein Tipp dazwischen ginge verloren.
  const offered = !data ? isPhone : listed ? !known?.length && !narrowed && !archived && !readOnly && (at.list === "companies" || isPhone) : at.list === "pipelines" && !pipeline && !pipelineGone;

  const emptyList = (count: number) => {
    if (!data || count > 0) return null;
    if (narrowed) return <BasedEmpty testID="customers-empty" title={query.trim() ? `No ${archived ? "archived " : ""}${noun} match “${query.trim()}”` : `No ${noun} match this filter`}
      action={{ label: query.trim() ? "Clear search" : "Clear filter", onClick: clear }} />;
    if (archived) return <BasedEmpty testID="customers-empty" title={`No archived ${noun}`} action={{ label: `Show ${noun}`, onClick: () => setArchived(false) }} />;
    const connect = { label: "Connect contacts…", onClick: () => { connectIntent.set("part:contacts"); onNavigate({ name: "connections" }); } };
    // Leerer Bereich: derselbe Baustein wie in Calendar, Drive, Mail (Polish 12.12.).
    return at.list === "people" ? (
      <BasedEmpty testID="customers-empty" figure={<EmptyDesk area="people" />} title="No people yet"
        // Abnahme K2 (22.12.2026): der leere Bereich führt mit einem Klick zu dem, was Kontakte verbindet. „New person“
        // steht im Kopf; am Telefon ist es dort nur ein Plus, deshalb hier mit Namen.
        {...(isPhone ? { action: { label: "New person", keys: ACTION_KEYS.create, onClick: () => setEditing({ kind: "contact" }) }, secondary: connect } : { action: connect })} />
    ) : (
      <BasedEmpty testID="customers-empty" figure={<EmptyDesk area="people" />} title="No companies yet" {...(readOnly ? {} : { action: { label: "New company", keys: ACTION_KEYS.create, onClick: () => setEditing({ kind: "company" }) } })} />
    );
  };

  // Ohne Zeit bleibt die Spalte leer stehen, sonst rückt „Company“ unter die falsche Überschrift.
  const time = (ms: number | undefined) => (ms === undefined ? <span className="cust-col-time" /> : <time className="t-meta cust-col-time" dateTime={new Date(ms).toISOString()} title={fullDate(ms)}>{relativeTime(ms, now)}</time>);

  const companyRow = (c: CompanyItem) => (
    <li key={c.id} className="cust-row" data-picked={selection.has(c.id) ? "" : undefined}>
      <RowLink to={{ name: "customer", id: c.id, kind: "company" }} onNavigate={to => { setLastCompany(c.id); onNavigate(to); }} label={companyLabel(c)} id={c.id} onRange={readOnly ? undefined : () => selection.toggle(c.id, true)}>
        <Tile name={c.name} fallback={c.domains[0] ?? ""} />
        <span className="grow cust-text">
          <span className="cust-name"><strong title={companyLabel(c)}>{companyLabel(c)}</strong>{c.archived ? <span className="t-meta cust-flag">Archived</span> : null}</span>
          {c.domains[0] && c.name ? <span className="t-desc" title={c.domains.join(", ")}>{c.domains[0]}{c.domains.length > 1 ? ` +${c.domains.length - 1}` : ""}</span> : null}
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
            {/* Eigener Name der Datenbank oder Pipeline; der Pfad links nennt nur die Liste. Steht die Spalte da, steht er dort. */}
            {title !== listName && !sideShown && !(at.list === "pipelines" && pipelines.length > 1) ? <span className="t-meta area-count">{title}</span> : null}
            <p className={narrowed && listed || at.list === "sales" && !sideShown ? "t-meta area-count" : "sr-only"} role="status" data-head-count="" data-testid="customers-count">{total}</p>
          </>}
          // Angelegt wird, was die Liste zeigt; alles andere steht unter „Create“ in der Leiste (C).
          main={editing || preview || offered ? undefined : at.list === "people" ? { label: "New person", onClick: () => setEditing({ kind: "contact" }) }
            : at.list === "companies" ? { label: "New company", onClick: () => setEditing({ kind: "company" }) }
            : at.list === "pipelines" && pipeline ? { label: pipeline.tracks === "company" ? "New deal" : "New person", onClick: () => setEditing({ kind: "entry", pipeline }) }
            : { label: "New pipeline", onClick: () => setEditing({ kind: "pipeline" }) }}
          // Je Liste nur ihre eigenen Wege; die anderen stehen an ihrer Liste.
          more={[
            ...(at.list === "people" ? [
              { label: "Sync contacts…", onSelect: () => setPhone(true) },
              { label: "Import people…", description: "vCard, LinkedIn export or CSV", onSelect: () => pickFile("contacts") },
              { label: "Your people database…", onSelect: () => setPeopleDB(true) },
            ] : at.list === "companies" ? [{ label: "Import companies…", description: "CSV with a Domain column", onSelect: () => pickFile("companies") }]
            : at.list === "pipelines" && pipeline ? [
              { label: "New pipeline…", onSelect: () => setEditing({ kind: "pipeline" }) },
              { label: "Import deals…", disabled: readOnly, onSelect: () => pickFile("deals") },
            ] : []),
            {},
            ...(listed && !archived && known?.some((r) => r.archived) ? [{ label: `Show archived ${noun}`, onSelect: () => setArchived(true) }, {}] : []),
            ...(source ? [
              { label: "Open as database", onSelect: () => void openSource(source.id) },
              { label: "Embed in page…", disabled: readOnly, onSelect: () => setEmbedding(source.id) },
              ...(readOnly ? [] : [{ label: favorite ? "Remove from Favorites" : "Add to Favorites", onSelect: () => void openSource(source.id, !favorite) }]),
              {},
            ] : []),
            ...(at.list === "people" && data?.people.length ? [
              { label: "Export people", onSelect: () => saveFile("people.csv", peopleCSV(data.people)) },
              { label: "Export vCards", onSelect: () => saveFile("contacts.vcf", data.people.filter((p) => !p.archived).map(personVCard).join("")), disabled: !data.people.some((p) => !p.archived) },
            ] : at.list === "companies" && data?.companies.length ? [{ label: "Export companies", onSelect: () => saveFile("companies.csv", companiesCSV(data.companies)) }]
            : at.list === "pipelines" && pipeline ? [{ label: "Export deals", onSelect: () => {
              void client.customers<TransferDeal[]>({ op: "exportDeals", pipelineID: pipeline.id }).then(rows => saveFile("deals.csv", dealsCSV(rows))).catch(e => setNotice(message(e)));
            } }] : []),
          ]} />
        {/* Anlegen steht anstelle der Liste (elements.md, „Fenster nur im Notfall“); sie bleibt dahinter, wie sie war. */}
        {editing?.kind === "company" ? <NewCompanyDialog data={data} client={client} onClose={() => setEditing(undefined)} onDone={(r) => { setEditing(undefined); reload(); onNavigate({ name: "customer", id: r.id, kind: "company" }); }} /> : null}
        {editing?.kind === "contact" ? <NewContactDialog data={data} client={client} onClose={() => setEditing(undefined)} onDone={(r) => { setEditing(undefined); reload(); onNavigate({ name: "customer", id: r.id }); }} /> : null}
        {editing?.kind === "pipeline" ? <NewPipelineDialog client={client} onClose={() => setEditing(undefined)} onDone={(p) => { made.current = p.id; setEditing(undefined); reload(); go("pipelines", p.id); }} /> : null}
        {editing?.kind === "entry" && data ? <AddEntryDialog client={client} pipeline={editing.pipeline} data={data} onClose={() => setEditing(undefined)} onDone={(text) => { setEditing(undefined); setNotice(text); reload(); }} /> : null}
        {editing?.kind === "merge" ? <MergeForm client={client} items={editing.items} onClose={() => setEditing(undefined)} onDone={() => { setEditing(undefined); selection.clear(); reload(); }} /> : null}
        {preview ? <BasedInlineForm title="Review import" subtitle={preview.file} testID="customers-import-review" busy={saving}
          onClose={() => setPreview(undefined)} onSubmit={() => void applyImport()} actions={<>
            <BasedButton label="Cancel" disabled={saving} onClick={() => setPreview(undefined)} />
            <BasedButton label={preview.conflicts?.length ? "Skip conflicts and import" : "Import"} variant="primary" disabled={!!preview.invalid || !!Object.keys(mapping).length} busy={saving} onClick={() => void applyImport()} />
          </>}>
          {preview.refresh ? <BasedButton label="Refresh preview" disabled={saving} onClick={preview.refresh} /> : null}
          {preview.columns?.length ? <>
            <BasedButton label={Object.keys(mapping).length ? "Cancel mapping" : "Map columns"} disabled={saving} onClick={() => setMapping(Object.keys(mapping).length ? {} : { Name: "" })} />
            {Object.keys(mapping).length ? <>
              {(preview.deals ? dealHeaders : importing.current === "companies" ? ["Name", "Domain", "Description"] : ["Name", "Email", "Phone", "Company", "Job title", "External ID"]).map(field =>
                <BasedPicker key={field} label={field} value={mapping[field] ?? ""} options={[{ id: "", label: "Skip" }, ...preview.columns!.map((label, i) => ({ id: String(i), label: (i + 1) + " · " + label }))]}
                  onChange={id => setMapping({ ...mapping, [field]: id })} />)}
              <BasedButton label="Update preview" onClick={() => preview.remap?.(mapping)} />
            </> : null}
          </> : null}
          {preview.conflicts?.length ? <p className="t-desc" role="status">{countLabel(preview.conflicts.length, "conflict", "conflicts")} will be skipped: {preview.conflicts.slice(0, 5).join(" · ")}</p> : null}
          {preview.conflicts?.length ? <BasedButton label="Export error report" variant="ghost" onClick={() => saveFile("conflicts.csv", toCSV(["Conflict"], preview.conflicts!.map(c => [c])))} /> : null}
          {preview.invalid ? <p role="alert" className="t-desc">{preview.invalid}</p> : null}
          <p className="t-desc">{countLabel(preview.count, "row", "rows")} recognized{preview.skipped ? ` · ${preview.skipped} skipped` : ""}{preview.count > preview.sample.length && preview.sample.length ? ` · first ${preview.sample.length} shown` : ""}</p>
          {preview.invalid ? null : <p className="t-desc">{preview.deals ? "Customer needs a company domain or contact email. Matching IDs only fill empty fields; different values are skipped."
            : importing.current === "companies" ? "Companies whose domain you already have are skipped." : "People you already have only get missing phone numbers, job titles and LinkedIn profiles."}{preview.count >= IMPORT_LIMIT ? ` Only the first ${IMPORT_LIMIT.toLocaleString("en-US")} rows are imported.` : ""}</p>}
          <ul className="group">{preview.sample.map((line, i) => <li key={i} className="row cust-static"><span className="grow cust-text"><strong title={line}>{line}</strong></span></li>)}</ul>
        </BasedInlineForm> : null}
        <div className="form-behind" hidden={!!editing || !!preview}>
        {/* Ohne Spalte führen dieselben Reiter wie in der Library zu ihren Geschwistern. */}
        {sideShown ? null : <LibraryTabs value="customers" onNavigate={to => { if (to !== "customers") onNavigate({ name: to }); }} />}
        {selection.ids.length ? (
          <SelectionBar count={selection.ids.length} archived={archived} onMail={() => void mail()} onArchive={() => void archive()} onMerge={mergeAll} onDelete={removeAll} onClear={selection.clear}
            pipelines={[...fits.map((p) => ({ label: p.name, onSelect: () => addAll(p) })), ...(fits.length ? [{}] : []), { label: "New pipeline…", onSelect: () => setEditing({ kind: "pipeline" }) }]} />
        ) : showTools || !sideShown ? <BasedToolbar label="Contacts tools" className={"based-tools based-tools-filters cust-bar" + (sideShown ? "" : " cust-bar-under")}>
          {/* Zwei Reihen Reiter mit je einem „People“ verwirren: Am Schreibtisch ist die Liste hier ein Menü. */}
          {sideShown ? null : isPhone ? <BasedSwitcher label="List" value={at.list} onChange={(v) => go(LISTS.find((l) => l.id === v)?.id ?? "companies")} items={[...LISTS]} testID="customers-lists" />
            : <BasedPicker label="List" value={at.list} onChange={(v) => go(LISTS.find((l) => l.id === v)?.id ?? "companies")} options={LISTS} testID="customers-lists" />}
          {at.list === "pipelines" ? (
            pipeline ? (
              <>
                {pipelines.length > 1 && !sideShown ? <BasedPicker label="Pipeline" options={pipelines.map((p) => ({ id: p.id, label: p.name }))} value={pipeline.id} onChange={(id) => go("pipelines", id)} testID="customers-pipeline-picker" /> : null}
              </>
            ) : null
          ) : at.list === "sales" || !showTools ? null : (
            <>
              {/* Das Archiv öffnet „More“; die Auswahl steht nur da, solange man darin ist. */}
              {archived ? <BasedPicker label="Show" options={[...VISIBILITY]} value={archived ? "archived" : "visible"} defaultValue="visible" brief onChange={(v) => setArchived(v === "archived")} testID="customers-visibility" /> : null}
              <BasedPicker label={at.list === "people" ? "Contacted" : "Last interaction"} options={CONTACTED} value={contacted} defaultValue="any" emptyLabel={at.list === "people" ? "Contacted" : "Last interaction"} onChange={setContacted} testID="customers-contacted" />
              {at.list === "companies" && fits.length ? <BasedPicker label="Group by pipeline" testID="companies-group" brief
                options={[{ id: "", label: "No grouping" }, ...fits.map(p => ({ id: p.id, label: p.name }))]}
                value={grouping?.id ?? ""} defaultValue="" emptyLabel="Group by pipeline" onChange={setGroupID} /> : null}
              <span className="based-tools-search cust-search">
                <BasedField label={at.list === "people" ? "Search people" : "Search companies"} labelHidden type="search" value={query} onChange={setQuery}
                  placeholder={at.list === "people" ? "Search people" : "Search companies"} />
              </span>
            </>
          )}
        </BasedToolbar> : null}

        {failed && <LoadFailure label="People" retry={reload} />}
        {!data && failed ? null : !data ? <p className="t-desc" aria-busy="true">Loading…</p> : at.list === "pipelines" ? (
          pipeline ? (
            <section className="cust-pipeline" aria-label={pipeline.name} data-testid="customers-pipeline">
              <PipelineBoard key={pipeline.id} client={client} pipeline={pipeline} onOpenPage={onOpenPage} />
            </section>
          ) : pipelineGone && at.pipelineID === made.current ? <p className="t-desc" aria-busy="true">Loading…</p> : pipelineGone ? (
            <div className="cust-empty" data-testid="customers-pipeline-gone">
              <p className="t-desc">This pipeline isn't here anymore. Look in Trash to restore it.</p>
              <BasedPicker label="Pipeline" emptyLabel="Choose another pipeline" defaultValue="" options={pipelines.map((p) => ({ id: p.id, label: p.name }))} value="" onChange={(id) => go("pipelines", id)} />
            </div>
          ) : (
            <BasedEmpty testID="customers-empty" icon={<Icon name="board" size={20} />} title="No pipelines yet" description="Move companies or people through stages."
              action={{ label: "New pipeline", keys: ACTION_KEYS.create, onClick: () => setEditing({ kind: "pipeline" }) }} />
          )
        ) : at.list === "sales" ? (
          <SalesView client={client} state={state} now={now} onNavigate={onNavigate} onNewPipeline={() => setEditing({ kind: "pipeline" })} onCount={setFollowUps} overview={data} />
        ) : rows.length === 0 ? emptyList(rows.length) : (
          <section className="cust-list" aria-label={at.list === "people" ? "People" : "Companies"}>
            <div className="cust-head">
              <span className="cust-col-main"><SortHead label={at.list === "people" ? "Person" : "Company"} column="name" sort={sort} onSort={setSort} /></span>
              {at.list === "people" && roles ? <span className="t-meta cust-col-side cust-col-role">Role</span> : null}
              {at.list === "people" ? <span className="t-meta cust-col-side">Company</span> : null}
              <span className="cust-col-time"><SortHead label={at.list === "people" ? "Last contacted" : "Last interaction"} column="last" sort={sort} onSort={setSort} /></span>
            </div>
            {groups ? <div data-testid="customers-companies">
              {groups.filter(g => g.start < shown).map(g => (
                <section key={g.start} className="cust-section cust-list" aria-label={g.label}>
                  <h2 className="t-section">{g.label}</h2>
                  <ul className="group lines" data-picking={selection.ids.length ? "" : undefined}>{g.rows.slice(0, shown - g.start).map(companyRow)}</ul>
                </section>
              ))}
            </div> : <ul className="group lines" data-picking={selection.ids.length ? "" : undefined} data-testid={at.list === "people" ? "customers-people" : "customers-companies"}>
              {at.list === "people" ? people.slice(0, shown).map(personRow) : companies.slice(0, shown).map(companyRow)}
            </ul>}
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
