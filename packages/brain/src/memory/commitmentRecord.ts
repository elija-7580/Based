// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import {
  derivedID, isTrashed, makeBlock, resolveDate, sortKeys, titleOf, WORKSPACE_TASKS_DATABASE_ID,
  type BlockProps, type DateValue, type Tx, type WorkspaceStore,
} from "@based/core";
import { z } from "zod";
import { toMs } from "../agents/records.js";
import { dueRule, hiddenOnHome } from "../home/due.js";

// One workspace-private record per task. Never copy a sender, subject, excerpt or account name
// into the task or a prompt. Reconstruct evidence from the currently readable sources only.
// Purpose, template and edited draft are the owner's own words, so they may be stored here.
const TYPE = "agentCommitment";
const recordID = (id: string) => derivedID(TYPE, id);

const decision = z.looseObject({
  key: z.string(), choice: z.enum(["accept", "keep", "separate", "later"]), atMs: z.number(), runID: z.string().optional(),
  before: z.string(), after: z.string(), evidence: z.array(z.string()),
});
const follow = z.looseObject({
  sinceMs: z.number(), dueMs: z.number(), channels: z.array(z.string()), runID: z.string().optional(),
  discardedAtDueMs: z.number().optional(),
  contact: z.string().optional(), project: z.string().optional(), period: z.string().optional(), thread: z.string().optional(),
  // The contact was a live CRM person at the start. If that person is missing later, nothing is prepared for them.
  crm: z.boolean().optional(),
  // Opaque hash of the source message. Its address stays in the source.
  origin: z.string().optional(),
  purpose: z.string().optional(), deal: z.string().optional(), template: z.string().optional(), channel: z.string().optional(),
  // An edited draft belongs to one waiting period only.
  draft: z.looseObject({ text: z.string(), sinceMs: z.number() }).optional(),
  ignored: z.array(z.string()).optional(),
  confirmations: z.array(z.looseObject({ sinceMs: z.number(), dueMs: z.number(), sentMs: z.number(), runID: z.string().optional() })).optional(),
  state: z.enum(["waiting", "paused", "done", "answered"]),
});
const agreement = z.looseObject({ v: z.literal(1), taskRowID: z.string(), decisions: z.array(decision), follow: follow.optional() });
export type Agreement = z.infer<typeof agreement>;
export type Decision = z.infer<typeof decision>;
export type Follow = z.infer<typeof follow>;
export interface OpenTask { taskRowID: string; title: string; currentMs: number | undefined }

export const ownsWorkspace = (s: WorkspaceStore): boolean => s.userID === "me" || (!!s.userID && s.userID === s.workspace.ownerID);

export const hasAgreementRecord = (store: WorkspaceStore, taskRowID: string): boolean => store.blocks.has(recordID(taskRowID));

export function readAgreement(store: WorkspaceStore, taskRowID: string): Agreement | undefined {
  const b = store.blocks.get(recordID(taskRowID));
  if (!b || b.type !== TYPE || b.parent !== "w" || b.trashedAt !== undefined) return;
  const a = agreement.safeParse(b.props?.commitment);
  return a.success && a.data.taskRowID === taskRowID ? a.data : undefined;
}

export function* savedAgreements(store: WorkspaceStore): Generator<Agreement> {
  if (!ownsWorkspace(store)) return;
  for (const id of store.rootIDs(TYPE)) {
    const row = (store.blocks.get(id)?.props?.commitment as { taskRowID?: unknown } | undefined)?.taskRowID;
    if (typeof row !== "string" || id !== recordID(row)) continue;
    const a = readAgreement(store, row);
    if (a) yield a;
  }
}

export function writeAgreement(store: WorkspaceStore, tx: Tx, a: Agreement): void {
  const id = recordID(a.taskRowID);
  const props = { commitment: a } as unknown as BlockProps;
  if (store.blocks.has(id)) tx.update(id, b => { b.props = { ...b.props, ...props }; });
  else {
    const [sk] = sortKeys(store, "w", { kind: "end" }, 1);
    tx.put({ kind: "block", data: makeBlock({ id, type: TYPE, parent: "w", sk: sk!, props, createdBy: store.userID }, store.now()) });
  }
}

export function openTask(store: WorkspaceStore, taskRowID: string): OpenTask | undefined {
  const row = store.blocks.get(taskRowID);
  const db = store.databases.get(WORKSPACE_TASKS_DATABASE_ID);
  if (!db || !row || row.parent !== "d:" + db.id || row.props?.isTemplate || isTrashed(store, taskRowID) || hiddenOnHome(store, db)) return;
  const rule = dueRule(db);
  if (!rule || rule.isDone(row)) return;
  const d = (row.values?.[rule.date.id] as { date?: { _0?: DateValue } } | undefined)?.date?._0;
  const currentMs = d && Number.isFinite(d.start) && d.end === undefined ? toMs(resolveDate(d).start) : undefined;
  return { taskRowID, title: titleOf(store, taskRowID), currentMs };
}
