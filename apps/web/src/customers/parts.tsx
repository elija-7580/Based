// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers: was Liste und Seite einer Firma oder Person gemeinsam brauchen – Daten laden, Zeilen, Dialoge.
import { BasedButton, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { routeToHash, type Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { RELATION_CHOICES } from "@based/brain/crm/types";
import type { AddEntryResult, CompanyItem, Created, CustomersOverview, LinkResult, Network, PersonItem, PipelineInfo, Tracks } from "../worker/customers.js";
import { normalizeDomain, normalizeEmail } from "./domains.js";
import { initial, networkLayout } from "./model.js";

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Firmen, Personen und Pipelines; lädt neu, wenn sich Titel im Workspace ändern oder nach `reload()`. */
export function useOverview(client: StoreClient, state: ShellState): { data: CustomersOverview | undefined; reload: () => void } {
  const [data, setData] = useState<CustomersOverview>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.customers<CustomersOverview>({ op: "overview" }).then((d) => { if (live) setData(d); }, () => { if (live) setData({ companies: [], people: [], pipelines: [] }); });
    return () => { live = false; };
  }, [client, state.ready, state.titles, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, reload };
}

/** Zeile als Link: Klick navigiert in der App, ⌘-/Strg-Klick und Mittelklick bleiben beim Browser. */
export function RowLink({ to, onNavigate, label, children }: { to: Route; onNavigate: (r: Route) => void; label: string; children: ReactNode }) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(to);
  };
  return <a className="row" href={"#" + routeToHash(to)} aria-label={label} onClick={click}>{children}</a>;
}

export function Tile({ name, fallback }: { name: string; fallback?: string }) {
  return <span className="tile cust-tile" aria-hidden="true">{initial(name, fallback)}</span>;
}

export const companyLabel = (c: Pick<CompanyItem, "name" | "domains">) => c.name || c.domains[0] || "Untitled";
export const personLabel = (p: Pick<PersonItem, "name" | "email">) => p.name || p.email || "Untitled";

// MARK: Dialoge

interface DialogProps { client: StoreClient; onClose: () => void }

export function NewCompanyDialog({ client, onClose, onDone }: DialogProps & { onDone: (r: Created) => void }) {
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const badDomain = domain.trim() !== "" && !normalizeDomain(domain);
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
    <BasedDialog open onClose={onClose} title="New company" form busy={busy} testID="customers-new-company"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Create company" variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedField label="Company name" value={name} onChange={setName} autoFocus onEnter={() => void save()} />
        <BasedField label="Domain" value={domain} onChange={setDomain} placeholder="acme.com" hint="Optional. People with an address at this domain are linked to the company."
          {...(badDomain ? { error: "Enter a domain like acme.com." } : {})} onEnter={() => void save()} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </BasedDialog>
  );
}

export function NewContactDialog({ client, onClose, onDone, company }: DialogProps & { onDone: (r: Created) => void; company?: { id: string; name: string } }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const badEmail = email.trim() !== "" && !normalizeEmail(email);
  const ok = (name.trim() !== "" || email.trim() !== "") && !badEmail;
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      onDone(await client.customers<Created>({ op: "createContact", name, email, ...(company ? { companyID: company.id } : {}) }));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <BasedDialog open onClose={onClose} title={company ? `New contact at ${company.name}` : "New contact"} form busy={busy} testID="customers-new-contact"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Create contact" variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedField label="Name" value={name} onChange={setName} autoFocus onEnter={() => void save()} />
        <BasedField label="Email" type="email" value={email} onChange={setEmail} placeholder="jane@acme.com"
          hint={company ? "Optional." : "Optional. A work address links the contact to the company with that domain."}
          {...(badEmail ? { error: "Enter an address like jane@acme.com." } : {})} onEnter={() => void save()} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </BasedDialog>
  );
}

const TRACKS: readonly { id: Tracks; label: string; description: string }[] = [
  { id: "company", label: "Companies", description: "One row per company: deals, accounts, partners" },
  { id: "contact", label: "Contacts", description: "One row per person: hiring, outreach, follow-ups" },
];

export function NewPipelineDialog({ client, onClose, onDone }: DialogProps & { onDone: (p: PipelineInfo) => void }) {
  const [name, setName] = useState("");
  const [tracks, setTracks] = useState<Tracks>("company");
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
    <BasedDialog open onClose={onClose} title="New pipeline" subtitle="A pipeline moves companies or contacts through stages. It starts with Lead, Qualified, Demo, Trial, Negotiation, Customer and Churned; you can change them on the board." form busy={busy} testID="customers-new-pipeline"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Create pipeline" variant="primary" busy={busy} disabled={!ok} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedField label="Pipeline name" value={name} onChange={setName} placeholder="Sales" autoFocus onEnter={() => void save()} />
        <BasedPicker label="Tracks" options={[...TRACKS]} value={tracks} onChange={(v) => setTracks(v === "contact" ? "contact" : "company")} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </BasedDialog>
  );
}

/**
 * „Add deal“ / „Add contact“: Man tippt Name, Domain oder Adresse. Passt genau eine bekannte Firma oder Person, wird
 * sie genommen; sonst legt der Dialog sie an. Darunter steht, was passieren wird.
 */
export function AddEntryDialog({ client, onClose, onDone, pipeline, data }: DialogProps & { onDone: (text: string) => void; pipeline: PipelineInfo; data: CustomersOverview }) {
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
  const noun = company ? "company" : "contact";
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
        setError(r.error === "exists" ? "This contact is already in this pipeline." : "This pipeline is gone. Close and try again.");
        setBusy(false);
        return;
      }
      onDone(`Added to ${pipeline.name}${pipeline.stages.find((s) => s.id === stage) ? " at " + pipeline.stages.find((s) => s.id === stage)!.name : ""}`);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  const title = company ? "Add deal" : "Add contact";
  return (
    <BasedDialog open onClose={onClose} title={title} subtitle={pipeline.name} form busy={busy} testID="customers-add-entry"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label={title} variant="primary" busy={busy} disabled={!q} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedField label={company ? "Company" : "Contact"} value={text} onChange={setText} placeholder={company ? "Name or domain, like acme.com" : "Name or address, like jane@acme.com"} autoFocus onEnter={() => void save()} />
        {pipeline.stages.length ? <BasedPicker label="Stage" options={pipeline.stages.map((s) => ({ id: s.id, label: s.name }))} value={stage} onChange={setStage} /> : null}
        {plan ? <p className="t-desc" data-testid="customers-entry-plan">{plan}</p> : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </BasedDialog>
  );
}

/**
 * „Add relationship“: wie diese Person mit einer anderen verbunden ist. Man tippt Name oder Adresse; eine bekannte
 * Person wird genommen, eine unbekannte angelegt. Darunter steht der Satz, der gespeichert wird.
 */
export function AddRelationDialog({ client, onClose, onDone, person, people }: DialogProps & { onDone: (text: string) => void; person: { id: string; name: string }; people: readonly PersonItem[] }) {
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
    <BasedDialog open onClose={onClose} title="Add relationship" subtitle={person.name} form busy={busy} testID="customers-add-relation"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Add relationship" variant="primary" busy={busy} disabled={!q || self} onClick={() => void save()} /></>}>
      <div className="cust-form">
        <BasedPicker label="Relationship" options={RELATION_CHOICES.map((c) => ({ id: c.id, label: c.label }))} value={type} onChange={setType} testID="customers-relation-type" />
        <BasedField label="Person" value={text} onChange={setText} placeholder="Name or address, like omar@acme.com" autoFocus onEnter={() => void save()}
          {...(self ? { error: "A person can't be related to themselves." } : {})} />
        <BasedField label="Note" value={note} onChange={setNote} placeholder="Optional, like how they met" onEnter={() => void save()} />
        {plan ? <p className="t-desc" data-testid="customers-relation-plan">{plan}</p> : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </BasedDialog>
  );
}

/**
 * Netz einer Person: sie in der Mitte, direkt Verbundene darum, deren Bekannte außen. Jede Person ist ein Link
 * (Tab wandert in der Reihenfolge Mitte, Ring, außen; Enter öffnet), die Linien sind nur Zeichnung.
 */
export function NetworkView({ network, onNavigate }: { network: Network; onNavigate: (r: Route) => void }) {
  const points = useMemo(() => new Map(networkLayout(network.nodes).map((p) => [p.id, p])), [network]);
  const name = (id: string) => network.nodes.find((n) => n.id === id)?.name ?? "";
  return (
    <div className="cust-net" data-testid="customer-network" role="group" aria-label="Network">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {network.links.map(([a, b]) => {
          const p = points.get(a), q = points.get(b);
          return p && q ? <line key={a + b} x1={p.x} y1={p.y} x2={q.x} y2={q.y} /> : null;
        })}
      </svg>
      {network.nodes.map((n) => {
        const p = points.get(n.id);
        if (!p) return null;
        const label = n.ring === 0 ? n.name : n.ring === 1 ? `${n.name}: ${n.label}` : `${n.name}: ${n.label} ${name(n.via ?? "")}`;
        const style = { left: `${p.x}%`, top: `${p.y}%` };
        if (n.ring === 0) return <span key={n.id} className="cust-node" data-ring="0" style={style}>{n.name}</span>;
        return (
          <a key={n.id} className="cust-node" data-ring={n.ring} style={style} href={"#" + routeToHash({ name: "customer", id: n.id })} aria-label={label} title={label}
            onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); onNavigate({ name: "customer", id: n.id }); }}>{n.name}</a>
        );
      })}
    </div>
  );
}
