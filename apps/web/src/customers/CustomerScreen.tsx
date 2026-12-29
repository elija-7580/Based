// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Customers“: eine Firma oder Person ist eine Seite in einer Spalte (28.12.2026, Elija: „people usw sollen alle
// so wie Seiten aufgebaut sein“; docs/design/elements.md, „Eigenschaften einer Seite“). Oben der Name, darunter die
// Eigenschaften, beides zum Ändern an der Stelle, dann der Text der Seite (der Inhalt der Datenbank-Zeile, also
// gewöhnliche Based-Blöcke) und darunter, was dazugehört: Personen, Aufgaben, Mails, Dateien, Aufnahmen, Beziehungen,
// Pipelines, Verbundenes, die private Notiz und der Verlauf. Ein leerer Abschnitt fehlt oder zeigt nur seine Aktion.
import { objectLink } from "@based/core";
import { AssignSource } from "../components/AssignSource.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { personVCard } from "@based/brain/crm";
import { saveFile } from "./download.js";
import { WorkspaceAction } from "../components/WorkspaceAction.js";
import { guarded } from "../shell/ViewBoundary.js";
import { LoadFailure } from "../shell/useSnapshot.js";
import { RHYTHMS } from "@based/brain/crm/types";
import { BasedButton, BasedConfirm, BasedEditableText, BasedInlineName, BasedMenu, BasedPropertyRow, BasedToast, type BasedMenuItem } from "@based/ui/astryx";
import { flushSync } from "react-dom";
import { namedView, useViewDetail } from "../chat/viewContext.js";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDetailKeys, useListKeys } from "../shell/areaKeys.js";
import { useScreenKeys } from "../shell/screenKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { copyText } from "../shell/copyText.js";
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
import { amount, dateLabel, dialNumber, dueLabel, durationLabel, fullDate, matchCalls, relativeTime } from "./model.js";
import { CustomersSidebar } from "./CustomersSidebar.js";
import { AddRelationDialog, NewContactDialog, NewPipelineDialog, RowLink, Tile, companyCalled, companyLabel, message, personLabel, useCalendarEvents, useOverview } from "./parts.js";
import { NetworkView } from "./Network.js";
import { RecordEmails } from "./RecordEmails.js";
import { RecordLinked } from "./RecordLinked.js";
import { webAddress } from "./model.js";
import { openWeb } from "./openWeb.js";
import { PrivateNote } from "./PrivateNote.js";
import { LastContact, Timeline } from "./Timeline.js";
import { MeetingTasks } from "./MeetingTasks.js";
import "./customers.css";

const DAY_MS = 86_400_000;
type Field = "name" | "domains" | "description" | "email" | "phone" | "linkedin" | "company" | "title";
/** Was ein eigener Abschnitt der Seite schon zeigt, steht nicht noch einmal unter „Connected“. */
const SHOWN: ReadonlySet<string> = new Set(["task", "file", "folder"]);

/** So lange hält eine Seite, die an einem Abschnitt geöffnet wurde, ihn oben, während darüber noch geladen wird. */
const FOLLOW_MS = 3_000;
const MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

const entryDetail = (e: PipelineEntry) => [e.stage, e.outcome, e.revenue !== undefined ? amount(e.revenue) : undefined].filter(Boolean).join(" · ");

export const CustomerScreen = guarded("CustomerScreen", CustomerScreenContent);
function CustomerScreenContent({ client, state, recordID, tabID, onSettle, onNavigate, onOpenPage }: { client: StoreClient; state: ShellState; recordID: string; /** Abschnitt aus der Adresse: die Seite öffnet dort, „Zurück“ landet wieder an ihm. */ tabID?: CustomerTab | undefined; onSettle?: (r: Route) => void; onNavigate: Navigate; onOpenPage: (id: string) => void }) {
  const { data, failed: overviewFailed, reload: reloadOverview } = useOverview(client, state);
  const [recordFailed, setRecordFailed] = useState(false);
  const [detail, setDetail] = useState<RecordDetail | null>();
  const openName = detail ? (detail.kind === "company" ? companyLabel(detail.company) : personLabel(detail.person)) : undefined;
  useViewDetail("customer", openName ? `customer:${recordID}` : undefined, namedView(detail?.kind === "company" ? "Company" : "Person", openName),
    `The user has the ${detail?.kind === "company" ? "company" : "person"} ${namedView("", openName).trim()} open (id: ${recordID}). Read it with crm_get.`);
  const [tick, setTick] = useState(0);
  const revision = useObjectRevision(client);
  const [edit, setEdit] = useState<Field>();
  const [notice, setNotice] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [dialog, setDialog] = useState<"contact" | "pipeline" | "relation" | "briefing">();
  const [extras, setExtras] = useState<RecordExtras>();
  const [mergeFrom, setMergeFrom] = useState<PersonItem | CompanyItem>();
  const [extrasFailed, setExtrasFailed] = useState(false);
  const [calls, setCalls] = useState<CallListItem[]>();
  const [callsFailed, setCallsFailed] = useState(false);
  const writable = state.status?.state !== "readonly";
  const now = useNow(60_000);
  const events = useCalendarEvents();

  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    setRecordFailed(false);
    client.customers<RecordDetail | null>({ op: "record", id: recordID }).then((d) => { if (live) setDetail(d); }, () => { if (live) setRecordFailed(true); });
    client.customers<RecordExtras>({ op: "extras", id: recordID }).then((x) => { if (live) { setExtras(x); setExtrasFailed(false); } }, () => { if (live) setExtrasFailed(true); });
    return () => { live = false; };
  }, [client, recordID, state.ready, state.titles, revision, tick]);

  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.calls<CallListItem[]>({ op: "list" }).then((c) => { if (live) { setCalls(c); setCallsFailed(false); } }, () => { if (live) setCallsFailed(true); });
    return () => { live = false; };
  }, [client, state.ready, state.titles, revision, tick]);

  const reload = () => { setTick((n) => n + 1); reloadOverview(); };
  // Scheitert eine Aktion (schreibgeschützt, Speicher voll), sagt es der Hinweis; vorher geschah still nichts.
  const attempt = async (action: () => Promise<unknown>) => {
    try { await action(); reload(); } catch (e) { setNotice(message(e)); }
  };
  /** Speichert eine Eigenschaft und übernimmt den neuen Stand, bevor das Feld zugeht: sonst stünde kurz der alte Wert da. */
  const change = async (patch: RecordPatch) => {
    await client.customers({ op: "update", id: recordID, patch });
    const next = await client.customers<RecordDetail | null>({ op: "record", id: recordID });
    if (next) setDetail(next);
    reload();
  };

  const people: PersonItem[] = useMemo(() => (detail?.kind === "company" ? detail.people : detail?.kind === "person" ? [detail.person] : []), [detail]);
  const linked = useMemo(() => {
    if (!calls) return undefined;
    // Auch von Hand verbundene („Connected“): die kennt der Verlauf
    const found = new Set(matchCalls(calls, people.filter((p) => !p.archived || detail?.kind === "person")).map((c) => c.id));
    for (const e of extras?.timeline ?? []) if (e.target?.kind === "call") found.add(e.target.id);
    return calls.filter((c) => found.has(c.id)).sort((a, b) => b.atMs - a.atMs);
  }, [calls, people, detail, extras]);

  const linkedCalls = useMemo(() => new Set(linked?.map((c) => c.id)), [linked]);

  // Tastatur: Esc führt zurück zur Liste.
  const person = detail?.kind === "person";
  // Etappe 4b: Zeile deiner eigenen Personen-Datenbank – Deals, Beziehungen und „In Kontakt bleiben“ gehören zur CRM-Liste
  const fromDB = detail?.kind === "person" ? detail.person.source : undefined;
  const goBack = useCallback(() => onNavigate({ name: "customers", view: person ? "people" : "companies" }, { up: true }), [onNavigate, person]);
  useDetailKeys(goBack);
  const askRef = useRef(() => {}); // „Ask Based“ steht im Menü „More“, die Taste I wirkt auch ohne das Menü
  // Die Kappen an den Knöpfen sind die Tasten (shell/screenKeys.ts); J/K gehen durch die Zeilen aller Abschnitte, die
  // Ziffern springen zum so vielten Abschnitt.
  const root = useRef<HTMLDivElement>(null);
  useListKeys(root, "ul.group a.row", true);
  const loaded = !!detail;
  const follow = useRef<() => void>(undefined);
  /** Zum Abschnitt rollen. Was darüber noch lädt, schiebt ihn weiter: bis zur ersten eigenen Bewegung bleibt er oben. */
  const showSection = useCallback((find: () => HTMLElement | null | undefined) => {
    follow.current?.();
    const column = root.current?.querySelector(".column");
    if (!column) return;
    const go = () => find()?.scrollIntoView({ block: "start" });
    const seen = new ResizeObserver(go);
    const stop = () => {
      seen.disconnect();
      clearTimeout(timer);
      for (const name of MOVES) window.removeEventListener(name, stop, true);
    };
    const timer = setTimeout(stop, FOLLOW_MS);
    for (const name of MOVES) window.addEventListener(name, stop, true);
    follow.current = stop;
    go();
    seen.observe(column);
  }, []);
  useEffect(() => () => follow.current?.(), []);
  const opened = useRef<string>(undefined);
  // Vor dem Zeichnen, auch wenn React die Seite nur ausgeblendet hatte (der nächste Bereich lud noch): sie rollt dabei nach oben.
  useLayoutEffect(() => () => { opened.current = undefined; }, []);
  useLayoutEffect(() => {
    if (!loaded || !tabID || opened.current === tabID) return;
    opened.current = tabID;
    showSection(() => root.current?.querySelector<HTMLElement>(`[data-part="${tabID}"]`));
  }, [loaded, tabID, showSection]);
  /** Wer aus einem Abschnitt etwas öffnet, kommt mit „Zurück“ wieder dort an. */
  const remember = (part: CustomerTab) => {
    if (opened.current === part) return;
    opened.current = part;
    onSettle?.({ name: "customer", id: recordID, ...(detail?.kind === "company" ? { kind: "company" as const } : {}), tab: part });
  };
  /** Der n-te Abschnitt; 9 ist immer der letzte (wie bei Tabs im Browser). */
  const jump = (n: number) => showSection(() => [...root.current?.querySelectorAll<HTMLElement>("[data-part]") ?? []].at(n === 9 ? -1 : n - 1));
  useScreenKeys(root, detail ? {
    ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [String(i + 1), () => jump(i + 1)])),
    [ACTION_KEYS.done]: () => void archive(!(detail.kind === "company" ? detail.company : detail.person).archived),
    ...(writable ? { [ACTION_KEYS.edit]: () => { setEdit("name"); root.current?.querySelector("header")?.scrollIntoView({ block: "nearest" }); } } : {}),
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

  if (detail == null) {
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

  /** Firma über Name oder Domain: eine bekannte wird verbunden, eine unbekannte angelegt, leer löst die Verbindung. */
  const setCompany = async (q: string) => {
    if (!q) return change({ companyID: null });
    // Ohne die Liste sähe jede bekannte Firma neu aus und würde ein zweites Mal angelegt (E8-004).
    if (!data) throw new Error("Your companies are still loading. Try again in a moment.");
    const domain = /[./]/.test(q) && !q.includes(" ") ? normalizeDomain(q) : undefined;
    return change({ companyID: companyCalled(data.companies, q)?.id ?? (await client.customers<Created>({ op: "createCompany", ...(domain ? { domain: q } : { name: q }) })).id });
  };
  const setDomains = (text: string) => {
    // Adressen wie gmail.com gehören keiner Firma; die Datenschicht lässt sie weg – das sagt schon das Feld.
    const typed = parseDomains(text);
    if (typed.some((d) => isPersonalDomain(d))) throw new Error("Use a company domain or leave this blank.");
    if (text && !typed.length) throw new Error("Enter a domain like acme.com.");
    return change({ domains: text });
  };
  const setEmail = (text: string) => {
    if (text && !normalizeEmail(text)) throw new Error("Enter an address like jane@acme.com.");
    return change({ email: text });
  };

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
  const callNumber = company ? "" : dialNumber(detail.person.phone ?? "");
  // In Kontakt bleiben: fällig = letzter Kontakt (sonst der älteste Eintrag im Verlauf, also das Anlegen) + Abstand.
  const rhythm = company ? undefined : RHYTHMS.find((r) => r.id === detail.person.rhythm);
  const since = item.lastMs ?? extras?.timeline.at(-1)?.atMs;
  const due = rhythm && since !== undefined ? since + rhythm.days * DAY_MS : undefined;
  // Nächster Termin mit dieser Person bzw. jemandem aus der Firma (aus den verbundenen Kalendern, über die Adresse).
  const addresses = new Set(emails.map((e) => e.toLowerCase()));
  const next = addresses.size ? events.find((e) => e.endMs >= now && e.people?.some((p) => addresses.has(p.email))) : undefined;
  const webLink = company ? (detail.company.domains[0] ? "https://" + detail.company.domains[0] : undefined) : webAddress(detail.person.linkedin);
  const openLink = webLink ? <BasedButton label="Open" variant="ghost" ariaLabel={company ? "Open website" : "Open LinkedIn"} onClick={() => openWeb(webLink)} /> : null;
  const copyLink = async () => setNotice(await copyText(objectLink({ type: detail.kind, id: recordID })) ? "Link copied" : "Couldn’t copy the link.");
  /** Eine Eigenschaft: anklicken und schreiben. `after`: was man mit dem Wert tut (öffnen). */
  const property = (id: Exclude<Field, "name">, label: string, value: string | undefined, save: (text: string) => unknown, more: { empty: string; placeholder?: string; inputMode?: "tel" | "email" | "url"; multiline?: boolean; after?: ReactNode }) => (
    <BasedPropertyRow label={label} testID={"customer-" + id}>
      {edit === id
        ? <BasedInlineName label={label} value={value ?? ""} allowEmpty saveOnUnmount onSave={save} onClose={() => setEdit((cur) => (cur === id ? undefined : cur))}
            {...(more.placeholder ? { placeholder: more.placeholder } : {})} {...(more.inputMode ? { inputMode: more.inputMode } : {})} {...(more.multiline ? { multiline: true } : {})} />
        : <><BasedEditableText label={label} value={value ?? ""} empty={writable ? more.empty : "None"} onEdit={writable ? () => setEdit(id) : undefined} />{value ? more.after : null}</>}
    </BasedPropertyRow>
  );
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
      <AreaKeys testID="person-keys" hints={[{ keys: "Esc", label: "back to the list" }, { keys: "1–9", label: "go to section" }, { keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "F2", label: "edit name" }, { keys: "E", label: item.archived ? "restore" : "archive" }, { keys: "Backspace", label: "delete" }]} />
      <CustomersSidebar data={data} titles={state.titles} list={company ? "companies" : "people"} onNavigate={onNavigate} />
      <div className="column cust-page">
        {recordFailed && <LoadFailure label="this record" retry={reload} />}
        {overviewFailed && <LoadFailure label="Customers" retry={reloadOverview} />}
        <header className="cust-record-head" data-object={detail.kind + ":" + recordID}>
          <Tile name={item.name} fallback={company ? detail.company.domains[0] ?? "" : detail.person.email ?? ""} />
          {edit === "name"
            ? <BasedInlineName label="Name" value={item.name} allowEmpty={title !== item.name} saveOnUnmount testID="customer-name-field" onClose={() => setEdit((cur) => (cur === "name" ? undefined : cur))} onSave={(name) => change({ name })} />
            : <h1 data-testid="customer-name"><BasedEditableText label="Name" value={title} onEdit={writable ? () => setEdit("name") : undefined} /></h1>}
        </header>
        <div className="cust-actions" aria-label="Actions" role="group">
          {!company && <AssignSource client={client} source={{ type: "person", id: recordID }} variant="secondary" keys={ACTION_KEYS.assign} />}
          {callNumber ? <BasedButton label="Call" keys="T" ariaLabel={`Call ${title}`} onClick={() => { window.location.href = "tel:" + callNumber; }} /> : null}
          <BasedButton label="Email" disabled={!emails.length} ariaLabel={emails.length ? `Email ${title}` : company ? "Email: add a person with an address first" : "Email: add an address first"}
            keys="M" onClick={() => void writeMailTo(emails, () => onNavigate({ name: "mail" }))} />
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
        <section className="cust-props" aria-label="Properties" data-testid="customer-details">
          {item.archived ? <BasedPropertyRow label="Status"><span>Archived</span></BasedPropertyRow> : null}
          {detail.kind === "company" ? (
            <>
              {property("domains", "Website", detail.company.domains.join(", "), setDomains, { empty: "Add a website", placeholder: "acme.com, acme.io", inputMode: "url", after: openLink })}
              {property("description", "Description", detail.company.description, (description) => change({ description }), { empty: "Add a description", multiline: true })}
            </>
          ) : (
            <>
              {property("title", "Job title", detail.person.title, (text) => change({ title: text }), { empty: "Add a job title", placeholder: "Head of Sales" })}
              {property("company", "Company", detail.person.companyName, setCompany, { empty: "Add a company", placeholder: "Name or domain",
                after: detail.person.companyID ? <BasedButton label="Open" variant="ghost" ariaLabel={`Open ${detail.person.companyName}`} onClick={() => onNavigate({ name: "customer", id: detail.person.companyID!, kind: "company" })} /> : null })}
              {property("email", "Email", detail.person.email, setEmail, { empty: "Add an email address", placeholder: "jane@acme.com", inputMode: "email" })}
              {property("phone", "Phone", detail.person.phone, (phone) => change({ phone }), { empty: "Add a phone number", placeholder: "+43 660 1234567", inputMode: "tel" })}
              {detail.person.linkedin || edit === "linkedin" ? property("linkedin", "LinkedIn", detail.person.linkedin?.replace(/^https?:\/\/(www\.)?/, ""), (linkedin) => change({ linkedin }), { empty: "Add a profile", placeholder: "linkedin.com/in/name", inputMode: "url", after: openLink }) : null}
              {fromDB ? null : <BasedPropertyRow label="Stay in touch" testID="customer-rhythm">
                {writable ? <BasedMenu label={rhythm?.name ?? "Off"} variant="ghost" items={[{ id: null, name: "Off" }, ...RHYTHMS].map((x) => ({ label: x.name, selected: x.id === (rhythm?.id ?? null), onSelect: () => void attempt(() => change({ rhythm: x.id })) }))} /> : <span>{rhythm?.name ?? "Off"}</span>}
                {due !== undefined ? <span className="cust-aside" data-testid="customer-due" title={fullDate(due)}>{dueLabel(due, now)}</span> : null}
              </BasedPropertyRow>}
            </>
          )}
          <BasedPropertyRow label="Last contact" testID="customer-last">
            <LastContact lastMs={item.lastMs} emails={emails} now={now} />
            {company || fromDB || !writable ? null : <BasedButton label="Log contact" variant="ghost" keys="L" ariaLabel="Log contact: you were in touch today" onClick={() => void logContact()} />}
          </BasedPropertyRow>
          {next ? <BasedPropertyRow label="Next event" testID="customer-next-event"><span title={fullDate(next.startMs)}>{next.title}, {dateLabel(next.startMs, now)}</span></BasedPropertyRow> : null}
          {fromDB ? <BasedPropertyRow label="Database" testID="customer-source"><a href={`#page-${recordID}`} onClick={(e) => { e.preventDefault(); onNavigate({ name: "page", id: recordID }); }}>{fromDB}</a></BasedPropertyRow> : null}
        </section>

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
        <section className="cust-section cust-notes" aria-label="Notes" data-testid="customer-notes" data-part="notes" onClickCapture={() => remember("notes")}>
          <EmbeddedPage client={client} pageID={recordID} editable={writable} onOpenPage={onOpenPage} />
        </section>
        {detail.kind === "company" ? (
          <section className="cust-section cust-list" aria-label="People" data-testid="customer-people" data-part="people" onClickCapture={() => remember("people")}>
            <div className="cust-section-head">
              <h2 className="t-section">People</h2>
              {dialog === "contact" ? null : <BasedButton label="Add person" variant="ghost" keys={ACTION_KEYS.create} icon={<Icon name="plus" size={16} />} onClick={() => setDialog("contact")} />}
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
            ) : null}
          </section>
        ) : null}
        {detail.kind === "person" && !fromDB && !item.archived && detail.person.email && detail.person.id === recordID ?
          <MeetingTasks key={recordID + detail.person.email} client={client} state={state} personID={recordID} email={detail.person.email} onNavigate={onNavigate} /> : null}
        <RecordLinked key={recordID + "tasks"} client={client} state={state} id={recordID} name={title} kind="tasks" now={now} max={8} readOnly={!writable} keyed={!company} onUse={() => remember("tasks")} />
        <RecordEmails key={recordID + "emails"} emails={emails} now={now} max={5} onNavigate={onNavigate} onUse={() => remember("emails")} />
        {linked?.length || callsFailed ? (
          <section className="cust-section cust-list" aria-label="Meetings" data-testid="customer-calls" data-part="calls" onClickCapture={() => remember("calls")}>
            <h2 className="t-section">Meetings</h2>
            {callsFailed ? <LoadFailure label="your meetings" retry={reload} /> : null}
            <ul className="group">
              {linked?.map((c) => (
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
          </section>
        ) : null}
        <RecordLinked key={recordID + "files"} client={client} state={state} id={recordID} name={title} kind="files" now={now} max={8} readOnly={!writable} onUse={() => remember("files")} />
        {detail.kind === "person" && !fromDB ? (
          <section className="cust-section cust-list" aria-label="Relationships" data-testid="customer-relations" data-part="relations">
            <div className="cust-section-head">
              <h2 className="t-section">Relationships</h2>
              {dialog === "relation" ? null : <BasedButton label="Add relationship" variant="ghost" icon={<Icon name="plus" size={16} />} onClick={() => setDialog("relation")} />}
            </div>
            {dialog === "relation" && detail.kind === "person" ? <AddRelationDialog client={client} person={{ id: recordID, name: title }} people={data?.people} onClose={() => setDialog(undefined)} onDone={(text) => { setDialog(undefined); setNotice(text); reload(); }} /> : null}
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
            ) : extrasFailed ? <LoadFailure label="relationships" retry={reload} /> : null}
            {extras && extras.network.nodes.length > 2 ? <NetworkView network={extras.network} onNavigate={onNavigate} /> : null}
            {extras && extras.network.more > 0 ? <p className="t-desc">{extras.network.more} more people are connected further out. Open a person to see their network.</p> : null}
          </section>
        ) : null}
        {detail.entries.length ? <section className="cust-section cust-list" aria-label="Pipelines" data-testid="customer-pipelines" data-part="pipelines">
          <h2 className="t-section">Pipelines</h2>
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
        </section> : null}
        <div data-part="connected">
          <Connected client={client} id={recordID} title={title} empty="" readOnly={!writable}
            hide={(c) => SHOWN.has(c.type) || linkedCalls.has(c.id) || people.some((p) => p.id === c.id || p.companyID === c.id) || !!extras?.relations.some((x) => x.personID === c.id)} />
        </div>
        {detail.kind === "person" ? <PrivateNote client={client} personID={recordID} name={title} /> : null}
        <section className="cust-section cust-list" aria-label="Timeline" data-testid="customer-timeline" data-part="timeline" onClickCapture={() => remember("timeline")}>
          <h2 className="t-section">Timeline</h2>
          {extrasFailed ? <LoadFailure label={extras ? "the latest entries" : "calls, deals and relationships"} retry={reload} /> : null}
          <Timeline events={extras?.timeline ?? (extrasFailed ? [] : undefined)} emails={emails} name={title} now={now} max={8} onNavigate={onNavigate} />
        </section>
      </div>

      {dialog === "briefing" ? <WorkspaceAction job="person_context" id={recordID} client={client} close={() => setDialog(undefined)} /> : null}
      <BasedConfirm open={mergeFrom !== undefined} onClose={() => setMergeFrom(undefined)} title={company ? "Merge these companies?" : "Merge these people?"}
        description={`${title} stays. Details it lacks, notes, links, deals${company ? " and people" : " and relationships"} move over from the other record, which goes to Trash.`} actionLabel="Merge" danger={false} onConfirm={mergeNow} />
      <BasedConfirm open={confirm} onClose={() => setConfirm(false)} title={company ? "Delete this company?" : "Delete this person?"}
        description={company ? `${title} moves to Trash. Its people stay in Customers without a company.` : `${title} moves to Trash. You can restore it from there.`} actionLabel="Delete"
        onConfirm={async () => {
          try { await runUndoable(client, { op: "crm", q: { op: "remove", id: recordID } }, `${title} moved to Trash`); }
          catch (e) { setConfirm(false); setNotice(`${title} could not be deleted. ${message(e)}`); return; }
          flushSync(() => setConfirm(false));
          onNavigate({ name: "customers", view: company ? "companies" : "people" });
        }} />
      <BasedToast open={notice !== undefined} onClose={() => setNotice(undefined)} testID="customer-notice">{notice}</BasedToast>
    </div>
  );
}
