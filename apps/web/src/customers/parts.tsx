// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers: was Liste und Seite einer Firma oder Person gemeinsam brauchen – Daten laden, Zeilen, Formulare zum Anlegen.
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedCheck, BasedField, BasedInlineForm, BasedPicker } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import { calendarStore } from "../calendar/store.js";
import { routeToHash, type Route } from "../shell/router.js";
import { keepSame } from "../shell/shellState.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { RHYTHMS, RELATION_CHOICES } from "@based/brain/crm/types";
import type { AddEntryResult, CompanyItem, Created, CustomersOverview, Encounter, LinkResult, PersonItem, PipelineInfo, Tracks } from "../worker/customers.js";
import { companyNameFromDomain, domainOfEmail, isCompanyDomain, isPersonalDomain, normalizeDomain, normalizeEmail, personNameFromEmail } from "./domains.js";
import { initial } from "./model.js";

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Firmen, Personen und Pipelines; lädt neu, wenn sich Titel im Workspace ändern oder nach `reload()`. */
type Overview = CustomersOverview & { grouping?: { pipelineID: string; assignments: (readonly [string, readonly string[]])[] } };
export function useOverview(client: StoreClient, state: ShellState, pipelineID?: string): { data: Overview | undefined; failed: boolean; reload: () => void } {
  const [data, setData] = useState<Overview>();
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const revision = useObjectRevision(client);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    setFailed(false);
    client.customers<Overview>(pipelineID ? { op: "companyStages", pipelineID } : { op: "overview" }).then((d) => { if (live) setData(keepSame(d)); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, state.ready, state.titles, revision, tick, pipelineID]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, failed, reload };
}

/** Termine der verbundenen Kalender (das Fenster der Agenda), frisch gehalten wie im Bereich Calendar. */
export function useCalendarEvents() {
  const store = calendarStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => { void store.refresh(); }, [store]);
  return s.events;
}

/** Teilnehmer der Termine als Begegnungen (für Vorschläge neuer Kontakte). */
export function useEncounters(): Encounter[] {
  const events = useCalendarEvents();
  return useMemo(() => events.flatMap((e) => (e.people ?? []).map((p) => ({ email: p.email, ...(p.name ? { name: p.name } : {}), title: e.title, atMs: e.startMs, source: { kind: "calendar" as const, id: e.id } }))), [events]);
}

/** Zeile als Link: Klick navigiert in der App, ⌘-/Strg-Klick und Mittelklick bleiben beim Browser. */
export function RowLink({ to, onNavigate, label, children, id, onRange }: { to: Route; onNavigate: (r: Route) => void; label: string; children: ReactNode; /** ⇧-Klick wählt bis zu dieser Zeile. */ onRange?: (() => void) | undefined; /** Datensatz der Zeile, für Tasten auf der gewählten Zeile. */ id?: string }) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    if (onRange && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.button === 0) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      return onRange();
    }
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(to);
  };
  return <a className="row" href={"#" + routeToHash(to)} aria-label={label} data-record={id} onClick={click}>{children}</a>;
}

export function Tile({ name, fallback }: { name: string; fallback?: string }) {
  return <span className="tile cust-tile" aria-hidden="true">{initial(name, fallback)}</span>;
}

export const companyLabel = (c: Pick<CompanyItem, "name" | "domains">) => c.name || c.domains[0] || "Untitled";
export const personLabel = (p: Pick<PersonItem, "name" | "email">) => p.name || p.email || "Untitled";

/** Mit dem, was Gleichnamige unterscheidet: Domain bzw. Adresse, sonst Telefon oder Firma. */
export const exactLabel = (r: CompanyItem | PersonItem) => {
  const name = "domains" in r ? companyLabel(r) : personLabel(r);
  const more = "domains" in r ? r.domains[0] : r.email || r.phone || r.companyName;
  return more && more !== name ? `${name} (${more})` : name;
};
/** Der gewählte Treffer: das Unterscheidende nur, wenn es Gleichnamige gibt. */
const chosenLabel = (r: CompanyItem | PersonItem, matches: readonly unknown[]) => (matches.length > 1 ? exactLabel(r) : "domains" in r ? companyLabel(r) : personLabel(r));

/**
 * Wen das Getippte meint. Adresse oder Domain ist eindeutig, ein Name nicht: heißen mehrere so, wählt man aus –
 * sonst landete der Vorgang still beim Ersten der Liste.
 */
export function matchesOf<T extends CompanyItem | PersonItem>(items: readonly T[], text: string): T[] {
  const low = text.trim().toLowerCase();
  if (!low) return [];
  const domain = /[./@]/.test(low) ? normalizeDomain(low) : undefined, email = normalizeEmail(low);
  const exact = items.find((r) => !r.archived && ("domains" in r ? domain !== undefined && r.domains.includes(domain) : email !== undefined && r.email === email));
  return exact ? [exact] : items.filter((r) => !r.archived && r.name.toLowerCase() === low);
}

/** Zeilen der eigenen Personen-Datenbank stehen nicht in Customers: Pipelines und Beziehungen kennen sie nicht (C08-7). */
const fromElsewhere = (r: CompanyItem | PersonItem | undefined) =>
  r && "source" in r && r.source ? `${personLabel(r as PersonItem)} comes from your own database “${r.source}”. Add them to Customers first.` : undefined;

/**
 * Wen das Getippte meint, samt der Wahl unter Gleichnamigen. Die Wahl gilt der Person, nicht der Stelle in der Liste: heißt sie
 * inzwischen anders, bleibt sie gemeint. Ist sie weg, wird neu gefragt statt eine Neue anzulegen (Astra Runde 2, E8-002).
 */
export function useMatch<T extends CompanyItem | PersonItem>(items: readonly T[], q: string) {
  const [picked, setPicked] = useState({ q: "", id: "" });
  const matches = useMemo(() => matchesOf(items, q), [items, q]);
  const chosen = picked.q === q ? picked.id : "";
  const kept = chosen ? items.find((r) => r.id === chosen && !r.archived) : undefined;
  const match = kept ?? (matches.length === 1 && !chosen ? matches[0] : undefined);
  const gone = !!chosen && !kept;
  return { match, gone, matches: kept && !matches.includes(kept) ? [kept, ...matches] : matches, chosen: kept ? chosen : "", choose: (id: string) => setPicked({ q, id }), unclear: !match && (matches.length > 1 || gone) };
}

/** Firma zu einem Namen oder einer Domain, notfalls eine archivierte; Gleichnamige müssen über ihre Domain gemeint sein. */
export function companyCalled(companies: readonly CompanyItem[], q: string): CompanyItem | undefined {
  const low = q.trim().toLowerCase(), domain = /[./]/.test(low) && !low.includes(" ") ? normalizeDomain(low) : undefined;
  const active = matchesOf(companies, q);
  const own = domain === undefined ? undefined : companies.find((c) => c.domains.includes(domain));
  const hits = active.length ? active : own ? [own] : companies.filter((c) => c.name.toLowerCase() === low);
  if (hits.length > 1) throw new Error(`${hits.length} companies are called “${q}”. Enter the domain of the one you mean${hits.some((c) => c.domains[0]) ? `, like ${hits.find((c) => c.domains[0])!.domains[0]}` : ""}.`);
  return hits[0];
}

/** Auswahl bei mehreren Treffern; ohne Wahl wird nichts gespeichert. */
function SameName({ matches, value, onChange, noun }: { matches: readonly (CompanyItem | PersonItem)[]; value: string; onChange: (id: string) => void; noun: string }) {
  return <BasedPicker label={`Which ${noun}`} testID="customers-same-name" value={value} onChange={onChange}
    options={[{ id: "", label: "Choose…" }, ...matches.map((r) => ({ id: r.id, label: exactLabel(r) }))]} />;
}

// MARK: Formulare

interface DialogProps { client: StoreClient; onClose: () => void; data?: CustomersOverview | undefined }

/** Felder auf der Seite, anstelle der Liste oder unter dem Kopf (elements.md, „Fenster nur im Notfall“; 25.12.2026, vorher ein Seitenblatt). */
function RecordForm({ title, subtitle, onClose, testID, busy, children, actions, onSubmit }: {
  title: string; subtitle?: string; onClose: () => void; onSubmit: () => void; testID: string; busy: boolean; children: ReactNode; actions: ReactNode;
}) {
  return (
    <BasedInlineForm title={title} {...(subtitle ? { subtitle } : {})} onClose={onClose} busy={busy} onSubmit={onSubmit} testID={testID} actions={actions}>
      {children}
    </BasedInlineForm>
  );
}

export const NewCompanyDialog = guarded("NewCompanyDialog", NewCompanyDialogContent);
function NewCompanyDialogContent({ client, onClose, onDone, data }: DialogProps & { onDone: (r: Created) => void }) {
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const normalized = normalizeDomain(domain);
  const personal = normalized && isPersonalDomain(normalized);
  const badDomain = domain.trim() !== "" && (!normalized || personal);
  const existing = normalized && data?.companies.find(c => c.domains.includes(normalized));
  const suggestion = normalized && !badDomain ? companyNameFromDomain(normalized) : "";
  const ok = (name.trim() !== "" || domain.trim() !== "") && !badDomain;
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      onDone(await client.customers<Created>({ op: "createCompany", name, domain }));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <RecordForm onClose={onClose} onSubmit={() => void save()} title="New company" busy={busy} testID="customers-new-company"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label={existing ? "Open company" : "Create company"} variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <>
        <BasedField label="Company name" placeholder={suggestion || "Acme"} value={name} onChange={setName} autoFocus onEnter={() => void save()} />
        <BasedField label="Domain" value={domain} onChange={setDomain} placeholder="acme.com" hint={existing ? `Already in Companies as ${companyLabel(existing)}. No duplicate will be created.`
            : suggestion ? `Save ${name.trim() || suggestion} with domain ${normalized}.` : "Optional. A work domain links new people automatically."}
          {...(badDomain ? { error: personal ? "Use a company domain or leave this blank." : "Enter a domain like acme.com." } : {})} onEnter={() => void save()} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </>
    </RecordForm>
  );
}

export const NewContactDialog = guarded("NewContactDialog", NewContactDialogContent);
function NewContactDialogContent({ client, onClose, onDone, company, data, suggestion }: DialogProps & { suggestion?: { name: string; email: string; context: string }; onDone: (r: Created) => void; company?: { id: string; name: string } }) {
  const [name, setName] = useState(suggestion?.name ?? "");
  const [email, setEmail] = useState(suggestion?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [linkCompany, setLinkCompany] = useState(!suggestion);
  const [rhythm, setRhythm] = useState("");
  const normalized = normalizeEmail(email);
  const existing = normalized && data?.people.find(p => p.email?.toLowerCase() === normalized);
  const domain = normalized && domainOfEmail(normalized);
  const match = domain && data?.companies.find(c => c.domains.includes(domain));
  const badEmail = email.trim() !== "" && !normalized;
  const ok = (name.trim() !== "" || email.trim() !== "") && !badEmail;
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      onDone(await client.customers<Created>(suggestion ? { op: "acceptSuggestion", name, email, linkCompany, rhythm } : { op: "createContact", name, email, linkCompany, ...(company ? { companyID: company.id } : {}) }));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <RecordForm onClose={onClose} onSubmit={() => void save()} {...(suggestion ? { subtitle: suggestion.context } : {})} title={company ? `New person at ${company.name}` : "New person"} busy={busy} testID="customers-new-contact"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label={existing ? "Open person" : "Create person"} variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <>
        <BasedField label="Name" placeholder={normalized ? personNameFromEmail(normalized) : "Jane Doe"} value={name} onChange={setName} autoFocus onEnter={() => void save()} />
        <BasedField label="Email" type="email" value={email} onChange={setEmail} placeholder="jane@acme.com"
          hint={existing ? `Already saved as ${personLabel(existing)}. No duplicate will be created.`
            : normalized && !name.trim() ? `Save as ${personNameFromEmail(normalized)}.` : "Optional. Enter a work address to link a company."}
          {...(badEmail ? { error: "Enter an address like jane@acme.com." } : {})} onEnter={() => void save()} />
        {suggestion && !existing ? <BasedPicker label="Stay in touch" value={rhythm} onChange={setRhythm}
          options={[{ id: "", label: "No reminder" }, ...RHYTHMS.map(r => ({ id: r.id, label: r.name }))]} /> : null}
        {!existing && !company && domain && isCompanyDomain(domain) ? (
          <BasedCheck label={match ? `Link to ${companyLabel(match)}` : `Create and link ${companyNameFromDomain(domain)}`}
            description={domain} checked={linkCompany} onChange={setLinkCompany} />
        ) : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </>
    </RecordForm>
  );
}

const TRACKS: readonly { id: Tracks; label: string; description: string }[] = [
  { id: "company", label: "Companies", description: "One row per company: deals, accounts, partners" },
  { id: "contact", label: "People", description: "One row per person: hiring, outreach, follow-ups" },
];

export const NewPipelineDialog = guarded("NewPipelineDialog", NewPipelineDialogContent);
/** `tracks`: aus einer Firma oder Person heraus steht fest, was die Pipeline aufnimmt; dann entfällt die Wahl. */
function NewPipelineDialogContent({ client, onClose, onDone, tracks: fixed }: DialogProps & { onDone: (p: PipelineInfo) => void; tracks?: Tracks }) {
  const [name, setName] = useState("");
  const [tracks, setTracks] = useState<Tracks>(fixed ?? "company");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const ok = name.trim() !== "";
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      onDone(await client.customers<PipelineInfo>({ op: "createPipeline", name, tracks }));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <RecordForm onClose={onClose} onSubmit={() => void save()} title="New pipeline" subtitle={fixed ? `Tracks ${fixed === "company" ? "companies" : "contacts"}. You can edit the stages on the board.` : "Choose what moves through the pipeline. You can edit the stages on the board."} busy={busy} testID="customers-new-pipeline"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Create pipeline" variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <>
        <BasedField label="Pipeline name" value={name} onChange={setName} placeholder="Sales" autoFocus onEnter={() => void save()} />
        {fixed ? null : <BasedPicker label="Tracks" options={[...TRACKS]} value={tracks} onChange={(v) => setTracks(v === "contact" ? "contact" : "company")} />}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </>
    </RecordForm>
  );
}

/**
 * „Add deal“ / „Add person“: Man tippt Name, Domain oder Adresse. Passt genau eine bekannte Firma oder Person, wird
 * sie genommen; sonst legt der Dialog sie an. Darunter steht, was passieren wird.
 */
export const AddEntryDialog = guarded("AddEntryDialog", AddEntryDialogContent);
function AddEntryDialogContent({ client, onClose, onDone, pipeline, data }: DialogProps & { onDone: (text: string) => void; pipeline: PipelineInfo; data: CustomersOverview }) {
  const company = pipeline.tracks === "company";
  const [text, setText] = useState("");
  const [stage, setStage] = useState(pipeline.stages[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const q = text.trim();
  const { match, matches, chosen, choose, unclear, gone } = useMatch<CompanyItem | PersonItem>(company ? data.companies : data.people, q);
  const noun = company ? "company" : "person";
  const plan = !q || unclear ? "" : match
    ? `Adds ${chosenLabel(match, matches)} to ${pipeline.name}.`
    : `No ${noun} with this ${company ? "name or domain" : "name or address"} yet. It will be created and added to ${pipeline.name}.`;
  const save = async () => {
    if (!q || busy || unclear) return;
    const foreign = fromElsewhere(match);
    if (foreign) return setError(foreign);
    setBusy(true);
    setError(undefined);
    try {
      let id = match?.id;
      if (!id) {
        const domain = normalizeDomain(q), email = normalizeEmail(q);
        const made = company
          ? await client.customers<Created>({ op: "createCompany", ...(domain && /[./]/.test(q) && !q.includes(" ") ? { domain: q } : { name: q }) })
          : await client.customers<Created>({ op: "createContact", ...(email ? { email } : { name: q }) });
        id = made.id;
      }
      const r = await client.customers<AddEntryResult>({ op: "addEntry", pipelineID: pipeline.id, recordID: id, stageID: stage });
      if ("error" in r) {
        setError(r.error === "exists" ? "This person is already in this pipeline." : "This pipeline is gone. Close and try again.");
        setBusy(false);
        return;
      }
      onDone(`Added to ${pipeline.name}${pipeline.stages.find((s) => s.id === stage) ? " at " + pipeline.stages.find((s) => s.id === stage)!.name : ""}`);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  const title = company ? "Add deal" : "Add person";
  return (
    <RecordForm onClose={onClose} onSubmit={() => void save()} title={title} subtitle={pipeline.name} busy={busy} testID="customers-add-entry"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label={title} variant="primary" busy={busy} disabled={!q || unclear} onClick={() => void save()} /></>}>
      <>
        <BasedField label={company ? "Company" : "Person"} value={text} onChange={setText} placeholder={company ? "Name or domain, like acme.com" : "Name or address, like jane@acme.com"} autoFocus onEnter={() => void save()} />
        {matches.length > 1 || gone ? <SameName matches={matches} value={chosen} onChange={choose} noun={noun} /> : null}
        {gone ? <p className="t-desc" role="alert">{`This ${noun} isn't in Customers anymore. ${matches.length ? "Choose again." : "Enter another name."}`}</p> : null}
        {pipeline.stages.length ? <BasedPicker label="Stage" options={pipeline.stages.map((s) => ({ id: s.id, label: s.name }))} value={stage} onChange={setStage} /> : null}
        {plan ? <p className="t-desc" data-testid="customers-entry-plan">{plan}</p> : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </>
    </RecordForm>
  );
}

/**
 * „Add relationship“: wie diese Person mit einer anderen verbunden ist. Man tippt Name oder Adresse; eine bekannte
 * Person wird genommen, eine unbekannte angelegt. Darunter steht der Satz, der gespeichert wird.
 */
export const AddRelationDialog = guarded("AddRelationDialog", AddRelationDialogContent);
function AddRelationDialogContent({ client, onClose, onDone, person, people }: DialogProps & { onDone: (text: string) => void; person: { id: string; name: string }; /** Fehlt, solange die Übersicht nicht geladen ist: dann ist unbekannt, wen es schon gibt. */ people: readonly PersonItem[] | undefined }) {
  const [text, setText] = useState("");
  const [type, setType] = useState(RELATION_CHOICES[0]!.id);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const q = text.trim();
  const others = useMemo(() => (people ?? []).filter((p) => p.id !== person.id), [people, person.id]);
  const { match, matches, chosen, choose, unclear: open, gone } = useMatch(others, q);
  const unclear = open || !people;
  const self = q !== "" && !matches.length && !!people?.some((p) => p.id === person.id && p.name.toLowerCase() === q.toLowerCase());
  const label = RELATION_CHOICES.find((c) => c.id === type)?.label ?? "";
  const plan = !q || self || unclear ? "" : `${person.name}: ${label.toLowerCase()} ${match ? chosenLabel(match, matches) : q}.${match ? "" : " This person isn't in Customers yet and will be added."}`;
  const save = async () => {
    if (!q || busy || self || unclear) return;
    const foreign = fromElsewhere(match) ?? fromElsewhere(people?.find((p) => p.id === person.id));
    if (foreign) return setError(foreign);
    setBusy(true);
    setError(undefined);
    try {
      const email = normalizeEmail(q);
      const toID = match?.id ?? (await client.customers<Created>({ op: "createContact", ...(email ? { email } : { name: q }) })).id;
      const r = await client.customers<LinkResult>({ op: "link", fromID: person.id, toID, type, ...(note.trim() ? { note } : {}) });
      if ("error" in r) {
        setError(r.error === "same" ? "Pick another person." : "This person is gone. Close and try again.");
        setBusy(false);
        return;
      }
      onDone(r.existed ? "This relationship was already there" : "Relationship added");
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <RecordForm onClose={onClose} onSubmit={() => void save()} title="Add relationship" subtitle={person.name} busy={busy} testID="customers-add-relation"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Add relationship" variant="primary" busy={busy} disabled={!q || self || unclear} onClick={() => void save()} /></>}>
      <>
        <BasedPicker label="Relationship" options={RELATION_CHOICES.map((c) => ({ id: c.id, label: c.label }))} value={type} onChange={setType} testID="customers-relation-type" />
        <BasedField label="Person" value={text} onChange={setText} placeholder="Name or address, like omar@acme.com" autoFocus onEnter={() => void save()}
          {...(self ? { error: "A person can't be related to themselves." } : {})} />
        {people ? null : <p className="t-desc" role="status">Based is still loading who is in Customers. You can save once the list is there.</p>}
        {matches.length > 1 || gone ? <SameName matches={matches} value={chosen} onChange={choose} noun="person" /> : null}
        {gone ? <p className="t-desc" role="alert">{`This person isn't in Customers anymore. ${matches.length ? "Choose again." : "Enter another name."}`}</p> : null}
        <BasedField label="Note" value={note} onChange={setNote} placeholder="Optional, like how they met" onEnter={() => void save()} />
        {plan ? <p className="t-desc" data-testid="customers-relation-plan">{plan}</p> : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </>
    </RecordForm>
  );
}
