// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { AgentSnapshot } from "@based/brain";
import { canonicalStringify, derivedID } from "@based/core";
import { isGuest } from "../shell/guest.js";
import type { PageReplica, StoreClient } from "../worker/client.js";

type Artifact = "result" | "commit" | "document" | "page";
export interface ManualCheck {
  source: "manual";
  verdict: "confirmed" | "failed";
  note: string;
  artifact: Artifact;
  revision: string;
}
interface Receipt extends ManualCheck {
  runID: string;
  criterionID: string;
  version: string;
  checkedAt: number;
  outdated?: boolean;
}

export interface Criterion {
  id: string;
  title: string;
  step: string;
  planID: string;
  runID: string;
  version?: string;
  result?: string;
  receipt?: Receipt;
  previous: readonly Receipt[];
  status: "unchecked" | "stale" | "confirmed" | "failed";
}

/** Never consume annotations in model output, plan nodes or externally reported run fields as evidence. */
function criteria(snap: AgentSnapshot, planID: string, runID: string | undefined, notes: ReadonlyMap<string, readonly Receipt[]>): Criterion[] {
  const plan = snap.plans?.find(p => p.id === planID);
  if (!plan) return [];
  const projectID = plan.data.projectID;
  if (projectID && !snap.projects.some(p => p.id === projectID && p.data.status === "active")) return [];
  const nodes = plan.data.nodes.filter(n => (!runID || n.runID === runID) && Array.isArray(n.acceptance) && n.acceptance.length);
  if (!nodes.length) return [];
  const runs = new Map(snap.runs.map(r => [r.id, r]));
  return nodes.flatMap(node => {
    const run = node.runID && runs.get(node.runID);
    if (!run || run.data.planID !== plan.id || run.data.planNodeID !== node.id || run.data.projectID !== projectID) return [];
    const d = run.data;
    const result = plan.data.status === "started" && d.status === "done" && typeof d.result === "string" && d.result.trim() ? d.result : undefined;
    const version = result && derivedID("run-output", JSON.stringify([run.id, run.createdAt, run.updatedAt, d.startedAt, d.endedAt, d.retryCount, d.autoRetries, node.title, node.instructions, result]));
    // Store.cleanNodes deduplicates entries. Derive IDs by content, so a reordered list cannot transfer a mark.
    const labels = new Set(node.acceptance!.filter((a): a is string => typeof a === "string" && !!a.trim()).map(a => a.trim()));
    return [...labels].map((title): Criterion => {
      const id = derivedID("acceptance", JSON.stringify([projectID, plan.id, plan.createdAt, node.id, title]));
      const history = notes.get(id) ?? [];
      const receipt = history.at(-1);
      const status = !receipt ? "unchecked" : receipt.outdated || receipt.runID !== run.id || receipt.version !== version ? "stale" : receipt.verdict;
      return { id, title, step: node.title, planID, runID: run.id, version, result, receipt, previous: history.slice(0, -1), status };
    });
  });
}

export function validCheck(check: ManualCheck): boolean {
  if (check.source !== "manual" || !["confirmed", "failed"].includes(check.verdict) || !check.note.trim() || check.note.length > 2000) return false;
  const ref = check.revision.trim();
  if (check.artifact === "result") return !ref;
  if (check.artifact === "commit") return /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(ref);
  return (check.artifact === "page" || check.artifact === "document") && !!ref && ref.length <= 256;
}

export function pageRevision(page: PageReplica) {
  const { store, pageID } = page;
  const root = store.blocks.get(pageID);
  if (!root || root.type !== "page" || root.trashedAt !== undefined) return "";
  const pending = [pageID], seen = new Set<string>(), blocks = [];
  while (pending.length) {
    const id = pending.pop()!;
    if (seen.has(id)) return "";
    seen.add(id);
    const block = store.blocks.get(id);
    if (!block || block.trashedAt !== undefined) continue;
    blocks.push(block);
    for (const child of store.children("b:" + id)) pending.push(child);
  }
  return pageID + " · " + derivedID("review-page", canonicalStringify(blocks));
}

/** One in-memory notebook per live client, never shared with an agent, the server, or another tab. */
function createNotebook(client: StoreClient) {
  const notes = new Map<string, readonly Receipt[]>();
  const listeners = new Set<() => void>();
  const watching = new Map<string, () => void>();
  let revision = 0;
  const notify = () => { revision++; listeners.forEach(fn => fn()); };
  const read = (planID: string, runID?: string) => {
    const { agents, status, ready } = client.getState();
    if (!ready || isGuest() || status.state === "readonly" || !agents) return [];
    // Revocation also applies to the observation text in earlier reviews. Never
    // promote an older receipt if the most recent one has become inaccessible.
    const { titles } = client.getState();
    const visible = (entry: Receipt) => entry.artifact !== "page" || titles.has(entry.revision.split(" · ")[0]!);
    return criteria(agents, planID, runID, notes).map(item => {
      const previous = item.previous.filter(visible);
      if (item.receipt && !visible(item.receipt)) {
        const { receipt: _hidden, ...rest } = item;
        return { ...rest, previous, status: "unchecked" as const };
      }
      return { ...item, previous };
    });
  };
  return {
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    revision: () => revision,
    read,
    record(shown: Criterion, check: ManualCheck, page?: PageReplica): boolean {
      if (check.artifact === "page" && (!page || !client.getState().titles.has(page.pageID) || pageRevision(page) !== check.revision)) return false;
      if (!validCheck(check) || !shown.version || !shown.runID) return false;
      const current = read(shown.planID, shown.runID).find(c => c.id === shown.id);
      if (!current || current.version !== shown.version || current.result !== shown.result || current.receipt !== shown.receipt) return false;
      watching.get(shown.id)?.();
      const receipt: Receipt = { source: "manual", note: check.note.trim(), verdict: check.verdict, artifact: check.artifact,
        revision: check.revision.trim(), runID: shown.runID, criterionID: shown.id, version: shown.version, checkedAt: Date.now() };
      notes.set(shown.id, [...(notes.get(shown.id) ?? []), receipt]);
      if (page && check.artifact === "page") {
        const release = page.hold();
        const stop = () => { unobserve(); unsubscribe(); release(); watching.delete(shown.id); };
        const expire = () => {
          stop();
          notes.set(shown.id, [...notes.get(shown.id)!.slice(0, -1), { ...receipt, outdated: true }]);
          notify();
        };
        const unobserve = page.store.observe(() => { if (pageRevision(page) !== receipt.revision) expire(); });
        const unsubscribe = client.subscribe(() => {
          if (!client.getState().titles.has(page.pageID) || !read(shown.planID, shown.runID).some(c => c.id === shown.id && c.version === shown.version)) expire();
        });
        watching.set(shown.id, stop);
      }
      notify();
      return true;
    },
  };
}

const notebooks = new WeakMap<StoreClient, ReturnType<typeof createNotebook>>();
export function manualChecks(client: StoreClient) {
  let book = notebooks.get(client);
  if (!book) { book = createNotebook(client); notebooks.set(client, book); }
  return book;
}
