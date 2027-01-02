// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { type PropertyValue, type WorkspaceStore, isTrashed } from "@based/core";
import { domainOfEmail, isCompanyDomain, normalizeEmail } from "./domains.js";
import { listPipelines, overview, P, pv, type PersonItem, type PipelineInfo } from "./customers.js";
import type { Decided } from "./decisions.js";
import { currentEncounters, relationsOf, type Encounter } from "./relations.js";
import { deals, type DealItem } from "./sales.js";

export interface ReviewAction {
  event: Encounter;
  person: { id: string; name: string };
  colleague?: { id: string; name: string };
  deal?: { rowID: string; title: string; pipeline: string; stage: string; field: "stage" | "amount" | "owner"; current: string; candidate: string };
}

/** Evidence that fits more than one record. Shown as a choice, never as a ready suggestion. */
export interface UnclearMatch {
  event: Encounter;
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
  /** The deal already has this value. Still counts: older evidence for the same field is out of date. */
  same: boolean;
  write: { propertyID: string; value: PropertyValue };
}

function proposal(store: WorkspaceStore, deal: DealItem, title: string, stages: PipelineInfo["stages"]): Change | undefined {
  const columns = store.databases.get(deal.pipelineID)?.properties ?? [];
  const amount = amountTitle.exec(title);
  if (amount) {
    if (columns.filter(c => c.name.trim().toLowerCase() === "currency").length !== 1 || amount[1] !== deal.currency) return;
    const value = Number(amount[2] + (amount[3] ?? ""));
    const previous = deal.amount === undefined ? "Unset" : deal.currency + " " + deal.amount;
    return { field: "amount", current: "Amount: " + previous, candidate: deal.currency + " " + value, same: value === deal.amount, write: { propertyID: P.revenue, value: pv("number", value) } };
  }
  const owner = ownerTitle.exec(title);
  if (owner) {
    const fields = columns.filter(c => c.name.trim().toLowerCase() === "owner"), field = fields[0];
    if (fields.length !== 1 || field?.type !== "select") return;
    const choices = field.options?.filter(c => c.name.trim().toLowerCase() === owner[1]!.toLowerCase()), choice = choices?.[0];
    if (choices?.length !== 1 || !choice?.name.trim()) return;
    const name = choice.name.trim();
    return { field: "owner", current: "Owner: " + (deal.owner ?? "Unassigned"), candidate: name, same: name === deal.owner, write: { propertyID: field.id, value: pv("select", choice.id) } };
  }
  const matches = stages.filter(s => s.name.trim().toLowerCase() === title.toLowerCase()), stage = matches[0];
  if (matches.length !== 1 || !stage) return;
  return { field: "stage", current: deal.stage ?? "Unassigned", candidate: stage.name, same: stage.name === deal.stage, write: { propertyID: P.stage, value: pv("select", stage.id) } };
}

/** What this title says about one open deal right now. Read again before anything is written. */
export function dealChange(store: WorkspaceStore, rowID: string, title: string): Change | undefined {
  const deal = deals(store, Date.now()).find(d => d.rowID === rowID && d.state === "open");
  return deal && proposal(store, deal, title.trim(), listPipelines(store).find(p => p.id === deal.pipelineID)?.stages ?? []);
}

/** A shared event is evidence to review, never a reason to update a record automatically. */
export function review(store: WorkspaceStore, seen: readonly Encounter[], decided: Decided): { actions: ReviewAction[]; unclear: UnclearMatch[] } {
  const unclear: UnclearMatch[] = [];
  const events = currentEncounters(seen).filter(e => e.source);
  if (!events.length) return { actions: [], unclear };
  const { companies, people, pipelines } = overview(store);
  const firms = new Map(companies.filter(c => !c.archived).map(c => [c.id, c]));
  const byEmail = new Map<string, PersonItem[]>();
  for (const p of people) {
    const email = normalizeEmail(p.email ?? "");
    if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), p]);
  }
  const peers = new Map<string, PersonItem>();
  const result: ReviewAction[] = [];
  const emitted = new Set<string>();
  const matches = events.sort((a, b) => b.atMs - a.atMs).flatMap(event => {
    const email = normalizeEmail(event.email);
    const found = (email && byEmail.get(email)) || [];
    if (email && found.length > 1 && !emitted.has(email) && !decided(["match", email], event.source)) {
      emitted.add(email);
      unclear.push({ event, reason: "person", candidates: found.map(({ id, name }) => ({ id, name })) });
    }
    const p = found.length === 1 ? found[0] : undefined;
    const domain = email && domainOfEmail(email);
    if (!p || p.source || p.archived || !p.companyID || !domain || !isCompanyDomain(domain) ||
        !firms.get(p.companyID)?.domains.includes(domain) || isTrashed(store, p.id)) return [];
    return [{ event, p, companyID: p.companyID }];
  });
  if (!matches.length) return { actions: [], unclear: unclear.slice(0, REVIEW_MAX) };
  const companyIDs = new Set(matches.map(m => m.companyID));
  const sourceKey = (event: Encounter) => JSON.stringify([event.source!.kind, event.source!.id, event.atMs]);
  const sourceCompany = new Map<string, string | null>();
  for (const { event, companyID } of matches) {
    const key = sourceKey(event);
    sourceCompany.set(key, sourceCompany.has(key) && sourceCompany.get(key) !== companyID ? null : companyID);
  }
  const open = new Map<string, DealItem[]>();
  const subjects = new Set(matches.map(m => m.event.title.trim().toLowerCase()));
  const stageMatch = pipelines.some(p => p.tracks === "company" && p.stages.some(s => subjects.has(s.name.trim().toLowerCase())));
  const explicit = matches.some(({ event }) => amountTitle.test(event.title.trim()) || ownerTitle.test(event.title.trim()));
  for (const deal of stageMatch || explicit ? deals(store, Date.now()) : []) {
    if (deal.state !== "open" || !deal.recordID || !companyIDs.has(deal.recordID)) continue;
    open.set(deal.recordID, [...(open.get(deal.recordID) ?? []), deal]);
  }
  for (const { event, p, companyID } of matches) {
    const key = JSON.stringify([companyID, event.source!.kind, event.source!.id, event.atMs]);
    const peer = peers.get(key);
    const person = { id: p.id, name: p.name };
    if (!peer) peers.set(key, p);
    else if (p.id !== peer.id) {
      const [a, b] = [p.id, peer.id].sort() as [string, string], pair = JSON.stringify([a, b]);
      if (!emitted.has(pair) && !decided(["relation", a, b], event.source)) {
        if (!relationsOf(store, p.id).some(r => r.personID === peer.id)) result.push({ event, person, colleague: { id: peer.id, name: peer.name } });
        emitted.add(pair);
      }
    }
    if (sourceCompany.get(sourceKey(event)) === companyID) {
      const possible = (open.get(companyID) ?? []).flatMap(deal => {
        const stages = pipelines.find(v => v.id === deal.pipelineID)?.stages ?? [];
        const change = proposal(store, deal, event.title.trim(), stages);
        const changeKey = JSON.stringify([deal.rowID, change?.field]);
        // The newest evidence for a field settles it, also once it is applied or dismissed
        if (!change || emitted.has(changeKey)) return [];
        emitted.add(changeKey);
        const { field, current, candidate } = change;
        if (change.same || decided(["deal", deal.rowID, field, candidate], event.source)) return [];
        return [{ rowID: deal.rowID, title: deal.title, pipeline: deal.pipelineName, stage: deal.stage ?? "Unassigned", field, current, candidate }];
      });
      if (open.get(companyID)?.length === 1) result.push(...possible.map(deal => ({ event, person, deal })));
      else if (possible.length) unclear.push({ event, reason: "deal", candidates: possible.map(deal => ({ id: deal.rowID, name: deal.title, deal })) });
    }
    if (result.length >= REVIEW_MAX) break;
  }
  return { actions: result.slice(0, REVIEW_MAX), unclear: unclear.slice(0, REVIEW_MAX) };
}
