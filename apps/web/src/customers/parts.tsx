// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers: was Liste und Seite einer Firma oder Person gemeinsam brauchen – Daten laden, Zeilen, Dialoge.
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedCheck, BasedDialogFooter, BasedField, BasedPicker, BasedSheet } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import { calendarStore } from "../calendar/store.js";
import { routeToHash, type Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { RELATION_CHOICES } from "@based/brain/crm/types";
import type { AddEntryResult, CompanyItem, Created, CustomersOverview, Encounter, LinkResult, PersonItem, PipelineInfo, Tracks } from "../worker/customers.js";
import { companyNameFromDomain, domainOfEmail, isCompanyDomain, isPersonalDomain, normalizeDomain, normalizeEmail, personNameFromEmail } from "./domains.js";
import { initial } from "./model.js";

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Firmen, Personen und Pipelines; lädt neu, wenn sich Titel im Workspace ändern oder nach `reload()`. */
export function useOverview(client: StoreClient, state: ShellState): { data: CustomersOverview | undefined; failed: boolean; reload: () => void } {
  const [data, setData] = useState<CustomersOverview>();
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const revision = useObjectRevision(client);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    setFailed(false);
    client.customers<CustomersOverview>({ op: "overview" }).then((d) => { if (live) setData(d); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, state.ready, state.titles, revision, tick]);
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
  return useMemo(() => events.flatMap((e) => (e.people ?? []).map((p) => ({ email: p.email, ...(p.name ? { name: p.name } : {}), title: e.title, atMs: e.startMs }))), [events]);
}

/** Zeile als Link: Klick navigiert in der App, ⌘-/Strg-Klick und Mittelklick bleiben beim Browser. */
export function RowLink({ to, onNavigate, label, children, id }: { to: Route; onNavigate: (r: Route) => void; label: string; children: ReactNode; /** Datensatz der Zeile, für Tasten auf der gewählten Zeile. */ id?: string }) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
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

// MARK: Dialoge

interface DialogProps { client: StoreClient; onClose: () => void; data?: CustomersOverview | undefined }

/** Der Ausschnitt bleibt neben der Liste. Im schmalen Fenster übernimmt das gemeinsame Sheet
 * den verfügbaren Platz; Escape und ein Klick daneben schließen es wie andere Seitenblätter. */
function RecordSheet({ title, subtitle, onClose, testID, busy, children, actions }: {
  title: string; subtitle?: string; onClose: () => void; testID: string; busy: boolean; children: ReactNode; actions: ReactNode;
}) {
  return (
    <BasedSheet open title={title} {...(subtitle ? { subtitle } : {})} onClose={() => { if (!busy) onClose(); }} testID={testID}>
      <div className="cust-sheet" aria-busy={busy}>
        {children}
        <BasedDialogFooter>{actions}</BasedDialogFooter>
      </div>
    </BasedSheet>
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
    <RecordSheet onClose={onClose} title="New company" busy={busy} testID="customers-new-company"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label={existing ? "Open company" : "Create company"} variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedField label="Company name" placeholder={suggestion || "Acme"} value={name} onChange={setName} autoFocus onEnter={() => void save()} />
        <BasedField label="Domain" value={domain} onChange={setDomain} placeholder="acme.com" hint={existing ? `Already in Companies as ${companyLabel(existing)}. No duplicate will be created.`
            : suggestion ? `Save ${name.trim() || suggestion} with domain ${normalized}.` : "Optional. A work domain links new people automatically."}
          {...(badDomain ? { error: personal ? "Use a company domain or leave this blank." : "Enter a domain like acme.com." } : {})} onEnter={() => void save()} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </RecordSheet>
  );
}

export const NewContactDialog = guarded("NewContactDialog", NewContactDialogContent);
function NewContactDialogContent({ client, onClose, onDone, company, data }: DialogProps & { onDone: (r: Created) => void; company?: { id: string; name: string } }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [linkCompany, setLinkCompany] = useState(true);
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
      onDone(await client.customers<Created>({ op: "createContact", name, email, linkCompany, ...(company ? { companyID: company.id } : {}) }));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <RecordSheet onClose={onClose} title={company ? `New person at ${company.name}` : "New person"} busy={busy} testID="customers-new-contact"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label={existing ? "Open person" : "Create person"} variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedField label="Name" placeholder={normalized ? personNameFromEmail(normalized) : "Jane Doe"} value={name} onChange={setName} autoFocus onEnter={() => void save()} />
        <BasedField label="Email" type="email" value={email} onChange={setEmail} placeholder="jane@acme.com"
          hint={existing ? `Already saved as ${personLabel(existing)}. No duplicate will be created.`
            : normalized && !name.trim() ? `Save as ${personNameFromEmail(normalized)}.` : "Optional. Enter a work address to link a company."}
          {...(badEmail ? { error: "Enter an address like jane@acme.com." } : {})} onEnter={() => void save()} />
        {!existing && !company && domain && isCompanyDomain(domain) ? (
          <BasedCheck label={match ? `Link to ${companyLabel(match)}` : `Create and link ${companyNameFromDomain(domain)}`}
            description={domain} checked={linkCompany} onChange={setLinkCompany} />
        ) : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </RecordSheet>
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
    <RecordSheet onClose={onClose} title="New pipeline" subtitle={fixed ? `Tracks ${fixed === "company" ? "companies" : "contacts"}. You can edit the stages on the board.` : "Choose what moves through the pipeline. You can edit the stages on the board."} busy={busy} testID="customers-new-pipeline"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Create pipeline" variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedField label="Pipeline name" value={name} onChange={setName} placeholder="Sales" autoFocus onEnter={() => void save()} />
        {fixed ? null : <BasedPicker label="Tracks" options={[...TRACKS]} value={tracks} onChange={(v) => setTracks(v === "contact" ? "contact" : "company")} />}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </RecordSheet>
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
  const match = useMemo(() => {
    const low = q.toLowerCase();
    if (!low) return undefined;
    if (company) {
      const domain = /[./@]/.test(low) ? normalizeDomain(low) : undefined;
      return data.companies.find((c) => !c.archived && (c.name.toLowerCase() === low || (domain !== undefined && c.domains.includes(domain))));
    }
    const email = normalizeEmail(low);
    return data.people.find((p) => !p.archived && (p.name.toLowerCase() === low || (email !== undefined && p.email === email)));
  }, [q, company, data]);
  const noun = company ? "company" : "person";
  const plan = !q ? "" : match
    ? `Adds ${"domains" in match ? companyLabel(match) : personLabel(match)} to ${pipeline.name}.`
    : `No ${noun} with this ${company ? "name or domain" : "name or address"} yet. It will be created and added to ${pipeline.name}.`;
  const save = async () => {
    if (!q || busy) return;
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
    <RecordSheet onClose={onClose} title={title} subtitle={pipeline.name} busy={busy} testID="customers-add-entry"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label={title} variant="primary" busy={busy} disabled={!q} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedField label={company ? "Company" : "Person"} value={text} onChange={setText} placeholder={company ? "Name or domain, like acme.com" : "Name or address, like jane@acme.com"} autoFocus onEnter={() => void save()} />
        {pipeline.stages.length ? <BasedPicker label="Stage" options={pipeline.stages.map((s) => ({ id: s.id, label: s.name }))} value={stage} onChange={setStage} /> : null}
        {plan ? <p className="t-desc" data-testid="customers-entry-plan">{plan}</p> : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </RecordSheet>
  );
}

/**
 * „Add relationship“: wie diese Person mit einer anderen verbunden ist. Man tippt Name oder Adresse; eine bekannte
 * Person wird genommen, eine unbekannte angelegt. Darunter steht der Satz, der gespeichert wird.
 */
export const AddRelationDialog = guarded("AddRelationDialog", AddRelationDialogContent);
function AddRelationDialogContent({ client, onClose, onDone, person, people }: DialogProps & { onDone: (text: string) => void; person: { id: string; name: string }; people: readonly PersonItem[] }) {
  const [text, setText] = useState("");
  const [type, setType] = useState(RELATION_CHOICES[0]!.id);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const q = text.trim();
  const match = useMemo(() => {
    const low = q.toLowerCase(), email = normalizeEmail(low);
    return low ? people.find((p) => !p.archived && p.id !== person.id && (p.name.toLowerCase() === low || (email !== undefined && p.email === email))) : undefined;
  }, [q, people, person.id]);
  const self = q !== "" && !match && people.some((p) => p.id === person.id && p.name.toLowerCase() === q.toLowerCase());
  const label = RELATION_CHOICES.find((c) => c.id === type)?.label ?? "";
  const plan = !q || self ? "" : `${person.name}: ${label.toLowerCase()} ${match ? personLabel(match) : q}.${match ? "" : " This person isn't in Customers yet and will be added."}`;
  const save = async () => {
    if (!q || busy || self) return;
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
    <RecordSheet onClose={onClose} title="Add relationship" subtitle={person.name} busy={busy} testID="customers-add-relation"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Add relationship" variant="primary" busy={busy} disabled={!q || self} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedPicker label="Relationship" options={RELATION_CHOICES.map((c) => ({ id: c.id, label: c.label }))} value={type} onChange={setType} testID="customers-relation-type" />
        <BasedField label="Person" value={text} onChange={setText} placeholder="Name or address, like omar@acme.com" autoFocus onEnter={() => void save()}
          {...(self ? { error: "A person can't be related to themselves." } : {})} />
        <BasedField label="Note" value={note} onChange={setNote} placeholder="Optional, like how they met" onEnter={() => void save()} />
        {plan ? <p className="t-desc" data-testid="customers-relation-plan">{plan}</p> : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </RecordSheet>
  );
}
