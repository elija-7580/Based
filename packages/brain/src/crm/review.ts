// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { type WorkspaceStore, isTrashed } from "@based/core";
import { domainOfEmail, isCompanyDomain, normalizeEmail } from "./domains.js";
import { overview, type PersonItem } from "./customers.js";
import { currentEncounters, relationsOf, type Encounter } from "./relations.js";
import { deals, type DealItem } from "./sales.js";

export interface ReviewAction {
  event: Encounter;
  person: { id: string; name: string };
  colleague?: { id: string; name: string };
  deal?: { rowID: string; title: string; pipeline: string; stage: string; field: "stage" | "amount" | "owner"; current: string; candidate: string };
}

// A subject is untrusted. Only explicit, fully matched values in the deal's own
// currency or owner choices are eligible for review. Never resolve a person by name.
const amountTitle = /^Deal amount: ([A-Z]{3}) (0|[1-9]\d{0,11})(\.\d{1,2})?$/;
const ownerTitle = /^Deal owner: (.{1,80})$/;

function proposal(store: WorkspaceStore, deal: DealItem, title: string, stages: readonly { name: string }[]) {
  const columns = store.databases.get(deal.pipelineID)?.properties ?? [];
  const amount = amountTitle.exec(title);
  if (amount) {
    if (columns.filter(c => c.name.trim().toLowerCase() === "currency").length !== 1 || amount[1] !== deal.currency) return;
    const value = Number(amount[2] + (amount[3] ?? ""));
    if (value === deal.amount) return;
    const previous = deal.amount === undefined ? "Unset" : deal.currency + " " + deal.amount;
    return { field: "amount", current: "Amount: " + previous, candidate: deal.currency + " " + value } as const;
  }
  const owner = ownerTitle.exec(title);
  if (owner) {
    const fields = columns.filter(c => c.name.trim().toLowerCase() === "owner");
    if (fields.length !== 1 || fields[0]?.type !== "select") return;
    const choices = fields[0].options?.filter(c => c.name.trim().toLowerCase() === owner[1]!.toLowerCase());
    if (choices?.length !== 1 || !choices[0]?.name.trim() || choices[0].name.trim() === deal.owner) return;
    return { field: "owner", current: "Owner: " + (deal.owner ?? "Unassigned"), candidate: choices[0].name.trim() } as const;
  }
  const matches = stages.filter(s => s.name.trim().toLowerCase() === title.toLowerCase());
  if (matches.length === 1 && matches[0] && matches[0].name !== deal.stage) {
    return { field: "stage", current: deal.stage ?? "Unassigned", candidate: matches[0].name } as const;
  }
}

/** A shared event is evidence to review, never a reason to update a record automatically. */
export function reviewActions(store: WorkspaceStore, seen: Encounter[]): ReviewAction[] {
  const events = currentEncounters(seen).filter(e => e.source);
  if (!events.length) return [];
  const { companies, people, pipelines } = overview(store);
  const firms = new Map(companies.filter(c => !c.archived).map(c => [c.id, c]));
  const byEmail = new Map<string, PersonItem | null>();
  for (const p of people) {
    const email = normalizeEmail(p.email ?? "");
    if (email) byEmail.set(email, byEmail.has(email) ? null : p);
  }
  const peers = new Map<string, PersonItem>();
  const result: ReviewAction[] = [];
  const emitted = new Set<string>();
  const matches = events.sort((a, b) => b.atMs - a.atMs).flatMap(event => {
    const email = normalizeEmail(event.email);
    const p = email && byEmail.get(email);
    const domain = email && domainOfEmail(email);
    if (!p || p.source || p.archived || !p.companyID || !domain || !isCompanyDomain(domain) ||
        !firms.get(p.companyID)?.domains.includes(domain) || isTrashed(store, p.id)) return [];
    return [{ event, p, companyID: p.companyID }];
  });
  if (!matches.length) return [];
  const companyIDs = new Set(matches.map(m => m.companyID));
  const sourceKey = (event: Encounter) => JSON.stringify([event.source!.kind, event.source!.id, event.atMs]);
  const sourceCompany = new Map<string, string | null>();
  for (const { event, companyID } of matches) {
    const key = sourceKey(event);
    sourceCompany.set(key, sourceCompany.has(key) && sourceCompany.get(key) !== companyID ? null : companyID);
  }
  const open = new Map<string, ReturnType<typeof deals>[number] | null>();
  const subjects = new Set(matches.map(m => m.event.title.trim().toLowerCase()));
  const stageMatch = pipelines.some(p => p.tracks === "company" && p.stages.some(s => subjects.has(s.name.trim().toLowerCase())));
  const explicit = matches.some(({ event }) => amountTitle.test(event.title.trim()) || ownerTitle.test(event.title.trim()));
  for (const deal of stageMatch || explicit ? deals(store, Date.now()) : []) {
    if (deal.state !== "open" || !deal.recordID || !companyIDs.has(deal.recordID)) continue;
    open.set(deal.recordID, open.has(deal.recordID) ? null : deal);
  }
  for (const { event, p, companyID } of matches) {
    const key = JSON.stringify([companyID, event.source!.kind, event.source!.id, event.atMs]);
    const peer = peers.get(key);
    const person = { id: p.id, name: p.name };
    if (!peer) peers.set(key, p);
    else if (p.id !== peer.id) {
      const pair = JSON.stringify([p.id, peer.id].sort());
      if (!emitted.has(pair) && !relationsOf(store, p.id).some(r => r.personID === peer.id)) {
        result.push({ event, person, colleague: { id: peer.id, name: peer.name } });
      }
      emitted.add(pair);
    }
    const deal = open.get(companyID);
    if (deal && sourceCompany.get(sourceKey(event)) === companyID) {
      const stages = pipelines.find(v => v.id === deal.pipelineID)?.stages ?? [];
      const change = proposal(store, deal, event.title.trim(), stages);
      const changeKey = JSON.stringify([deal.rowID, change?.field]);
      if (change && !emitted.has(changeKey)) {
        result.push({ event, person, deal: { rowID: deal.rowID, title: deal.title, pipeline: deal.pipelineName, stage: deal.stage ?? "Unassigned", ...change } });
        emitted.add(changeKey);
      }
    }
    if (result.length >= 8) break;
  }
  return result.slice(0, 8);
}
