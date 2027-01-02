// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// A mail on Monday, a reminder on Thursday. All people and messages are invented, nothing is sent.
import { pv, setValue } from "@based/core";
import { addEntry, createContact, createPipeline, P } from "../src/crm/customers.js";
import type { BriefingItem, BriefingSource } from "../src/home/sourceState.js";
import { readAgreement } from "../src/memory/commitmentRecord.js";
import { changeCommitment, commitmentLines, commitmentStates, type CommitmentAction } from "../src/memory/commitments.js";
import { commitmentWorkspace, DAY, FRIDAY } from "./commitment-fixture.js";

export const START = +new Date(2027, 0, 4, 10);
export const THURSDAY = +new Date(2027, 0, 7, 10);
export const OFFER = "based://mail/offer";

export type Change = CommitmentAction extends infer A ? A extends CommitmentAction ? Omit<A, "taskRowID"> : never : never;

export function setup(over: Partial<BriefingItem> = {}, deadlineMs = FRIDAY) {
  const t = commitmentWorkspace(START);
  const [anna, other] = [0, 1].map(() => createContact(t.store, { name: "Anna Berg", linkCompany: false }).id) as [string, string];
  const taskRowID = t.task("Send proposal", deadlineMs);
  const asked = t.message("asked", "Offer 4711", { href: OFFER, direction: "out", taskRowID, contactID: anna, ...over });
  const mail: BriefingItem[] = [asked], chat: BriefingItem[] = [];
  const sources = [t.channel("mail", mail), t.channel("chat", chat)];
  const state = (nowMs = THURSDAY, from: BriefingSource[] = sources, store = t.store) =>
    commitmentStates(store, from, nowMs).find(s => s.taskRowID === taskRowID)?.followUp;
  const lines = (nowMs = THURSDAY, from: BriefingSource[] = sources) => commitmentLines(commitmentStates(t.store, from, nowMs));
  const change = (action: Change, nowMs = THURSDAY, from: BriefingSource[] = sources) =>
    changeCommitment(t.store, from, nowMs, { ...action, taskRowID } as CommitmentAction);
  const follow = (more: Partial<Extract<Change, { op: "follow" }>> = {}, from: BriefingSource[] = sources) =>
    change({ op: "follow", dueMs: THURSDAY, ...more }, START, from);
  const reply = (id: string, title: string, more: Partial<BriefingItem> = {}) =>
    t.message(id, title, { taskRowID, contactID: anna, atMs: START + 2 * DAY, ...more });
  const saved = () => readAgreement(t.store, taskRowID)?.follow;
  return { ...t, anna, other, taskRowID, asked, mail, chat, sources, state, lines, change, follow, reply, saved };
}

/** The same task with one deal for each of the two people. */
export function sales() {
  const t = setup();
  const pipeline = createPipeline(t.store, "Sales", "contact");
  const deal = (personID: string): string => {
    const added = addEntry(t.store, pipeline.id, personID);
    if ("error" in added) throw new Error(added.error);
    return added.rowID;
  };
  const dealID = deal(t.anna), foreignID = deal(t.other);
  setValue(t.store, dealID, P.next, pv("text", "Call Anna"));
  return { ...t, dealID, foreignID };
}
