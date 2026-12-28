// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Customers“: die Seite einer Firma oder Person. Oben Name, Domain bzw. Adresse und die Aktionen; darunter
// Overview (Pipelines, Beziehungen zu anderen Personen, Angaben), People (nur Firma), Timeline (was zuletzt war –
// beim Lesen aus Aufnahmen, Deals, Beziehungen und Kontakt zusammengesetzt), Calls (Aufnahmen mit diesen Personen)
// und Notes – die Notizen sind der Inhalt der Datenbank-Zeile, also gewöhnliche Based-Blöcke.
import { objectLink } from "@based/core";
import { AssignSource } from "../components/AssignSource.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { personVCard } from "@based/brain/crm";
import { saveFile } from "./download.js";
import { WorkspaceAction } from "../components/WorkspaceAction.js";
import { guarded } from "../shell/ViewBoundary.js";
import { LoadFailure } from "../shell/useSnapshot.js";
import { RHYTHMS } from "@based/brain/crm/types";
import { BasedButton, BasedConfirm, BasedField, BasedMenu, BasedPicker, BasedSwitcher, BasedTextArea, BasedToast, type BasedMenuItem } from "@based/ui/astryx";
import { flushSync } from "react-dom";
import { namedView, useViewDetail } from "../chat/viewContext.js";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDetailKeys, useListKeys } from "../shell/areaKeys.js";
import { useScreenKeys } from "../shell/screenKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { copyText } from "../shell/copyText.js";
import { useDraftOwner } from "../shell/draftGuard.js";
import { writeMailTo } from "./mailTo.js";
import { loadChatRuntime } from "../chat/load.js";
import { Connected } from "../components/Connected.js";
import { EmbeddedPage } from "../components/Embedded.js";
import { useNow } from "../home/hooks.js";
import { Icon } from "../icons.js";
import { aiEnabled } from "../shell/ai.js";
import type { CustomerTab, Navigate, Route } from "../shell/router.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import { runUndoable } from "../shell/pageUndo.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { CallListItem } from "../worker/calls.js";
import type { AddEntryResult, CompanyItem, Created, PersonItem, PipelineEntry, PipelineInfo, RecordDetail, RecordExtras, RecordPatch } from "../worker/customers.js";
import { isPersonalDomain, normalizeDomain, normalizeEmail, parseDomains } from "./domains.js";
import { amount, dateLabel, dueLabel, durationLabel, fullDate, matchCalls, relativeTime } from "./model.js";
import { CustomersSidebar } from "./CustomersSidebar.js";
import { AddRelationDialog, NewContactDialog, NewPipelineDialog, RowLink, Tile, companyLabel, matchesOf, message, personLabel, useCalendarEvents, useOverview } from "./parts.js";
import { NetworkView } from "./Network.js";
import { RecordEmails } from "./RecordEmails.js";
import { RecordLinked } from "./RecordLinked.js";
import { webAddress } from "./model.js";
import { openWeb } from "./openWeb.js";
import { PrivateNote } from "./PrivateNote.js";
import { LastContact, Timeline } from "./Timeline.js";
import { MeetingTasks } from "./MeetingTasks.js";
import "./customers.css";

type Tab = "overview" | CustomerTab;
/** Reiter in ihrer Reihenfolge; die Ziffern folgen ihr. „People“ gibt es nur an einer Firma. */
const TABS: readonly { id: Tab; label: string }[] = [{ id: "overview", label: "Overview" }, { id: "people", label: "People" }, { id: "timeline", label: "Timeline" }, { id: "emails", label: "Emails" }, { id: "tasks", label: "Tasks" }, { id: "files", label: "Files" }, { id: "calls", label: "Meetings" }, { id: "notes", label: "Notes" }];

const DAY_MS = 86_400_000;
const NO_RHYTHM = "off";
const RHYTHM_OPTIONS = [{ id: NO_RHYTHM, label: "Off" }, ...RHYTHMS.map((r) => ({ id: r.id, label: r.name }))];
interface Draft { name: string; domains: string; description: string; email: string; phone: string; linkedin: string; company: string; title: string }

function draftOf(d: RecordDetail): Draft {
  if (d.kind === "company") return { name: d.company.name, domains: d.company.domains.join(", "), description: d.company.description ?? "", email: "", phone: "", linkedin: "", company: "", title: "" };
  return { name: d.person.name, domains: "", description: "", email: d.person.email ?? "", phone: d.person.phone ?? "", linkedin: d.person.linkedin ?? "", company: d.person.companyName ?? "", title: d.person.title ?? "" };
}

const entryDetail = (e: PipelineEntry) => [e.stage, e.outcome, e.revenue !== undefined ? amount(e.revenue) : undefined].filter(Boolean).join(" · ");

export const CustomerScreen = guarded("CustomerScreen", CustomerScreenContent);
function CustomerScreenContent({ client, state, recordID, tabID, onSettle, onNavigate, onOpenPage }: { client: StoreClient; state: ShellState; recordID: string; /** Offener Reiter aus der Adresse: „Zurück“ landet wieder auf ihm. */ tabID?: CustomerTab | undefined; onSettle?: (r: Route) => void; onNavigate: Navigate; onOpenPage: (id: string) => void }) {
  const { data, failed: overviewFailed, reload: reloadOverview } = useOverview(client, state);
  const [recordFailed, setRecordFailed] = useState(false);
  const [detail, setDetail] = useState<RecordDetail | null>();
  const openName = detail ? (detail.kind === "company" ? companyLabel(detail.company) : personLabel(detail.person)) : undefined;
  useViewDetail("customer", openName ? `customer:${recordID}` : undefined, namedView(detail?.kind === "company" ? "Company" : "Person", openName),
    `The user has the ${detail?.kind === "company" ? "company" : "person"} ${namedView("", openName).trim()} open (id: ${recordID}). Read it with crm_get.`);
  const [tick, setTick] = useState(0);
  const revision = useObjectRevision(client);
  const [tab, setTabState] = useState<Tab>(tabID ?? "overview");
  useEffect(() => { setTabState(tabID ?? "overview"); }, [tabID]);
  const setTab = (next: Tab) => {
    setTabState(next);
    onSettle?.({ name: "customer", id: recordID, ...(detail?.kind === "company" ? { kind: "company" as const } : {}), ...(next === "overview" ? {} : { tab: next }) });
  };
  const [draft, setDraft] = useState<Draft>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [dialog, setDialog] = useState<"contact" | "pipeline" | "relation" | "briefing">();
  const [extras, setExtras] = useState<RecordExtras>();
  const [mergeFrom, setMergeFrom] = useState<PersonItem | CompanyItem>();
  const [calls, setCalls] = useState<CallListItem[]>();
  const now = useNow(60_000);
  const events = useCalendarEvents();
  // Der zuletzt geladene Stand, um eigene Eingaben von Änderungen von außen zu unterscheiden.
  const prevRef = useRef<RecordDetail | undefined>(undefined);

  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    setRecordFailed(false);
    client.customers<RecordDetail | null>({ op: "record", id: recordID }).then((d) => {
      if (!live) return;
      setDetail(d);
      // Eigene, noch nicht gespeicherte Eingaben bleiben stehen; jedes andere Feld folgt den Daten. Sonst schriebe „Save“
      // den alten Wert eines Feldes zurück, das inzwischen woanders geändert wurde.
      const prev = prevRef.current;
      setDraft((cur) => (d ? cur && prev ? rebase(cur, draftOf(prev), draftOf(d)) : draftOf(d) : cur));
      prevRef.current = d ?? undefined;
    }, () => { if (live) setRecordFailed(true); });
    client.customers<RecordExtras>({ op: "extras", id: recordID }).then((x) => { if (live) setExtras(x); }, () => undefined);
    return () => { live = false; };
  }, [client, recordID, state.ready, state.titles, revision, tick]);

  useEffect(() => {
    if (tab !== "calls" || !state.ready) return;
    let live = true;
    client.calls<CallListItem[]>({ op: "list" }).then((c) => { if (live) setCalls(c); }, () => { if (live) setCalls([]); });
    return () => { live = false; };
  }, [client, tab, state.ready, state.titles, revision]);

  const reload = () => { setTick((n) => n + 1); reloadOverview(); };
  // Scheitert eine Aktion (schreibgeschützt, Speicher voll), sagt es der Hinweis; vorher geschah still nichts.
  const attempt = async (action: () => Promise<unknown>) => {
    try { await action(); reload(); } catch (e) { setNotice(message(e)); }
  };
  const update = (patch: RecordPatch) => attempt(() => client.customers({ op: "update", id: recordID, patch }));

  const people: PersonItem[] = useMemo(() => (detail?.kind === "company" ? detail.people : detail?.kind === "person" ? [detail.person] : []), [detail]);
  const linked = useMemo(() => {
    if (!calls) return undefined;
    // Auch von Hand verbundene („Connected“): die kennt der Verlauf
    const found = new Set(matchCalls(calls, people.filter((p) => !p.archived || detail?.kind === "person")).map((c) => c.id));
    for (const e of extras?.timeline ?? []) if (e.target?.kind === "call") found.add(e.target.id);
    return calls.filter((c) => found.has(c.id)).sort((a, b) => b.atMs - a.atMs);
  }, [calls, people, detail, extras]);

  // Tastatur: Esc führt zurück zur Liste.
  const person = detail?.kind === "person";
  // Etappe 4b: Zeile deiner eigenen Personen-Datenbank – Deals, Beziehungen und „In Kontakt bleiben“ gehören zur CRM-Liste
  const fromDB = detail?.kind === "person" ? detail.person.source : undefined;
  const goBack = useCallback(() => onNavigate({ name: "customers", view: person ? "people" : "companies" }, { up: true }), [onNavigate, person]);
  useDetailKeys(goBack);
  // Ungespeicherte Angaben: Esc, Zurück und jede Navigation fragen (Save / Discard / Keep editing), wie in Drive.
  const saveRef = useRef<() => Promise<boolean>>(async () => true);
  const askRef = useRef(() => {}); // „Ask Based“ steht im Menü „More“, die Taste I wirkt auch ohne das Menü
  useDraftOwner({
    label: draft?.name.trim() || "This record",
    dirty: () => !!draft && dirtyAgainst(draft, detail ?? undefined),
    save: () => saveRef.current(),
    discard: () => { if (detail) setDraft(draftOf(detail)); },
  });
  // Die Kappen an den Knöpfen sind die Tasten (shell/screenKeys.ts); J/K gehen durch die Zeilen des Reiters.
  const root = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  useListKeys(root, "ul.group a.row", true);
  const tabs = TABS.filter((t) => t.id !== "people" || detail?.kind === "company");
  const editName = () => {
    flushSync(() => setTab("overview"));
    nameField.current?.focus();
    nameField.current?.select();
  };
  useScreenKeys(root, detail ? {
    ...Object.fromEntries(tabs.map(({ id }, i) => [String(i + 1), () => setTab(id)])),
    [ACTION_KEYS.done]: () => void archive(!(detail.kind === "company" ? detail.company : detail.person).archived),
    [ACTION_KEYS.edit]: editName,
    [ACTION_KEYS.remove]: () => setConfirm(true),
    ...(aiEnabled() ? { [ACTION_KEYS.ask]: () => askRef.current() } : {}),
  } : undefined);
  const archive = async (archived: boolean) => {
    if (!detail) return;
    const name = detail.kind === "company" ? companyLabel(detail.company) : personLabel(detail.person);
    if (fromDB) return setNotice(`${name} comes from ${fromDB}. Change the row there.`);
    await attempt(() => runUndoable(client, { op: "crm", q: { op: "update", id: recordID, patch: { archived } } }, `${name} ${archived ? "archived" : "restored"}`));
  };

  // Zurück zur Liste: über den gemeinsamen Seitenkopf (shell/AreaTopbar.tsx, Pfad „People / Contact“) und Esc
  // (useDetailKeys); der eigene Knopf „‹ Customers“ fiel am 13.12.2026 weg.

  if (detail == null || !draft) {
    return (
      <div className="content" data-testid="customer-screen">
        <div className="column">
          {recordFailed ? <LoadFailure label="this record" retry={reload} /> : detail === null ? <p className="t-desc" data-testid="customer-missing">This record isn't in Customers anymore. It may have been deleted; look in Trash to restore it.</p> : <p className="t-desc" aria-busy="true">Loading…</p>}
        </div>
      </div>
    );
  }

  const company = detail.kind === "company";
  const item = company ? detail.company : detail.person;
  const title = company ? companyLabel(detail.company) : personLabel(detail.person);
  const emails = company ? detail.people.filter((p) => !p.archived && p.email).map((p) => p.email!) : detail.person.email ? [detail.person.email] : [];
  const fitting = (data?.pipelines ?? []).filter((p) => p.tracks === (company ? "company" : "contact"));
  const saved = draftOf(detail);
  const dirty = (Object.keys(saved) as (keyof Draft)[]).some((k) => saved[k].trim() !== draft[k].trim());
  const badEmail = !company && draft.email.trim() !== "" && !normalizeEmail(draft.email);
  const typedDomains = company ? parseDomains(draft.domains) : [];
  // Adressen wie gmail.com gehören keiner Firma; die Datenschicht lässt sie weg – das sagt schon das Feld.
  const personalDomain = typedDomains.some((d) => isPersonalDomain(d));
  const badDomains = company && draft.domains.trim() !== "" && (typedDomains.length === 0 || personalDomain);
  const set = (k: keyof Draft) => (v: string) => setDraft({ ...draft, [k]: v });

  const save = async (): Promise<boolean> => {
    if (!dirty) return true;
    if (saving || badEmail || badDomains) return false;
    setSaving(true);
    setError(undefined);
    try {
      const patch: RecordPatch = {};
      if (saved.name.trim() !== draft.name.trim()) patch.name = draft.name;
      if (company) {
        if (saved.domains.trim() !== draft.domains.trim()) patch.domains = draft.domains;
        if (saved.description.trim() !== draft.description.trim()) patch.description = draft.description;
      } else {
        if (saved.email.trim() !== draft.email.trim()) patch.email = draft.email;
        if (saved.phone.trim() !== draft.phone.trim()) patch.phone = draft.phone;
        if (saved.linkedin.trim() !== draft.linkedin.trim()) patch.linkedin = draft.linkedin;
        if (saved.title.trim() !== draft.title.trim()) patch.title = draft.title;
        if (saved.company.trim() !== draft.company.trim()) {
          // Firma über Name oder Domain: eine bekannte wird verbunden, eine unbekannte angelegt, leer löst die Verbindung.
          const q = draft.company.trim();
          if (!q) patch.companyID = null;
          else {
            const low = q.toLowerCase(), domain = /[./]/.test(low) && !low.includes(" ") ? normalizeDomain(low) : undefined;
            const hits = matchesOf(data?.companies ?? [], q);
            if (hits.length > 1) throw new Error(`${hits.length} companies are called “${q}”. Enter the domain of the one you mean${hits.some((c) => c.domains[0]) ? `, like ${hits.find((c) => c.domains[0])!.domains[0]}` : ""}.`);
            const hit = hits[0] ?? data?.companies.find((c) => c.name.toLowerCase() === low || (domain !== undefined && c.domains.includes(domain))); // auch eine archivierte
            patch.companyID = hit?.id ?? (await client.customers<Created>({ op: "createCompany", ...(domain ? { domain: q } : { name: q }) })).id;
          }
        }
      }
      await client.customers({ op: "update", id: recordID, patch });
      // Den gespeicherten Stand gleich übernehmen, statt das Blatt kurz durch „Loading…“ zu ersetzen: sonst springt
      // die Seite nach oben und der Fokus ist weg. Was inzwischen weitergetippt wurde, bleibt stehen.
      const next = await client.customers<RecordDetail | null>({ op: "record", id: recordID });
      if (next) {
        prevRef.current = next;
        setDetail(next);
        const sent = draft;
        setDraft((cur) => (cur ? rebase(cur, sent, draftOf(next)) : cur));
      }
      reload();
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = save;

  const addTo = (p: PipelineInfo) => attempt(async () => {
    const r = await client.customers<AddEntryResult>({ op: "addEntry", pipelineID: p.id, recordID });
    setNotice("error" in r ? (r.error === "exists" ? `Already in ${p.name}` : "This pipeline is gone") : `Added to ${p.name}${p.stages[0] ? " at " + p.stages[0].name : ""}`);
  });
  const ask = () => {
    const what = company ? `the company “${title}”${detail.company.domains[0] ? ` (${detail.company.domains[0]})` : ""}` : `${title}${detail.person.companyName ? ` at ${detail.person.companyName}` : ""}`;
    const text = `Tell me what we know about ${what}. It is the row with ID ${recordID} in the ${company ? "Companies" : "People"} database of Customers. Summarise the record, its notes, its pipeline entries and related meetings, and suggest a next step.`;
    void loadChatRuntime().then((rt) => { if (!rt.askBased(text)) setNotice("Chat isn't ready yet. Try again in a moment."); });
  };

  askRef.current = ask;

  const pipelineItems: BasedMenuItem[] = [
    ...fitting.map((p) => ({ label: p.name, description: p.stages[0] ? `Starts at ${p.stages[0].name}` : "Pipeline", onSelect: () => void addTo(p) })),
    ...(fitting.length ? [{}] : []),
    { label: "New pipeline…", description: company ? "No company pipeline fits? Create one" : "No people pipeline fits? Create one", onSelect: () => setDialog("pipeline") },
  ];
  // Abnahme 22.12. (am Handy nachschauen): die Nummer steht oben und lässt sich antippen, nicht erst im Formular unten.
  // Sie bleibt beisammen (cust-phone): am Handy brach die Zeile sonst mitten in der Nummer um („+43“ / „660 …“).
  const subtitle: ReactNode[] = (company
    ? [detail.company.domains.join(", ")]
    : [detail.person.title, detail.person.email, detail.person.phone ? <span className="cust-phone">{detail.person.phone}</span> : undefined, detail.person.companyName]).filter(Boolean);
  const callNumber = company ? "" : (detail.person.phone ?? "").replace(/[^\d+]/g, "");
  // In Kontakt bleiben: fällig = letzter Kontakt (sonst der älteste Eintrag im Verlauf, also das Anlegen) + Abstand.
  const rhythm = company ? undefined : RHYTHMS.find((r) => r.id === detail.person.rhythm);
  const since = item.lastMs ?? extras?.timeline.at(-1)?.atMs;
  const due = rhythm && since !== undefined ? since + rhythm.days * DAY_MS : undefined;
  // Nächster Termin mit dieser Person bzw. jemandem aus der Firma (aus den verbundenen Kalendern, über die Adresse).
  const addresses = new Set(emails.map((e) => e.toLowerCase()));
  const next = addresses.size ? events.find((e) => e.endMs >= now && e.people?.some((p) => addresses.has(p.email))) : undefined;
  const webLink = company ? (detail.company.domains[0] ? "https://" + detail.company.domains[0] : undefined) : webAddress(detail.person.linkedin);
  const copyLink = async () => setNotice(await copyText(objectLink({ type: detail.kind, id: recordID })) ? "Link copied" : "Couldn’t copy the link.");
  const logContact = () => attempt(async () => {
    await client.customers({ op: "touch", id: recordID });
    setNotice("Contact logged for today");
  });
  const removeRelation = (edgeID: string) => attempt(() => runUndoable(client, { op: "crm", q: { op: "unlink", edgeID } }, "Relationship removed"));
  const mergeNow = () => attempt(async () => {
    if (!mergeFrom) return;
    const name = "domains" in mergeFrom ? companyLabel(mergeFrom) : personLabel(mergeFrom);
    const done = await runUndoable(client, { op: "crm", q: { op: "merge", keepID: recordID, dropID: mergeFrom.id } }, `Merged ${name} into this ${company ? "company" : "person"}`);
    if (!done) setNotice(`${name} isn't in Customers anymore`);
  }).finally(() => setMergeFrom(undefined));

  return (
    <div className="content" data-testid="customer-screen" data-loaded="" data-kind={detail.kind} ref={root}>
      <AreaKeys testID="person-keys" hints={[{ keys: "Esc", label: "back to the list" }, { keys: `1–${tabs.length}`, label: "switch tab" }, { keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "F2", label: "edit name" }, { keys: "E", label: item.archived ? "restore" : "archive" }, { keys: "Backspace", label: "delete" }]} />
      <CustomersSidebar data={data} titles={state.titles} list={company ? "companies" : "people"} onNavigate={onNavigate} />
      <div className="column">
        {recordFailed && <LoadFailure label="this record" retry={reload} />}
        {overviewFailed && <LoadFailure label="Customers" retry={reloadOverview} />}
        <header className="cust-record-head" data-object={detail.kind + ":" + recordID}>
          <Tile name={item.name} fallback={company ? detail.company.domains[0] ?? "" : detail.person.email ?? ""} />
          <div className="cust-record-title">
            <h1 className="t-heading" data-testid="customer-name">{title}</h1>
            {subtitle.length ? <p className="t-desc">{subtitle.map((part, i) => <Fragment key={i}>{i ? " · " : null}{part}</Fragment>)}</p> : null}
            <p className="t-meta">
              {item.archived ? "Archived · " : ""}
              {fromDB ? <span data-testid="customer-source">From <a href={`#page-${recordID}`} onClick={(e) => { e.preventDefault(); onNavigate({ name: "page", id: recordID }); }}>{fromDB}</a> · </span> : null}
              <LastContact lastMs={item.lastMs} company={company} emails={emails} now={now} />
              {next ? <span data-testid="customer-next-event" title={fullDate(next.startMs)}> · Next: {next.title}, {dateLabel(next.startMs, now)}</span> : null}
              {due !== undefined ? <span data-testid="customer-due" title={fullDate(due)}> · Stay in touch: {dueLabel(due, now)}</span> : null}
            </p>
          </div>
        </header>
        <div className="cust-actions" aria-label="Actions" role="group">
          {!company && <AssignSource client={client} source={{ type: "person", id: recordID }} variant="secondary" keys={ACTION_KEYS.assign} />}
          {callNumber ? <BasedButton label="Call" keys="T" ariaLabel={`Call ${title}`} onClick={() => { window.location.href = "tel:" + callNumber; }} /> : null}
          <BasedButton label="Email" disabled={!emails.length} ariaLabel={emails.length ? `Email ${title}` : company ? "Email: add a person with an address first" : "Email: add an address first"}
            keys="M" onClick={() => void writeMailTo(emails, () => onNavigate({ name: "mail" }))} />
          {company || fromDB ? null : <BasedButton label="Log contact" keys="L" ariaLabel="Log contact: you were in touch today" onClick={() => void logContact()} />}
          {fromDB ? null : <BasedMenu label="Add to pipeline" keys="P" items={pipelineItems} />}
          {item.archived && !fromDB ? <BasedButton label="Restore" keys={ACTION_KEYS.done} onClick={() => void archive(false)} /> : null}
          <BasedMenu label="More" variant="ghost" keys={ACTION_KEYS.more} items={[
            ...(aiEnabled() ? [{ label: "Ask Based", description: "What we know and a next step", keys: ACTION_KEYS.ask, onSelect: ask }] : []),
            ...(detail.kind === "person" ? [{ label: "Export vCard", description: "Download contact details as .vcf", onSelect: () => saveFile("contact.vcf", personVCard(detail.person)) }] : []),
            ...(person ? [{ label: "Contact briefing…", description: "History and related records in one place", onSelect: () => setDialog("briefing") }] : []),
            ...(webLink ? [{ label: company ? "Open website" : "Open LinkedIn", description: webLink.replace(/^https?:\/\//, ""), onSelect: () => openWeb(webLink) }] : []),
            { label: "Copy link", description: "For notes, chats and tasks in Based", onSelect: () => void copyLink() },
            { label: "Open as page", description: "All properties, including your own", onSelect: () => onOpenPage(recordID) },
            // Eine Zeile aus der eigenen Personen-Datenbank wird dort archiviert (die Taste E sagt es).
            ...(fromDB ? [] : [item.archived
              ? { label: company ? "Restore company" : "Restore person", description: company ? "Brings back the company and its people" : "Back into the list", keys: ACTION_KEYS.done, onSelect: () => void archive(false) }
              : { label: company ? "Archive company" : "Archive person", description: company ? "Hides the company and its people from the lists" : "Hides the person from the list", keys: ACTION_KEYS.done, onSelect: () => void archive(true) }]),
            {},
            { label: "Delete…", keys: ACTION_KEYS.remove, danger: true, onSelect: () => setConfirm(true) },
          ]} />
        </div>
        {dialog === "pipeline" ? <NewPipelineDialog client={client} tracks={company ? "company" : "contact"} onClose={() => setDialog(undefined)} onDone={(p) => { setDialog(undefined); void addTo(p); }} /> : null}
        <div className="cust-bar">
          <BasedSwitcher label="Show" value={tab} onChange={(v) => setTab(tabs.find((t) => t.id === v)?.id ?? "overview")} items={tabs} testID="customer-tabs" />
        </div>

        {tab === "overview" ? (
          <>
            {detail.kind === "person" && !fromDB && !item.archived && detail.person.email && detail.person.id === recordID ?
              <MeetingTasks key={recordID + detail.person.email} client={client} state={state} personID={recordID} email={detail.person.email} onNavigate={onNavigate} /> : null}
            {extras?.duplicates.length ? (
              <section className="cust-section cust-list" aria-label="Possible duplicates" data-testid="customer-duplicates">
                <h2 className="t-section">Possible duplicates</h2>
                <ul className="group">
                  {extras.duplicates.map((d) => {
                    const label = "domains" in d ? companyLabel(d) : personLabel(d);
                    const hint = "domains" in d ? d.domains[0] : [d.email, d.companyName].filter(Boolean).join(" · ");
                    return (
                      <li key={d.id} className="cust-pair">
                        <RowLink to={{ name: "customer", id: d.id, ...("domains" in d ? { kind: "company" as const } : {}) }} onNavigate={onNavigate} label={label}>
                          <Tile name={d.name} fallback={"domains" in d ? d.domains[0] ?? "" : d.email ?? ""} />
                          <span className="grow cust-text"><strong>{label}</strong><span className="t-desc">{hint || "Same name"}</span></span>
                        </RowLink>
                        <BasedButton label="Merge" ariaLabel={`Merge ${label} into this ${company ? "company" : "person"}`} onClick={() => setMergeFrom(d)} />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
            {detail.kind === "person" && !fromDB ? (
              <section className="cust-section cust-list" aria-label="Relationships" data-testid="customer-relations">
                <div className="cust-section-head">
                  <h2 className="t-section">Relationships</h2>
                  {dialog === "relation" ? null : <BasedButton label="Add relationship" keys={ACTION_KEYS.create} icon={<Icon name="plus" size={16} />} onClick={() => setDialog("relation")} />}
                </div>
                {dialog === "relation" && detail.kind === "person" ? <AddRelationDialog client={client} person={{ id: recordID, name: title }} people={data?.people ?? []} onClose={() => setDialog(undefined)} onDone={(text) => { setDialog(undefined); setNotice(text); reload(); }} /> : null}
                {extras && extras.network.nodes.length > 2 ? <NetworkView network={extras.network} onNavigate={onNavigate} /> : null}
                {extras && extras.network.more > 0 ? <p className="t-desc">{extras.network.more} more people are connected further out. Open a person to see their network.</p> : null}
                {extras?.relations.length ? (
                  <ul className="group">
                    {extras.relations.map((r) => (
                      <li key={r.edgeID} className="cust-pair">
                        <RowLink to={{ name: "customer", id: r.personID }} onNavigate={onNavigate} label={`${r.label} ${r.name}`}>
                          <Tile name={r.name} />
                          <span className="grow cust-text">
                            <strong>{r.name}</strong>
                            <span className="t-desc">{[r.label, r.companyName, r.note].filter(Boolean).join(" · ")}</span>
                          </span>
                        </RowLink>
                        <BasedButton label="Remove" variant="ghost" ariaLabel={`Remove relationship with ${r.name}`} onClick={() => void removeRelation(r.edgeID)} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="t-desc">No relationships yet. Note who {title} knows, reports to or was introduced by, so you and Based see the connection later.</p>}
              </section>
            ) : null}
            <Connected client={client} id={recordID} title={title} />
            {detail.kind === "person" ? <PrivateNote client={client} personID={recordID} name={title} /> : null}
            {fromDB ? null : <section className="cust-section cust-list" aria-label="Pipelines" data-testid="customer-pipelines">
              <h2 className="t-section">Pipelines</h2>
              {detail.entries.length ? (
                <ul className="group">
                  {detail.entries.map((e) => (
                    <li key={e.rowID}>
                      <RowLink to={{ name: "page", id: e.rowID }} onNavigate={onNavigate} label={`${e.pipelineName}: ${e.title || "Untitled"}`}>
                        <span className="tile"><Icon name="board" /></span>
                        <span className="grow cust-text">
                          <strong>{e.pipelineName}{e.title && e.title !== title ? ` · ${e.title}` : ""}</strong>
                          <span className="t-desc">{entryDetail(e) || "No stage yet"}</span>
                        </span>
                      </RowLink>
                    </li>
                  ))}
                </ul>
              ) : <p className="t-desc">Not in a pipeline yet. Use “Add to pipeline” to track {company ? "a deal with this company" : "this person"} through stages.</p>}
            </section>}
            <section className="cust-section" aria-label="Record details" data-testid="customer-details">
              <h2 className="t-section">Record details</h2>
              <div className="cust-form">
                <BasedField label="Name" inputRef={nameField} value={draft.name} onChange={set("name")} onEnter={() => void save()} />
                {company ? (
                  <>
                    <BasedField label="Website" value={draft.domains} onChange={set("domains")} placeholder="acme.com" hint="One or more domains, separated by commas. People with an address there belong to this company."
                      {...(badDomains ? { error: personalDomain ? "Use a company domain or leave this blank." : "Enter a domain like acme.com." } : {})} onEnter={() => void save()} />
                    <BasedTextArea label="Description" value={draft.description} onChange={set("description")} rows={3} />
                  </>
                ) : (
                  <>
                    <BasedField label="Email" type="email" value={draft.email} onChange={set("email")} placeholder="jane@acme.com" {...(badEmail ? { error: "Enter an address like jane@acme.com." } : {})} onEnter={() => void save()} />
                    <BasedField label="Phone" value={draft.phone} onChange={set("phone")} inputMode="tel" placeholder="+43 660 1234567" onEnter={() => void save()} />
                    <BasedField label="LinkedIn" type="url" value={draft.linkedin} onChange={set("linkedin")} placeholder="linkedin.com/in/name" onEnter={() => void save()} />
                    <BasedField label="Company" value={draft.company} onChange={set("company")} placeholder="Name or domain" hint="A company you don't have yet is created. Leave empty for no company." onEnter={() => void save()} />
                    <BasedField label="Job title" value={draft.title} onChange={set("title")} placeholder="Head of Sales" onEnter={() => void save()} />
                    {fromDB ? null : <span className="cust-actions">
                      <BasedPicker label="Stay in touch" options={RHYTHM_OPTIONS} value={detail.person.rhythm ?? NO_RHYTHM} defaultValue={NO_RHYTHM} testID="customer-rhythm"
                        onChange={(v) => void update({ rhythm: v === NO_RHYTHM ? null : v })} />
                      <span className="t-desc">{rhythm ? "Based reminds you under Follow-ups when it's time." : "Pick how often you want to be in touch."}</span>
                    </span>}
                  </>
                )}
                {error ? <p className="t-desc" role="alert">{error}</p> : null}
                {dirty ? (
                  <span className="cust-actions">
                    <BasedButton label="Save changes" keys="Mod+Enter" busy={saving} disabled={badEmail || badDomains} onClick={() => void save()} />
                    <BasedButton label="Discard" variant="ghost" onClick={() => { setDraft(saved); setError(undefined); }} />
                  </span>
                ) : null}
              </div>
            </section>
          </>
        ) : tab === "people" && detail.kind === "company" ? (
          <section className="cust-section cust-list" aria-label="People" data-testid="customer-people">
            <div className="cust-section-head">
              <h2 className="t-section">People</h2>
              {dialog === "contact" ? null : <BasedButton label="Add person" keys={ACTION_KEYS.create} icon={<Icon name="plus" size={16} />} onClick={() => setDialog("contact")} />}
            </div>
            {dialog === "contact" && company ? <NewContactDialog data={data} client={client} company={{ id: recordID, name: title }} onClose={() => setDialog(undefined)} onDone={(r) => { setDialog(undefined); reload(); if (r.existed) onNavigate({ name: "customer", id: r.id }); }} /> : null}
            {detail.people.length ? (
              <ul className="group">
                {detail.people.map((p) => (
                  <li key={p.id}>
                    <RowLink to={{ name: "customer", id: p.id }} onNavigate={onNavigate} label={personLabel(p)}>
                      <Tile name={p.name} fallback={p.email ?? ""} />
                      <span className="grow cust-text">
                        <span className="cust-name"><strong>{personLabel(p)}</strong>{p.archived ? <span className="t-meta cust-flag">Archived</span> : null}</span>
                        {p.email && p.name ? <span className="t-desc">{p.email}</span> : null}
                      </span>
                      {p.lastMs !== undefined ? <time className="t-meta cust-col-time" dateTime={new Date(p.lastMs).toISOString()} title={fullDate(p.lastMs)}>{relativeTime(p.lastMs, now)}</time> : null}
                    </RowLink>
                  </li>
                ))}
              </ul>
            ) : <p className="t-desc">No contacts yet. Add the people you talk to at {title}.</p>}
          </section>
        ) : tab === "timeline" ? (
          <section className="cust-section cust-list" aria-label="Timeline" data-testid="customer-timeline">
            <h2 className="t-section">Timeline</h2>
            <Timeline events={extras?.timeline} emails={emails} name={title} now={now} onNavigate={onNavigate} />
          </section>
        ) : tab === "emails" ? (
          <section className="cust-section cust-list" aria-label="Emails" data-testid="customer-emails">
            <h2 className="t-section">Emails</h2>
            <RecordEmails key={recordID} emails={emails} name={title} now={now} onNavigate={onNavigate} />
          </section>
        ) : tab === "tasks" || tab === "files" ? (
          <section className="cust-section cust-list" aria-label={tab === "tasks" ? "Tasks" : "Files"} data-testid={`customer-${tab}`}>
            <RecordLinked key={recordID + tab} client={client} state={state} id={recordID} name={title} kind={tab} now={now} readOnly={state.status.state === "readonly"} />
          </section>
        ) : tab === "calls" ? (
          <section className="cust-section cust-list" aria-label="Meetings" data-testid="customer-calls">
            <h2 className="t-section">Meetings</h2>
            {!linked ? <p className="t-desc" aria-busy="true">Loading…</p> : linked.length ? (
              <ul className="group">
                {linked.map((c) => (
                  <li key={c.id}>
                    <RowLink to={{ name: "call", id: c.id }} onNavigate={onNavigate} label={c.title}>
                      <span className="tile"><Icon name={c.kind === "voiceNote" ? "mic" : "phone"} /></span>
                      <span className="grow cust-text">
                        <strong>{c.title}</strong>
                        {c.summary ? <span className="t-desc">{c.summary}</span> : null}
                      </span>
                      <span className="t-meta cust-col-time">{[dateLabel(c.atMs, now), durationLabel(c.durationS)].filter(Boolean).join(" · ")}</span>
                    </RowLink>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="cust-empty">
                <p className="t-desc">No meetings linked yet. A recording appears here when one of its speakers or attendees is {company ? "a person at this company" : "this person"}, by name or email address, or when you link it under Connected.</p>
                <BasedButton label="Open Meetings" onClick={() => onNavigate({ name: "meetings" })} />
              </div>
            )}
          </section>
        ) : (
          <section className="cust-section cust-notes" aria-label="Notes" data-testid="customer-notes">
            <h2 className="t-section">Notes</h2>
            <EmbeddedPage client={client} pageID={recordID} editable onOpenPage={onOpenPage} />
          </section>
        )}
      </div>

      {dialog === "briefing" ? <WorkspaceAction job="person_context" id={recordID} client={client} close={() => setDialog(undefined)} /> : null}
      <BasedConfirm open={mergeFrom !== undefined} onClose={() => setMergeFrom(undefined)} title={company ? "Merge these companies?" : "Merge these people?"}
        description={`${title} stays. Details it lacks, notes, links, deals${company ? " and people" : " and relationships"} move over from the other record, which goes to Trash.`} actionLabel="Merge" danger={false} onConfirm={mergeNow} />
      <BasedConfirm open={confirm} onClose={() => setConfirm(false)} title={company ? "Delete this company?" : "Delete this person?"}
        description={company ? `${title} moves to Trash. Its people stay in Customers without a company.` : `${title} moves to Trash. You can restore it from there.`} actionLabel="Delete"
        onConfirm={async () => {
          // Erst wenn das Löschen geklappt hat, gibt es an den Eingaben nichts mehr zu retten.
          try { await runUndoable(client, { op: "crm", q: { op: "remove", id: recordID } }, `${title} moved to Trash`); }
          catch (e) { setConfirm(false); setNotice(`${title} could not be deleted. ${message(e)}`); return; }
          flushSync(() => { setDraft(saved); setConfirm(false); });
          onNavigate({ name: "customers", view: company ? "companies" : "people" });
        }} />
      <BasedToast open={notice !== undefined} onClose={() => setNotice(undefined)} testID="customer-notice">{notice}</BasedToast>
    </div>
  );
}

/** Neuer Stand unter einem Entwurf: was darin geändert ist, bleibt; was noch wie `prev` dasteht, folgt `next`. */
export function rebase<T extends { [K in keyof T]: string }>(draft: T, prev: T, next: T): T {
  const out = { ...draft };
  for (const k of Object.keys(next) as (keyof T)[]) if (draft[k].trim() === prev[k].trim()) out[k] = next[k];
  return out;
}

function dirtyAgainst(draft: Draft, prev: RecordDetail | undefined): boolean {
  if (!prev) return false;
  const saved = draftOf(prev);
  return (Object.keys(saved) as (keyof Draft)[]).some((k) => saved[k].trim() !== draft[k].trim());
}
