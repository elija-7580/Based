// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { canonicalStringify, type PropertySchema, type PropertyValue, type WorkspaceStore, isTrashed } from "@based/core";
import { domainOfEmail, isCompanyDomain, normalizeEmail } from "./domains.js";
import { overview, P, peopleByEmail, pv, raw, related, type PersonItem, type PipelineInfo } from "./customers.js";
import { relationOf, type Decisions } from "./decisions.js";
import { currentEncounters, relationsOf, reread, type Encounter } from "./relations.js";
import { deals, type DealItem } from "./sales.js";

export interface ReviewAction {
  event: Encounter;
  /** Everyone seen in the same source, if there is more than one. Who it counts for depends on all of them (`offeredNow`). */
  seen?: Encounter[];
  person: { id: string; name: string };
  /** `basis`: what the choice rests on but the text does not show (company, both addresses). Compared again before writing. */
  colleague?: { id: string; name: string; basis?: string };
  deal?: { rowID: string; title: string; pipeline: string; stage: string; field: "stage" | "amount" | "owner"; current: string; candidate: string; /** The stored value behind `current`. */ was?: string; /** Company, column and the value to write. */ basis?: string };
}

/** Evidence that fits more than one record. Shown as a choice, never as a ready suggestion. */
export interface UnclearMatch {
  event: Encounter;
  /** As on `ReviewAction`. */
  seen?: Encounter[];
  /** `person`: several people share the address. `deal`: several open deals could be meant. */
  reason: "person" | "deal" | (string & {});
  candidates: { id: string; name: string; deal?: NonNullable<ReviewAction["deal"]> }[];
}

const REVIEW_MAX = 8;

// A subject is untrusted. Only explicit, fully matched values in the deal's own
// currency or owner choices are eligible for review. Never resolve a person by name.
const amountTitle = /^Deal amount: ([A-Z]{3}) (0|[1-9]\d{0,11})(\.\d{1,2})?$/;
const ownerTitle = /^Deal owner: (.{1,80})$/;

interface Change {
  field: NonNullable<ReviewAction["deal"]>["field"];
  current: string;
  candidate: string;
  was: string;
  basis: string;
  /** The deal already has this value. Still counts: older evidence for the same field is out of date. */
  same: boolean;
  write: { propertyID: string; value: PropertyValue };
}

/**
 * What a cell of the expected type holds: a finite number or the ID of an existing option, `null` when it is empty.
 * `undefined` if the column has another type or the cell holds anything else, even one more field: nobody may overwrite what Based cannot read.
 */
function cell(store: WorkspaceStore, rowID: string, column: PropertySchema | undefined, type: "number" | "select"): number | string | null | undefined {
  if (column?.type !== type) return undefined;
  const stored = store.blocks.get(rowID)?.values?.[column.id];
  if (!stored) return null;
  const value = raw(stored, type);
  if (canonicalStringify(stored) !== canonicalStringify(pv(type, value as never))) return undefined;
  if (type === "number") return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  return column.options?.find(o => o.id === value)?.id;
}

function proposal(store: WorkspaceStore, deal: DealItem, companyID: string, title: string, stages: PipelineInfo["stages"]): Change | undefined {
  const columns = store.databases.get(deal.pipelineID)?.properties ?? [];
  const change = (field: Change["field"], column: PropertySchema | undefined, type: "number" | "select", next: number | string, candidate: string, show: (now: number | string | null) => string): Change | undefined => {
    const now = cell(store, deal.rowID, column, type);
    if (!column || now === undefined) return;
    return { field, current: show(now), candidate, was: JSON.stringify(now), basis: JSON.stringify([companyID, deal.pipelineID, column.id, next]), same: now === next, write: { propertyID: column.id, value: type === "number" ? pv("number", next as number) : pv("select", next as string) } };
  };
  const optionName = (column: PropertySchema | undefined, id: number | string | null) => column?.options?.find(o => o.id === id)?.name.trim() || "Unassigned";
  const amount = amountTitle.exec(title);
  if (amount) {
    if (columns.filter(c => c.name.trim().toLowerCase() === "currency").length !== 1 || amount[1] !== deal.currency) return;
    const value = Number(amount[2] + (amount[3] ?? ""));
    return change("amount", columns.find(c => c.id === P.revenue), "number", value, deal.currency + " " + value, now => "Amount: " + (now === null ? "Unset" : deal.currency + " " + now));
  }
  const owner = ownerTitle.exec(title);
  if (owner) {
    const fields = columns.filter(c => c.name.trim().toLowerCase() === "owner"), field = fields[0];
    const choices = field?.options?.filter(c => c.name.trim().toLowerCase() === owner[1]!.toLowerCase()), choice = choices?.[0];
    if (fields.length !== 1 || choices?.length !== 1 || !choice?.name.trim()) return;
    return change("owner", field, "select", choice.id, choice.name.trim(), now => "Owner: " + optionName(field, now));
  }
  const matches = stages.filter(s => s.name.trim().toLowerCase() === title.toLowerCase()), stage = matches[0], column = columns.find(c => c.id === P.stage);
  return matches.length === 1 && stage ? change("stage", column, "select", stage.id, stage.name, now => optionName(column, now)) : undefined;
}

/** Who an address stands for. Evidence only counts for one known person at the company this address belongs to. */
function contacts(store: WorkspaceStore) {
  const { companies, people, pipelines } = overview(store), byEmail = peopleByEmail(store);
  const firms = new Map(companies.filter(c => !c.archived).map(c => [c.id, c]));
  const named = (address: string | undefined) => byEmail.get(normalizeEmail(address ?? "") ?? "") ?? [];
  const match = (address: string | undefined): { p: PersonItem; companyID: string } | undefined => {
    const found = named(address), p = found[0], domain = domainOfEmail(normalizeEmail(address ?? "") ?? "");
    if (found.length !== 1 || !p || p.source || p.archived || !p.companyID || !domain || !isCompanyDomain(domain) ||
        !firms.get(p.companyID)?.domains.includes(domain) || isTrashed(store, p.id) || isTrashed(store, p.companyID)) return;
    return { p, companyID: p.companyID };
  };
  return { people, pipelines, named, match };
}

/** Every record a deal belongs to. With more than one it is unclear whose evidence counts. */
const recordsOf = (store: WorkspaceStore, deal: DealItem): string[] => related(store.blocks.get(deal.rowID)!, P.record);

/** What a shown action says about its deal right now. Read again before anything is written: same person, and still the only open deal of that company alone. */
export function dealNow(store: WorkspaceStore, event: Encounter, personID: string, rowID: string): Change | "missing" | "outdated" {
  const open = deals(store, Date.now()).filter(d => d.state === "open"), deal = open.find(d => d.rowID === rowID);
  if (!deal) return "missing";
  const { match, pipelines } = contacts(store), known = match(event.email);
  if (known?.p.id !== personID || recordsOf(store, deal).join() !== known.companyID || open.filter(d => recordsOf(store, d).includes(known.companyID)).length !== 1) return "outdated";
  return proposal(store, deal, known.companyID, event.title.trim(), pipelines.find(p => p.id === deal.pipelineID)?.stages ?? []) ?? "outdated";
}

const pairBasis = (companyID: string, ...pair: PersonItem[]) => JSON.stringify([companyID, ...pair.map(p => [p.id, normalizeEmail(p.email ?? "")]).sort()]);

export const sourceKey = ({ source, atMs }: Encounter) => JSON.stringify([source?.kind, source?.id, atMs]);

/** What an item says, without names and titles that may change. */
function gist(item: ReviewAction | UnclearMatch): string {
  const deal = (d: ReviewAction["deal"]) => d && [d.rowID, d.field, d.current, d.candidate, d.was, d.basis];
  if ("candidates" in item) return JSON.stringify([item.reason, normalizeEmail(item.event.email), item.candidates.map(c => [c.id, deal(c.deal)])]);
  return JSON.stringify([item.colleague && [[item.person.id, item.colleague.id].sort(), item.colleague.basis], item.deal && [item.person.id, deal(item.deal)]]);
}

/**
 * The same source, looked at again: what it suggests now, if that is still exactly this item. Callers use the returned item and
 * nothing of the one they were given.
 */
export function offeredNow<T extends ReviewAction | UnclearMatch>(store: WorkspaceStore, item: T, decided: Decisions): T | undefined {
  const { event, seen = [event] } = item;
  if (!event.source) return undefined;
  const events = reread(store, event.source.kind === "call" ? [event] : seen).filter(e => sourceKey(e) === sourceKey(event));
  const { actions, unclear } = review(store, events, decided, Infinity);
  return [...actions, ...unclear].find(now => gist(now) === gist(item)) as T | undefined;
}

/** A shared event is evidence to review, never a reason to update a record automatically. */
export function review(store: WorkspaceStore, seen: readonly Encounter[], decided: Decisions, max = REVIEW_MAX): { actions: ReviewAction[]; unclear: UnclearMatch[] } {
  const unclear: UnclearMatch[] = [];
  const events = currentEncounters(seen).filter(e => e.source);
  if (!events.length) return { actions: [], unclear };
  const { named, match, pipelines } = contacts(store);
  const bySource = new Map<string, Encounter[]>();
  for (const e of events) bySource.set(sourceKey(e), [...(bySource.get(sourceKey(e)) ?? []), e]);
  const from = (event: Encounter) => {
    const group = bySource.get(sourceKey(event))!;
    return group.length > 1 ? { event, seen: group } : { event };
  };
  const peers = new Map<string, PersonItem>();
  const result: ReviewAction[] = [];
  const emitted = new Set<string>();
  // Whose company a source speaks for: null once it names several, or someone who is not clear. No deal then.
  const sourceCompany = new Map<string, string | null>();
  const matches = events.sort((a, b) => b.atMs - a.atMs).flatMap(event => {
    const email = normalizeEmail(event.email);
    const found = named(event.email);
    if (found.length > 1) sourceCompany.set(sourceKey(event), null);
    if (email && found.length > 1 && !emitted.has(email) && !decided.has(["match", email], event)) {
      emitted.add(email);
      unclear.push({ ...from(event), reason: "person", candidates: found.map(({ id, name }) => ({ id, name })) });
    }
    const known = match(event.email);
    return known ? [{ event, ...known }] : [];
  });
  if (!matches.length) return { actions: [], unclear: unclear.slice(0, max) };
  const companyIDs = new Set(matches.map(m => m.companyID));
  for (const { event, companyID } of matches) {
    const key = sourceKey(event);
    sourceCompany.set(key, sourceCompany.has(key) && sourceCompany.get(key) !== companyID ? null : companyID);
  }
  const open = new Map<string, DealItem[]>();
  const subjects = new Set(matches.map(m => m.event.title.trim().toLowerCase()));
  const stageMatch = pipelines.some(p => p.tracks === "company" && p.stages.some(s => subjects.has(s.name.trim().toLowerCase())));
  const explicit = matches.some(({ event }) => amountTitle.test(event.title.trim()) || ownerTitle.test(event.title.trim()));
  for (const deal of stageMatch || explicit ? deals(store, Date.now()) : []) {
    if (deal.state !== "open") continue;
    for (const id of recordsOf(store, deal)) if (companyIDs.has(id)) open.set(id, [...(open.get(id) ?? []), deal]);
  }
  for (const { event, p, companyID } of matches) {
    const key = JSON.stringify([companyID, event.source!.kind, event.source!.id, event.atMs]);
    const peer = peers.get(key);
    const person = { id: p.id, name: p.name };
    if (!peer) peers.set(key, p);
    else if (p.id !== peer.id) {
      const [a, b] = [p.id, peer.id].sort() as [string, string], pair = JSON.stringify([a, b]);
      if (!emitted.has(pair) && !decided.has(relationOf(a, b), event)) {
        if (!relationsOf(store, p.id).some(r => r.personID === peer.id)) result.push({ ...from(event), person, colleague: { id: peer.id, name: peer.name, basis: pairBasis(companyID, p, peer) } });
        emitted.add(pair);
      }
    }
    if (sourceCompany.get(sourceKey(event)) === companyID) {
      const own = open.get(companyID) ?? [], clear = own.length === 1 && recordsOf(store, own[0]!).length === 1;
      const possible = own.flatMap(deal => {
        const stages = pipelines.find(v => v.id === deal.pipelineID)?.stages ?? [];
        const change = proposal(store, deal, companyID, event.title.trim(), stages);
        const changeKey = JSON.stringify([deal.rowID, change?.field]);
        // The newest evidence for a field settles it, also once it is applied or dismissed
        if (!change || emitted.has(changeKey)) return [];
        emitted.add(changeKey);
        const { field, current, candidate, was, basis } = change;
        if (change.same || event.atMs < decided.newest(deal.rowID, field) || decided.has(["deal", deal.rowID, field, candidate], event)) return [];
        return [{ rowID: deal.rowID, title: deal.title, pipeline: deal.pipelineName, stage: deal.stage ?? "Unassigned", field, current, candidate, was, basis }];
      });
      if (clear) result.push(...possible.map(deal => ({ ...from(event), person, deal })));
      else if (possible.length) unclear.push({ ...from(event), reason: "deal", candidates: possible.map(deal => ({ id: deal.rowID, name: deal.title, deal })) });
    }
    if (result.length >= max) break;
  }
  return { actions: result.slice(0, max), unclear: unclear.slice(0, max) };
}
