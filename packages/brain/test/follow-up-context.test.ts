// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// A confirmation belongs to the person, deal, source and channel the user has seen. Invented data, nothing is sent.
import { deleteForever, pv, setValue, trashPages } from "@based/core";
import { describe, expect, it } from "vitest";
import { P, updateRecord } from "../src/crm/customers.js";
import { readAgreement, writeAgreement } from "../src/memory/commitmentRecord.js";
import { dailyOverview } from "../src/tools/dailyOverview.js";
import { DAY, HOUR } from "./commitment-fixture.js";
import { OFFER, sales, setup, START, THURSDAY, type Change } from "./follow-up-fixture.js";

type Follow = ReturnType<typeof setup>;
type Sales = ReturnType<typeof sales>;

const AGAIN = "based://mail/again";
const LATER = THURSDAY + HOUR;

/** Every action that refers to a draft the user has seen, with the message it fails with when that draft is out of date. */
const withKey = (key: string): [Change, RegExp][] => [
  [{ op: "confirm_sent", key, sentMs: THURSDAY, dueMs: THURSDAY + 7 * DAY }, /Review the current follow-up and confirm/],
  [{ op: "edit", key, text: "Hi, one more question." }, /Review the current follow-up before editing/],
  [{ op: "discard", key }, /Review the current draft before discarding/],
];

function expectRejected(t: Follow, key: string): void {
  const before = JSON.stringify(t.saved());
  for (const [action, message] of withKey(key)) expect(() => t.change(action, LATER), action.op).toThrow(message);
  expect(JSON.stringify(t.saved())).toBe(before);
}

describe("a key belongs to what the user has seen", () => {
  const changes: [string, (t: Sales) => Change][] = [
    ["channel", () => ({ op: "details", channel: "chat" })],
    ["deal", () => ({ op: "details", dealID: "" })],
    ["purpose", () => ({ op: "details", purpose: "the Q2 offer" })],
  ];

  it.each(changes)("rejects an old confirmation, edit and discard after the %s changed", (_name, change) => {
    const t = sales();
    t.follow({ purpose: "the Q1 offer", channel: "mail", dealID: t.dealID });
    const old = t.state()!.key!;
    t.change(change(t));
    const key = t.state()!.key!;
    expect(key).not.toBe(old);
    expectRejected(t, old);
    t.change({ op: "confirm_sent", key, sentMs: THURSDAY, dueMs: THURSDAY + 7 * DAY }, LATER);
    expect(t.saved()).toMatchObject({ sinceMs: THURSDAY, confirmations: [{ sentMs: THURSDAY }] });
  });

  it("gets a new key for another channel even though the draft reads the same", () => {
    const t = setup();
    t.follow({ channel: "mail" });
    const mail = t.state()!;
    t.change({ op: "details", channel: "chat" });
    const chat = t.state()!;
    expect(chat.draft).toBe(mail.draft);
    expect(chat.key).not.toBe(mail.key);
  });

  const restarts: [string, (t: Follow) => Partial<Extract<Change, { op: "follow" }>>][] = [
    ["person", t => ({ contactID: t.other, source: AGAIN })],
    ["source message", t => ({ contactID: t.anna, source: OFFER })],
  ];

  // Same start, same waiting period and same text, so only the person or the source differs.
  it.each(restarts)("rejects the old key after starting again with another %s", (_name, next) => {
    const t = setup();
    t.mail.push(t.message("again", "Offer 4712", { href: AGAIN, direction: "out", taskRowID: t.taskRowID }));
    t.follow({ contactID: t.anna, source: AGAIN });
    const old = t.state()!;
    t.change({ op: "done" }, START);
    t.follow(next(t));
    const current = t.state()!;
    expect(current).toMatchObject({ status: "due", draft: old.draft });
    expect(current.key).not.toBe(old.key);
    expectRejected(t, old.key!);
  });

  it("keeps the key after a restart as long as nothing changed", () => {
    const t = sales();
    t.follow({ purpose: "the Q1 offer", channel: "mail", dealID: t.dealID });
    expect(t.state(THURSDAY, t.sources, t.open())?.key).toBe(t.state()!.key);
  });
});

describe("a person or deal that is gone", () => {
  const person = /The linked person was archived or removed/, deal = /The linked deal is gone or belongs to someone else/;
  const withdrawals: [string, RegExp, (t: Sales) => void][] = [
    ["the person is archived", person, t => { updateRecord(t.store, t.anna, { archived: true }); }],
    ["the person is in the Trash", person, t => { trashPages(t.store, [t.anna]); }],
    ["the person is deleted forever", person, t => { deleteForever(t.store, [t.anna]); }],
    ["the deal is in the Trash", deal, t => { trashPages(t.store, [t.dealID]); }],
    ["the deal is deleted forever", deal, t => { deleteForever(t.store, [t.dealID]); }],
    ["the deal belongs to someone else now", deal, t => { setValue(t.store, t.dealID, P.record, pv("relation", [t.other])); }],
  ];

  it.each(withdrawals)("prepares and confirms nothing when %s", (_name, reason, withdraw) => {
    const t = sales();
    t.follow({ purpose: "the Q1 offer", channel: "mail", dealID: t.dealID });
    const old = t.state()!.key!;
    withdraw(t);
    const state = t.state()!;
    expect(state.status).toBe("unknown");
    expect(state.reason).toMatch(reason);
    for (const field of ["key", "draft", "review", "deal"]) expect(state, field).not.toHaveProperty(field);
    expect("contact" in state).toBe(reason === deal);
    const lines = t.lines().join("\n");
    expect(lines).toMatch(reason);
    expect(lines).not.toMatch(/Unsent draft|Follow-up key|Call Anna/);
    if (reason === person) expect(lines).not.toContain("Anna");
    expectRejected(t, old);
  });

  it("continues once the user clears the deal", () => {
    const t = sales();
    t.follow({ dealID: t.dealID });
    trashPages(t.store, [t.dealID]);
    t.change({ op: "details", dealID: "" });
    expect(t.state()).toMatchObject({ status: "due", contact: { id: t.anna }, draft: expect.any(String), key: expect.any(String) });
  });

  it("continues with another person after the user ended it", () => {
    const t = setup();
    t.follow();
    trashPages(t.store, [t.anna]);
    t.change({ op: "done" });
    t.mail.push(t.message("again", "Offer 4712", { href: AGAIN, direction: "out", taskRowID: t.taskRowID, contactID: t.other }));
    t.follow({ contactID: t.other });
    expect(t.state()).toMatchObject({ status: "due", contact: { id: t.other } });
  });

  it("still ends with the reply of an archived person", () => {
    const t = setup();
    t.follow();
    updateRecord(t.store, t.anna, { archived: true });
    t.chat.push(t.reply("chat", "Passt für mich, bestätigt."));
    expect(t.state()?.status).toBe("answered");
    expect(t.lines()).toEqual([]);
  });

  it("does not accept a confirmation after the mail source was withdrawn", () => {
    const t = setup();
    t.follow();
    const key = t.state()!.key!, chatOnly = t.sources.filter(s => s.source === "chat");
    expect(t.state(THURSDAY, chatOnly)).toMatchObject({ status: "unknown" });
    for (const [action, message] of withKey(key)) expect(() => t.change(action, LATER, chatOnly), action.op).toThrow(message);
  });
});

describe("follow-ups saved by an earlier version", () => {
  /** Earlier versions did not note whether the contact came from the CRM. */
  function saveAsBefore(t: Follow): void {
    const a = readAgreement(t.store, t.taskRowID)!;
    const old = { ...a.follow! };
    delete old.crm;
    t.store.transact("Older app", tx => writeAgreement(t.store, tx, { ...a, follow: old }));
  }

  it("continues for a person who is still there and stops once that person is in the Trash", () => {
    const t = setup();
    t.follow();
    saveAsBefore(t);
    expect(t.saved()).not.toHaveProperty("crm");
    expect(t.state()).toMatchObject({ status: "due", contact: { id: t.anna }, draft: expect.any(String) });
    trashPages(t.store, [t.anna]);
    expect(t.state()?.status).toBe("unknown");
    expect(t.state()).not.toHaveProperty("draft");
  });

  it("continues for a contact who never was in the CRM", () => {
    const t = setup({ contactID: "external-anna" });
    t.follow();
    expect(t.saved()).not.toHaveProperty("crm");
    expect(t.state()).toMatchObject({ status: "due", draft: expect.any(String) });
    expect(t.state()).not.toHaveProperty("contact");
  });
});

describe("the briefing names a task once", () => {
  const own = (text: string): string[] => text.split("\n").filter(l => /^- (\d{4}-\d{2}-\d{2} (\d{2}:\d{2} )?)?"Send proposal" \(/.test(l));

  it("shows the follow-up instead of the overdue row", () => {
    const t = setup();
    t.follow({ purpose: "the Q1 offer" });
    const shown = own(dailyOverview(t.store, THURSDAY, { sources: t.sources }));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain("Unsent draft");
  });

  it("names nothing but the task without access to mail and chat", () => {
    const t = sales();
    t.follow({ purpose: "the Q1 offer", channel: "mail", dealID: t.dealID });
    const text = dailyOverview(t.store, THURSDAY);
    expect(own(text)).toEqual(['- "Send proposal" (row id: ' + t.taskRowID + ") Follow-up due. Reply status unknown, because mail and chat were not checked here."]);
    for (const hidden of ["Q1 offer", OFFER, "Unsent draft", "Call Anna"]) expect(text).not.toContain(hidden);
  });

  it.each([true, false])("returns to the overdue row while the follow-up is paused (messages readable: %s)", readable => {
    const t = setup();
    t.follow();
    t.change({ op: "pause" });
    const shown = own(dailyOverview(t.store, THURSDAY, readable ? { sources: t.sources } : {}));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatch(/^- 2027-01-01 "Send proposal"/);
  });
});
