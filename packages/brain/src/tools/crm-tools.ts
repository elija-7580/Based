// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Customers für Agenten (Elija 11.12.2026: Kontakte und ihre Verbindungen „für AI zugänglich“, dateneffizient).
// Sparsam im Kontext: erst suchen (eine Zeile je Treffer, höchstens 25), dann EINEN Record als Karte lesen;
// `crm_summary` liefert die Zahlen des Vertriebs fertig gerechnet, damit kein Agent durch Deals blättern muss.
import {
  addHistory, ATTENTION_MAX, COMPANIES_DB_ID, addEntries, archiveRecords, createPipeline, isSourceRow, linkedItems, peopleSource, PEOPLE_DB_ID, RELATION_CHOICES, RHYTHMS, createCompany, createContact, deals, duplicatesOf, hasSpace, HISTORY_NOTICE, link, listPipelines, merge, overview, personVCard,
  reconnects, recordDetail, relationsOf, salesSummary, saveDeal, timeline, touch, unlink, updateRecord, type DealItem, type DealPatch, type RecordPatch,
} from "../crm/index.js";
import { normalizeEmail } from "../crm/domains.js";
import { heldBacklinks, isTrashed, objectLink, parseObjectLink } from "@based/core";
import { privateNote } from "../crm/notes.js";
import { needStr, obj, offsetSchema, optNum, optStr, str, ToolError, type Args, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";

const MAX = 25;
const BULK_MAX = 200;
const DAY_MS = 86_400_000;
const phoneDigits = (value?: string) => value?.replace(/[^0-9]/g, "") ?? "";
const phoneQuery = (value: string) => /^[+()0-9./\s-]+$/.test(value) && phoneDigits(value).length >= 6 ? phoneDigits(value) : "";
const day = (ms: number | undefined) => (ms === undefined ? "" : new Date(ms).toISOString().slice(0, 10));
const money = (n: number) => Math.round(n).toLocaleString("en-US");
const parseDay = (s: string | undefined, name: string): number | null | undefined => {
  if (s === undefined) return undefined;
  if (!s.trim()) return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s.trim()) ? s.trim() + "T12:00:00" : s);
  if (Number.isNaN(t)) throw new ToolError(`${name} must be a date like 2026-12-31.`);
  return t;
};
const dealLine = (d: DealItem) => `- ${d.title} (id: ${d.rowID}) — ${[d.pipelineName, d.stage, d.state !== "open" ? d.state : `${Math.round(d.probability * 100)}%`, d.amount !== undefined ? money(d.amount) : "",
  d.closeMs !== undefined ? `close ${day(d.closeMs)}` : "", d.next || d.nextMs !== undefined ? `next: ${[d.next, day(d.nextMs)].filter(Boolean).join(" by ")}` : "no next step"].filter(Boolean).join(" · ")}`;

export function crmTools(ctx: ToolCtx): ToolDef[] {
  const { store } = ctx;
  const kindOf = (id: string): "person" | "company" | undefined => {
    const b = store.blocks.get(id);
    if (b?.parent === "d:" + PEOPLE_DB_ID) return "person";
    // Etappe 4b: Zeilen deiner eigenen Personen-Datenbank sind auch Personen
    const src = peopleSource(store);
    if (src && isSourceRow(b, src)) return "person";
    return b?.parent === "d:" + COMPANIES_DB_ID ? "company" : undefined;
  };
  const rhythm = (s: string | undefined): string | null | undefined => {
    if (s === undefined) return undefined;
    const q = s.trim().toLowerCase();
    if (!q || q === "off" || q === "never") return null;
    const r = RHYTHMS.find((x) => x.id.toLowerCase() === q || x.name.toLowerCase() === q || x.name.toLowerCase().replace("every ", "") === q);
    if (!r) throw new ToolError(`stay_in_touch must be one of: ${RHYTHMS.map((x) => x.name).join(", ")}, or off.`);
    return r.id;
  };
  const defs: ToolDef[] = [
    {
      group: "databases", write: false,
      spec: {
        name: "crm_search",
        description: `Find people, companies and deals in Customers by name, email, phone number, domain or job title. Use format=json and offset for paged contact fields, up to ${MAX} per call. Narrow by company, by who has not been contacted for a while, or list what is archived. Use crm_get for a card or vCard.`,
        inputSchema: obj({ query: str("Words to look for; empty lists the most recently contacted"), kind: { type: "string", enum: ["person", "company", "deal"] },
          company: str("Company id: only its people"), not_contacted_days: { type: "integer", minimum: 1, maximum: 3650, description: "Only people and companies without contact for this many days, including never" },
          archived: { type: "boolean", description: "true: only archived records (default: only active ones)" },
          format: { type: "string", enum: ["text", "json"] }, offset: offsetSchema, limit: { type: "integer", minimum: 1, maximum: MAX } }),
      },
      run: (a) => {
        const offset = optNum(a, "offset", 0);
        if (!hasSpace(store) && !peopleSource(store)) return a.format === "json" ? JSON.stringify({ results: [], total: 0, nextOffset: null }) : "Customers is empty.";
        const phone = phoneQuery(optStr(a, "query") ?? "");
        const words = (optStr(a, "query") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
        const kind = optStr(a, "kind"), limit = Math.min(MAX, Math.max(1, optNum(a, "limit", MAX)));
        const match = (...fields: (string | undefined)[]) => { const hay = fields.filter(Boolean).join(" ").toLowerCase(); return words.every((w) => hay.includes(w)); };
        const archived = a.archived === true, company = optStr(a, "company"), quiet = optNum(a, "not_contacted_days", 0);
        if (company && kindOf(company) !== "company") throw new ToolError(`No company with id ${company} (crm_search finds companies).`);
        const before = Date.now() - quiet * DAY_MS;
        const wanted = (x: { archived: boolean; lastMs?: number }) => x.archived === archived && (!quiet || (x.lastMs ?? 0) <= before);
        const narrowed = archived || quiet > 0 || company !== undefined;
        const o = overview(store);
        const lines: { last: number; line: string; record: { id: string; kind: string; [key: string]: unknown } }[] = [];
        if (!kind || kind === "person") for (const p of o.people) {
          if (wanted(p) && (!company || p.companyID === company) && (match(p.name, p.email, p.companyName, p.title, p.phone) || (phone && phoneDigits(p.phone).includes(phone)))) lines.push({
            record: { kind: "person", id: p.id, name: p.name, email: p.email, phone: p.phone, company: p.companyID,
              company_name: p.companyName, job_title: p.title, linkedin: p.linkedin, source: p.source, last_contact_ms: p.lastMs },
            last: p.lastMs ?? 0, line: `- person: ${p.name || p.email || "Untitled"} (id: ${p.id}) — ${[p.title, p.companyName, p.email, p.lastMs ? `last contact ${day(p.lastMs)}` : ""].filter(Boolean).join(" · ")}` });
        }
        if (!company && (!kind || kind === "company")) for (const c of o.companies) {
          if (wanted(c) && match(c.name, c.domains.join(" "), c.description)) lines.push({
            record: { kind: "company", id: c.id, name: c.name, domains: c.domains, people: c.people, last_contact_ms: c.lastMs },
            last: c.lastMs ?? 0, line: `- company: ${c.name || c.domains[0] || "Untitled"} (id: ${c.id}) — ${[c.domains[0], `${c.people} people`, c.lastMs ? `last interaction ${day(c.lastMs)}` : ""].filter(Boolean).join(" · ")}` });
        }
        if (!narrowed && (kind === "deal" || (!kind && words.length))) for (const d of deals(store, Date.now())) {
          if (match(d.title, d.pipelineName, d.stage, d.next)) lines.push({
            record: { kind: "deal", id: d.rowID, title: d.title, pipeline: d.pipelineName, stage: d.stage, state: d.state, record: d.recordID },
            last: d.nextMs ?? d.closeMs ?? 0, line: dealLine(d).replace("- ", "- deal: ") });
        }
        lines.sort((x, y) => y.last - x.last || x.record.id.localeCompare(y.record.id));
        const items = lines.slice(offset, offset + limit);
        const next = offset + items.length;
        if (a.format === "json") return JSON.stringify({ results: items.map((x) => x.record), total: lines.length, nextOffset: next < lines.length ? next : null });
        if (!lines.length && narrowed) return "Nothing in Customers matches these filters.";
        if (!lines.length) return words.length ? `Nothing in Customers matches “${optStr(a, "query")}”.` : "Customers is empty.";
        if (!items.length) return "No more results.";
        return items.map((l) => l.line).join("\n") + (lines.length > next ? `\n(${lines.length - next} more, offset: ${next})` : "");
      },
    },
    {
      group: "databases", write: false,
      spec: {
        name: "crm_get",
        description: "One person or company from Customers as a short card: details, company or people, relationships to other people, deals, linked tasks, projects and files, and what happened last (calls, deals, contact). Use before a meeting or an email to know who someone is.",
        inputSchema: obj({ id: str("Id from crm_search"), format: { type: "string", enum: ["text", "vcard"], description: "vcard returns just this person's contact fields as a .vcf card" }, events: { type: "integer", minimum: 0, maximum: MAX, description: "How many timeline entries (default 8)" } }, ["id"]),
      },
      run: (a) => {
        const id = needStr(a, "id");
        const d = recordDetail(store, id);
        if (!d) throw new ToolError(`No person or company with id ${id} (crm_search finds them).`);
        if (optStr(a, "format") === "vcard") {
          if (d.kind !== "person") throw new ToolError("Choose a person for a vCard.");
          return personVCard(d.person);
        }
        const lines: string[] = [];
        if (d.kind === "person") {
          const p = d.person;
          lines.push(`Person: ${p.name || p.email || "Untitled"} (id: ${p.id})${p.archived ? " — archived" : ""}`);
          const facts = [p.title, p.companyName ? `at ${p.companyName}${p.companyID ? " (id: " + p.companyID + ")" : ""}` : "", p.email, p.phone, p.linkedin].filter(Boolean);
          if (facts.length) lines.push(facts.join(" · "));
          const r = RHYTHMS.find((x) => x.id === p.rhythm);
          lines.push([p.lastMs ? `Last contact: ${day(p.lastMs)}` : "No contact logged", r ? `stay in touch: ${r.name.toLowerCase()}` : ""].filter(Boolean).join(" · "));
          const rel = relationsOf(store, id);
          if (rel.length) lines.push("", "Relationships:", ...rel.slice(0, MAX).map((x) => `- ${x.label} ${x.name}${x.companyName ? ` (${x.companyName})` : ""} (id: ${x.personID}, edge id: ${x.edgeID})${x.note ? ` — ${x.note}` : ""}`));
        } else {
          const c = d.company;
          lines.push(`Company: ${c.name || c.domains[0] || "Untitled"} (id: ${c.id})${c.archived ? " — archived" : ""}`);
          const facts = [c.domains.join(", "), c.description, c.lastMs ? `last interaction ${day(c.lastMs)}` : ""].filter(Boolean);
          if (facts.length) lines.push(facts.join(" · "));
          if (d.people.length) lines.push("", "People:", ...d.people.slice(0, MAX).map((p) => `- ${p.name || p.email || "Untitled"} (id: ${p.id})${p.title ? ` — ${p.title}` : ""}${p.email ? ` · ${p.email}` : ""}`));
        }
        const mine = deals(store, Date.now()).filter((x) => x.recordID === id);
        if (mine.length) lines.push("", "Deals:", ...mine.slice(0, MAX).map(dealLine));
        const linked = linkedItems(store, id);
        if (linked.length) lines.push("", "Linked:", ...linked.slice(0, MAX).map((x) => `- ${x.type}: ${x.title} (id: ${x.id})${[x.status, x.dueMs !== undefined ? `due ${day(x.dueMs)}` : "", x.via ? `via ${x.via.name}` : ""].filter(Boolean).map((t) => ` · ${t}`).join("")}`),
          ...(linked.length > MAX ? [`(${linked.length - MAX} more)`] : []));
        const n = Math.min(MAX, optNum(a, "events", 8));
        const events = n ? timeline(store, id, n) : [];
        if (events.length) lines.push("", "Timeline:", ...events.map((e) => `- ${day(e.atMs)} ${e.title}${e.who ? ` (${e.who})` : ""}${e.detail ? ` — ${e.detail}` : ""}${e.target?.kind === "call" ? ` (meeting id: ${e.target.id})` : ""}`));
        if (events.some((e) => e.kind === "history")) lines.push(HISTORY_NOTICE);
        const dup = duplicatesOf(store, id);
        if (dup.length) lines.push("", `Possible duplicates: ${dup.map((x) => `${x.name} (id: ${x.id})`).join(", ")} — crm_merge joins two records.`);
        lines.push("", "Notes are the record's page: read_page with this id.");
        return lines.join("\n");
      },
    },
    {
      group: "databases", write: false,
      spec: {
        name: "crm_summary",
        description: "Sales at a glance, already added up: per pipeline the open deals by stage (count, value, weighted forecast = value × stage probability), won and lost; the deals that need attention (next step overdue, close date passed, no next step); and the people it is time to get back in touch with.",
        inputSchema: obj({}),
      },
      run: () => {
        if (!hasSpace(store)) return "Customers is empty.";
        const now = Date.now(), s = salesSummary(store, now), lines: string[] = [];
        for (const p of s.pipelines) {
          lines.push(`${p.name}: ${p.open.count} open · ${money(p.open.amount)} · forecast ${money(p.open.weighted)} · won ${p.won.count} (${money(p.won.amount)}) · lost ${p.lost.count}`);
          for (const st of p.stages) if (st.count) lines.push(`  ${st.name}: ${st.count} · ${money(st.amount)} · forecast ${money(st.weighted)}`);
        }
        if (!s.pipelines.length) lines.push("No pipelines yet.");
        if (s.attention.length) lines.push("", `Needs attention (${s.attentionTotal}${s.attentionTotal > ATTENTION_MAX ? `, first ${ATTENTION_MAX}` : ""}):`, ...s.attention.map((d) => dealLine(d) + (d.attention === "overdue" ? " · OVERDUE" : d.attention === "close" ? " · close date passed" : "")));
        const due = reconnects(store, now);
        if (due.length) lines.push("", `Time to get back in touch (${due.length}):`, ...due.slice(0, MAX).map((r) => `- ${r.name}${r.companyName ? ` (${r.companyName})` : ""} (id: ${r.id}) — ${r.rhythm.toLowerCase()}, ${r.lastMs ? `last contact ${day(r.lastMs)}` : "never contacted"}`));
        return lines.join("\n");
      },
    },
    {
      group: "databases", write: true,
      spec: {
        name: "crm_save",
        description: "Add or change a person or a company in Customers. Without id it is added; an email (person) or domain (company) that is already known returns the existing record instead of a duplicate. A work email links the person to the company with that domain.",
        inputSchema: obj({
          id: str("Record to change; leave out to add"), kind: { type: "string", enum: ["person", "company"], description: "Needed when adding" }, name: str("Name"),
          email: str("Person: email address"), phone: str("Person: phone"), linkedin: str("Person: LinkedIn URL"), job_title: str("Person: role at the company"),
          company: str("Person: company id, or empty to remove"), stay_in_touch: str(`Person: ${RHYTHMS.map((r) => r.name.toLowerCase()).join(", ")}, or off`),
          contacted_today: { type: "boolean", description: "Record an actual interaction today for an existing CRM person by id. Also updates their company's last contact. Sends nothing." },
          domain: str("Company: website domain(s), comma separated"), description: str("Company: what it does"), archived: { type: "boolean" },
        }),
      },
      run: (a: Args) => {
        let id = optStr(a, "id");
        let kind = id ? kindOf(id) : (optStr(a, "kind") as "person" | "company" | undefined);
        if (id && (!kind || isTrashed(store, id))) throw new ToolError(`No person or company with id ${id}.`);
        if (!kind) throw new ToolError("Pass kind (person or company) to add a record.");
        if (a.contacted_today === true && (!id || kind !== "person" || store.blocks.get(id)?.parent !== "d:" + PEOPLE_DB_ID)) {
          throw new ToolError("Logging contact requires an existing CRM person id from crm_search.");
        }
        const emailInput = optStr(a, "email")?.trim();
        if (kind === "person" && emailInput && !normalizeEmail(emailInput)) throw new ToolError("Use a valid email address, or an empty string to clear it.");
        const company = optStr(a, "company");
        if (company && (kindOf(company) !== "company" || isTrashed(store, company))) throw new ToolError(`No company with id ${company} (crm_search finds companies; crm_save adds one).`);
        let note = "Saved";
        if (!id) {
          const name = optStr(a, "name")?.trim(), email = optStr(a, "email")?.trim(), domain = optStr(a, "domain")?.trim();
          const phone = kind === "person" ? optStr(a, "phone")?.trim() : undefined;
          const phoneOnly = phone && !name && !email && phoneQuery(phone);
          if (kind === "person" && !name && !email && !phoneOnly) throw new ToolError("Pass a name, an email address or a phone number.");
          if (kind === "company" && !name && !domain) throw new ToolError("Pass a company name or domain.");
          if (phoneOnly) {
            const matches = overview(store).people.filter((p) => !p.archived && phoneDigits(p.phone) === phoneOnly);
            if (matches.length > 1) throw new ToolError("Multiple contacts have this number. Use crm_search and choose an id.");
            if (matches[0]) return `Already in Customers: person ${matches[0].name} (id: ${matches[0].id}). Use that id to update the contact.`;
          }
          const made = kind === "person"
            ? createContact(store, { ...(name ? { name } : phoneOnly ? { name: phone } : {}), ...(phone ? { phone } : {}), ...(email ? { email } : {}), ...(company ? { companyID: company } : {}) })
            : createCompany(store, { ...(name ? { name } : {}), ...(domain ? { domain } : {}) });
          id = made.id;
          kind = kindOf(id)!;
          note = made.existed ? "Already in Customers; updated" : "Added";
        }
        const patch: RecordPatch = {};
        const set = <K extends keyof RecordPatch>(k: K, v: RecordPatch[K] | undefined) => { if (v !== undefined) patch[k] = v; };
        if (optStr(a, "id")) set("name", optStr(a, "name"));
        if (kind === "person") {
          if (optStr(a, "id")) set("email", optStr(a, "email"));
          set("phone", optStr(a, "phone")); set("linkedin", optStr(a, "linkedin")); set("title", optStr(a, "job_title")); set("rhythm", rhythm(optStr(a, "stay_in_touch")));
          if (company !== undefined && optStr(a, "id")) set("companyID", company || null);
        } else {
          if (optStr(a, "id")) set("domains", optStr(a, "domain"));
          set("description", optStr(a, "description"));
        }
        if (typeof a.archived === "boolean") patch.archived = a.archived;
        if (Object.keys(patch).length) updateRecord(store, id, patch);
        if (a.contacted_today === true && !touch(store, id, Date.now())) throw new ToolError("Could not log the interaction.");
        const d = recordDetail(store, id);
        const label = d?.kind === "person" ? d.person.name || d.person.email : d?.kind === "company" ? d.company.name || d.company.domains[0] : "";
        return `${note}: ${kind} ${label || "Untitled"} (id: ${id}).`;
      },
    },
    {
      group: "databases", write: true,
      spec: {
        name: "crm_link",
        description: `Record how two people are connected, read as “from [type] to” (from: Jane, type: reports to, to: Omar). One record covers both directions. Types: ${RELATION_CHOICES.map((c) => c.label.toLowerCase()).join(", ")}. Pass the edge id as remove to delete that link.`,
        inputSchema: obj({ from: str("Person id"), to: str("Person id"), type: str("Relationship type (default: knows)"), note: str("Short note, e.g. how they met"), remove: str("Edge id to remove instead (from crm_get)") }),
      },
      run: (a) => {
        const remove = optStr(a, "remove");
        if (remove) {
          if (!unlink(store, remove)) throw new ToolError(`No relationship with id ${remove}.`);
          return "Relationship removed.";
        }
        const fromID = needStr(a, "from"), toID = needStr(a, "to");
        const type = optStr(a, "type"), note = optStr(a, "note");
        const r = link(store, { fromID, toID, ...(type ? { type } : {}), ...(note ? { note } : {}) });
        if ("error" in r) throw new ToolError(r.error === "type" ? `Unknown type. Use one of: ${RELATION_CHOICES.map((c) => c.label.toLowerCase()).join(", ")}.` : r.error === "same" ? "from and to are the same person." : "from and to must be ids of people in Customers (crm_search).");
        return `${r.existed ? "Already linked" : "Linked"} (edge id: ${r.edgeID}).`;
      },
    },
    {
      group: "databases", write: true,
      spec: {
        name: "crm_deal",
        description: "Add or change a deal (a row of a pipeline). To add: pipeline (name or id) and record (company or person id, matching what the pipeline tracks). To change: id. Dates as YYYY-MM-DD; an empty string clears a field.",
        inputSchema: obj({
          id: str("Deal id to change"), pipeline: str("Pipeline name or id (to add)"), record: str("Company or person id (to add)"), title: str("Deal name"), stage: str("Stage name"),
          outcome: { type: "string", enum: ["Open", "Won", "Lost", "Declined"] }, amount: { type: "number", description: "Deal value" }, close_date: str("Expected close date"),
          next_step: str("What happens next"), next_step_date: str("When the next step is due"),
        }),
      },
      run: (a: Args) => {
        const id = optStr(a, "id");
        const pipelines = listPipelines(store);
        let pipelineID: string | undefined;
        if (!id) {
          const q = needStr(a, "pipeline");
          const p = pipelines.find((x) => x.id === q) ?? pipelines.find((x) => x.name.toLowerCase() === q.trim().toLowerCase());
          if (!p) throw new ToolError(`No pipeline “${q}”. Pipelines: ${pipelines.map((x) => `${x.name} (tracks ${x.tracks === "company" ? "companies" : "people"})`).join(", ") || "none yet"}.`);
          const rec = kindOf(needStr(a, "record"));
          if (!rec || (rec === "company") !== (p.tracks === "company")) throw new ToolError(`${p.name} tracks ${p.tracks === "company" ? "companies" : "people"}: pass the id of a ${p.tracks === "company" ? "company" : "person"} as record.`);
          pipelineID = p.id;
        }
        const patch: DealPatch = {};
        const title = optStr(a, "title"), stage = optStr(a, "stage"), outcome = optStr(a, "outcome"), next = optStr(a, "next_step");
        if (title) patch.title = title;
        if (stage) patch.stage = stage;
        if (outcome) patch.outcome = outcome;
        if (typeof a.amount === "number") patch.amount = a.amount;
        if (next !== undefined) patch.next = next;
        const close = parseDay(optStr(a, "close_date"), "close_date"), nextDay = parseDay(optStr(a, "next_step_date"), "next_step_date");
        if (close !== undefined) patch.closeMs = close;
        if (nextDay !== undefined) patch.nextMs = nextDay;
        const record = optStr(a, "record");
        const r = saveDeal(store, id ? { rowID: id } : { pipelineID: pipelineID!, ...(record ? { recordID: record } : {}) }, patch);
        if ("error" in r) {
          const p = pipelines.find((x) => x.id === pipelineID) ?? pipelines.find((x) => store.blocks.get(id ?? "")?.parent === "d:" + x.id);
          throw new ToolError(r.error === "stage" ? `Unknown stage. Stages: ${p?.stages.map((s) => s.name).join(", ")}.` : r.error === "outcome" ? "outcome must be Open, Won, Lost or Declined."
            : r.error === "exists" ? "This person is already in that pipeline; change the existing deal (crm_get shows its id)." : `No deal with id ${id}.`);
        }
        const d = deals(store, Date.now()).find((x) => x.rowID === r.rowID);
        return `${r.created ? "Added" : "Saved"}:\n${d ? dealLine(d) : r.rowID}`;
      },
    },
    {
      group: "databases", write: true,
      spec: {
        name: "crm_pipeline",
        description: "Create a pipeline: a board that moves companies or people through stages. Without stages it gets Lead, Qualified, Demo, Trial, Negotiation, Customer, Churned. An existing pipeline with that name is returned instead of a second one. Add deals with crm_deal or crm_bulk; rename stages with update_database.",
        inputSchema: obj({ name: str("Pipeline name"), tracks: { type: "string", enum: ["company", "person"], description: "What moves through it (default company)" },
          stages: { type: "array", items: { type: "string", maxLength: 80 }, maxItems: 20, description: "Stage names in order" } }, ["name"]),
      },
      run: (a: Args) => {
        const name = needStr(a, "name").trim();
        if (!name) throw new ToolError("Pass a name for the pipeline.");
        const known = listPipelines(store).find((p) => p.name.toLowerCase() === name.toLowerCase());
        const p = known ?? createPipeline(store, name, optStr(a, "tracks") === "person" ? "contact" : "company", Array.isArray(a.stages) ? a.stages.map(String) : undefined);
        return `${known ? "Already there" : "Added"}: pipeline ${p.name} (id: ${p.id}), tracks ${p.tracks === "company" ? "companies" : "people"}. Stages: ${p.stages.map((s) => s.name).join(", ")}.`;
      },
    },
    {
      group: "databases", write: true,
      spec: {
        name: "crm_bulk",
        description: `One change for up to ${BULK_MAX} people or companies at once, as a single step the user can undo: archive, restore, add_to_pipeline (with pipeline) or log_contact (people you were actually in touch with today). Sends nothing and deletes nothing.`,
        inputSchema: obj({ ids: { type: "array", items: { type: "string" }, maxItems: BULK_MAX, description: "Ids from crm_search" },
          action: { type: "string", enum: ["archive", "restore", "add_to_pipeline", "log_contact"] }, pipeline: str("add_to_pipeline: pipeline name or id") }, ["ids", "action"]),
      },
      run: (a: Args) => {
        const ids = Array.isArray(a.ids) ? [...new Set(a.ids.map(String))] : [];
        if (!ids.length) throw new ToolError("Pass at least one id.");
        const missing = ids.filter((id) => !kindOf(id) || isTrashed(store, id));
        if (missing.length) throw new ToolError(`Not in Customers: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}. Nothing was changed.`);
        const action = needStr(a, "action");
        const said = (what: string, r: { done: number; skipped: number }, why: string) => `${what}: ${r.done}.${r.skipped ? ` Skipped: ${r.skipped} (${why}).` : ""}`;
        if (action === "archive" || action === "restore") return said(action === "archive" ? "Archived" : "Restored", archiveRecords(store, ids, action === "archive"), "rows of the user's own people database have no archive");
        if (action === "log_contact") {
          const now = Date.now();
          const done = store.atomic("Log contact", () => ids.filter((id) => touch(store, id, now)).length);
          return said("Contact logged", { done, skipped: ids.length - done }, "only people in Customers have a last contact");
        }
        const q = (optStr(a, "pipeline") ?? "").trim();
        const p = listPipelines(store).find((x) => x.id === q) ?? listPipelines(store).find((x) => x.name.toLowerCase() === q.toLowerCase());
        if (!p) throw new ToolError(`No pipeline “${q}”. Pipelines: ${listPipelines(store).map((x) => x.name).join(", ") || "none yet, crm_pipeline adds one"}.`);
        return said(`Added to ${p.name}`, addEntries(store, p.id, ids), `already in it, or not a ${p.tracks === "company" ? "company" : "person"}`);
      },
    },
    {
      group: "databases", write: true,
      spec: {
        name: "crm_note",
        description: "Add one dated line to the history of a person or company in Customers: what happened and the impression it leaves (tone, what they want, what is open). It shows in their timeline and on their Notes page, where the user can edit it. Write one or two sentences in your own words; never copy whole messages. Pass source so the same mail or event is not noted twice. Changes nothing else.",
        inputSchema: obj({ id: str("Person or company id from crm_search"), text: { type: "string", minLength: 1, maxLength: 600, description: "One or two sentences" }, date: str("Day it happened as YYYY-MM-DD (default: today)"),
          source: str("Where it comes from: based://mail/<thread id>, based://event/<id>, based://call/<id> or based://page/<id>") }, ["id", "text"]),
      },
      run: (a: Args) => {
        const id = needStr(a, "id");
        if (!kindOf(id) || isTrashed(store, id)) throw new ToolError(`No person or company with id ${id} (crm_search finds them).`);
        ctx.writable(id);
        const text = needStr(a, "text").replace(/\s+/g, " ").trim();
        if (!text) throw new ToolError("Pass a sentence as text.");
        const now = new Date();
        // Der Kalendertag des schreibenden Geräts steht als Text im Eintrag
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        const date = optStr(a, "date")?.trim() || today;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new ToolError("date must look like 2026-12-31.");
        if (date > today) throw new ToolError("The history is for things that already happened. Use a task for something planned.");
        const ref = optStr(a, "source")?.trim();
        const source = ref ? parseObjectLink(ref) : undefined;
        if (ref && !source) throw new ToolError("source must be a based:// link, for example based://mail/<thread id>.");
        const added = addHistory(store, id, { day: date, text, ...(source ? { source: objectLink(source) } : {}) }, ctx.markdown);
        return added ? `Noted for ${date}.` : "Already in the history, or removed from it by hand. Nothing was added.";
      },
    },
    {
      group: "databases", write: true,
      spec: {
        name: "crm_merge",
        description: "Join two records that mean the same person or the same company. keep wins; fields it lacks come from drop; deals, relationships and (for companies) people move over; drop goes to the Trash.",
        inputSchema: obj({ keep: str("Id of the record that stays"), drop: str("Id of the duplicate") }, ["keep", "drop"]),
      },
      run: (a) => {
        if (!merge(store, needStr(a, "keep"), needStr(a, "drop"))) throw new ToolError("keep and drop must be two different people, or two different companies, in Customers.");
        return "Merged. The duplicate is in the Trash.";
      },
    },
  ];
  defs.push(personContextTool(ctx, defs.find((d) => d.spec.name === "crm_get")!));
  return defs;
}

/**
 * Etappe 5 (12.12.2026): alles für „Bereite mein Treffen mit Anna vor“ in einem Aufruf – wer, wann zuletzt, was
 * (Verlauf, Deals, Beziehungen aus crm_get), wo erwähnt, und die private Notiz nur, wenn der Mensch sie für Agenten
 * freigegeben hat. Mail und Kalender liegen auf dem Server: der Text nennt die Adressen für mail_search/calendar.
 */
function personContextTool(ctx: ToolCtx, crmGet: ToolDef): ToolDef {
  const { store } = ctx;
  return {
    group: "databases", write: false,
    spec: {
      name: "person_context",
      description: "Everything Based knows about one person before you talk to them or act for them: who they are, company, relationships, deals, timeline (calls, contact), the pages that mention them, and the user's private note if the user allowed agents to read it. Then search mail and calendar with the email addresses it lists. Accepts an id, name, email address or phone number. Use an id when names are ambiguous.",
      inputSchema: obj({ person: str("Person id from crm_search, name, email address or phone") }, ["person"]),
    },
    run: async (a, run) => {
      const q = needStr(a, "person").trim();
      const o = overview(store);
      const lower = q.toLowerCase();
      const phone = phoneQuery(q);
      const exact = o.people.filter((x) => !x.archived && (x.name.trim().toLowerCase() === lower ||
        x.email?.toLowerCase() === lower || (phone && phoneDigits(x.phone) === phone)));
      const byID = o.people.find((x) => x.id === q);
      if (!byID && exact.length > 1) throw new ToolError(`Several people match. Choose the right id with crm_search: ${exact.slice(0, 5).map((x) => x.id).join(", ")}.`);
      const p = byID ?? exact[0];
      if (!p) {
        const near = o.people.filter((x) => x.name.toLowerCase().includes(lower)).slice(0, 5);
        throw new ToolError(near.length ? `Several or no exact match for “${q}”. Did you mean: ${near.map((x) => `${x.name} (id: ${x.id})`).join(", ")}?` : `No person “${q}” in Customers (crm_search finds people).`);
      }
      const lines = [String(await crmGet.run({ id: p.id, events: 15 }, run))];
      const note = privateNote(store, p.id);
      if (note.body.trim()) lines.push("", note.agents ? `Private note from the user (shared with agents):\n${note.body.trim()}` : "The user keeps a private note about this person but has not shared it with agents. Don't ask for it.");
      const from = heldBacklinks(store, p.id);
      if (from.length) lines.push("", "Mentioned in:", ...from.slice(0, MAX).map(ctx.line));
      if (p.email) lines.push("", `Mail and calendar are on the server: search them for ${p.email}.`);
      return lines.join("\n");
    },
  };
}

