// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// A mail on Monday, a reminder on Thursday. All people and messages are invented, nothing is sent.
import { pv, rowsOf, setValue, type JSONValue } from "@based/core";
import { describe, expect, it } from "vitest";
import { fromMs } from "../src/agents/records.js";
import { AgentStore } from "../src/agents/store.js";
import { addEntry, createContact, createPipeline, P } from "../src/crm/customers.js";
import type { BriefingItem, BriefingSource } from "../src/home/sourceState.js";
import { readAgreement } from "../src/memory/commitmentRecord.js";
import { changeCommitment, commitmentLines, commitmentStates, followUpSince, type CommitmentAction } from "../src/memory/commitments.js";
import { WorkspaceTools } from "../src/tools.js";
import { commitmentWorkspace, DAY, HOUR } from "./commitment-fixture.js";

const START = +new Date(2027, 0, 4, 10);
const THURSDAY = +new Date(2027, 0, 7, 10);
const OFFER = "based://mail/offer";

type Change = CommitmentAction extends infer A ? A extends CommitmentAction ? Omit<A, "taskRowID"> : never : never;

function setup(over: Partial<BriefingItem> = {}) {
  const t = commitmentWorkspace(START);
  const [anna, other] = [0, 1].map(() => createContact(t.store, { name: "Anna Berg", linkCompany: false }).id) as [string, string];
  const taskRowID = t.task("Send proposal");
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

function withTimeZone<T>(zone: string, body: () => T): T {
  const old = process.env.TZ;
  try {
    process.env.TZ = zone;
    return body();
  } finally {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  }
}

describe("one reminder across channels", () => {
  it("stops when the person answers in the chat instead of by mail", () => {
    const t = setup();
    t.follow();
    expect(t.state(START + HOUR)).toMatchObject({ status: "waiting", contact: { id: t.anna, name: "Anna Berg" } });
    t.chat.push(t.reply("chat", "Passt für mich, bestätigt."));
    expect(t.state()?.status).toBe("answered");
    expect(t.lines()).toEqual([]);
  });

  it("shows one reminder and one task after a restart and duplicate delivery", () => {
    const t = setup();
    t.follow();
    const due = t.state()!;
    expect(due).toMatchObject({ status: "due", draft: "Hi, do you have an update on “Send proposal”?" });
    t.mail.push({ ...t.asked });
    const restarted = t.open();
    expect(t.state(THURSDAY, t.sources, restarted)?.key).toBe(due.key);
    expect(t.lines()).toHaveLength(1);
    expect([...restarted.rootIDs("agentCommitment")]).toHaveLength(1);
    expect(rowsOf(restarted, t.dbID)).toHaveLength(1);
    expect(() => t.follow()).toThrow(/already has a follow-up/);
  });

  it("waits for the morning after a time zone change and stays the same reminder", () => {
    const t = setup();
    t.follow();
    const key = t.state()!.key;
    withTimeZone("America/New_York", () => {
      expect(t.state(THURSDAY)?.status).toBe("waiting");
      expect(t.state(THURSDAY + 4 * HOUR)).toMatchObject({ status: "due", key });
    });
  });

  it("separates an automatic reply and another topic from a real reply", () => {
    const t = setup();
    t.follow();
    t.mail.push(t.reply("auto", "Automatic reply", { detail: "I am out of office." }));
    t.chat.push(t.reply("lunch", "Lunch next week?", { reply: "other" }));
    const due = t.state()!;
    expect(due.status).toBe("due");
    expect(due.reason).toContain("An automatic reply arrived.");
    expect(due.reason).toContain("A message about another topic arrived.");
  });
});

describe("unclear identity", () => {
  it("asks which of two people with the same name is meant and only accepts that person's reply", () => {
    const t = setup();
    const { contactID: _contactID, ...unaddressed } = t.asked;
    t.mail.splice(0, 1, { ...unaddressed, candidates: { contactID: [t.anna, t.other] } });
    expect(() => t.follow()).toThrow(/several people/);
    t.follow({ contactID: t.anna });

    t.chat.push(t.reply("other", "Bestätigt.", { contactID: t.other }));
    expect(t.state()?.status).toBe("due");
    const { contactID: _unknown, ...unsigned } = t.reply("unsigned", "Bestätigt.");
    t.chat.push({ ...unsigned, candidates: { contactID: [t.anna, t.other] } });
    expect(t.state()).toMatchObject({ status: "unknown", review: { evidence: [{ id: "unsigned" }] } });
    expect(t.state()?.draft).toBeUndefined();
    t.chat.push(t.reply("right", "Bestätigt."));
    expect(t.state()?.status).toBe("answered");
  });

  it("asks about a message from the person without a link to the task and remembers the answer", () => {
    const t = setup();
    t.follow();
    const loose = t.message("loose", "Passt für mich, bestätigt.", { contactID: t.anna, atMs: START + DAY });
    t.chat.push(loose);
    const review = t.state()!.review!;
    expect(t.state()?.status).toBe("unknown");
    expect(t.lines()[0]).toContain("Ask whether one of them is the reply");
    t.change({ op: "not_reply", key: review.key });
    expect(t.state()?.status).toBe("due");

    t.chat.splice(0, 1, { ...loose, title: "Passt doch nicht." });
    expect(t.state()?.review?.key).not.toBe(review.key);
    expect(() => t.change({ op: "not_reply", key: review.key })).toThrow(/messages changed/);
  });

  it("does not accept a reply in the same thread from an account that was not agreed", () => {
    const t = setup();
    const { contactID: _contactID, ...unaddressed } = t.asked;
    t.mail.splice(0, 1, unaddressed);
    t.follow();
    const { contactID: _unknown, ...answer } = t.reply("answer", "Bestätigt.", { href: OFFER });
    const agreed = [t.channel("mail", [unaddressed, answer]), t.sources[1]!];
    expect(t.state(THURSDAY, agreed)?.status).toBe("answered");
    const foreign = [...t.sources, t.channel("mail", [answer], { account: "other-account" })];
    expect(t.state(THURSDAY, foreign)).toMatchObject({ status: "unknown", review: { evidence: [{ id: "answer" }] } });
  });

  it("can follow up with a chosen person when no message is linked yet", () => {
    const t = setup();
    t.mail.length = 0;
    expect(() => t.follow()).toThrow(/Link the task to one person and topic first/);
    t.follow({ contactID: t.anna });
    expect(t.state()).toMatchObject({ status: "due", contact: { id: t.anna } });
    expect(t.state()?.source).toBeUndefined();
  });
});

describe("missing access", () => {
  it("reports an unknown reply status and hides the source once a channel is withdrawn", () => {
    const t = setup();
    t.follow();
    expect(t.state()?.source).toBe(OFFER);
    const withdrawn = [t.sources[1]!];
    expect(t.state(THURSDAY, withdrawn)).toMatchObject({ status: "unknown", reason: expect.stringContaining("Reply status unknown") as string });
    expect(t.state(THURSDAY, withdrawn)).not.toHaveProperty("draft");
    expect(t.state(THURSDAY, withdrawn)).not.toHaveProperty("source");
    expect(t.lines(THURSDAY, withdrawn).join()).not.toContain(OFFER);
  });

  it("does not treat a channel with a gap as checked", () => {
    const t = setup();
    t.follow();
    expect(t.state(THURSDAY, [t.channel("mail", [t.asked], { gap: "Access unavailable." }), t.sources[1]!])?.status).toBe("unknown");
  });

  it("stores neither the address nor the subject of a message", () => {
    const t = setup();
    t.follow({ source: OFFER, purpose: "the signed offer" });
    const record = JSON.stringify(t.saved());
    expect(record).toContain("the signed offer");
    expect(record).not.toContain(OFFER);
    expect(record).not.toContain(t.asked.title);
  });
});

describe("purpose, deal and template", () => {
  function sales() {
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

  it("fills the template and shows the next step of the deal without changing it", () => {
    const t = sales();
    const before = JSON.stringify(t.store.blocks.get(t.dealID)), deadline = t.dueDay(t.taskRowID);
    t.follow({ purpose: "the signed offer", template: "Hi Anna, any news about {purpose} ({task})?", dealID: t.dealID, channel: "mail", source: OFFER });
    expect(t.state()).toMatchObject({
      status: "due", purpose: "the signed offer", channel: "mail", source: OFFER, deal: { id: t.dealID, next: "Call Anna" },
      draft: "Hi Anna, any news about the signed offer (Send proposal)?",
    });
    expect(JSON.stringify(t.store.blocks.get(t.dealID))).toBe(before);
    expect(t.dueDay(t.taskRowID)).toBe(deadline);

    t.change({ op: "details", purpose: "", template: "", dealID: "", channel: "" });
    expect(t.state()?.draft).toBe("Hi, do you have an update on “Send proposal”?");
    for (const field of ["purpose", "deal", "channel"]) expect(t.state()).not.toHaveProperty(field);
  });

  it("saves nothing when a person, source, deal or value does not fit", () => {
    const t = sales();
    expect(() => t.follow({ contactID: "nobody" })).toThrow(/Choose a person/);
    expect(() => t.follow({ source: "based://mail/foreign" })).toThrow(/Choose a message that is linked/);
    expect(() => t.follow({ dealID: t.taskRowID })).toThrow(/Choose a deal/);
    expect(() => t.follow({ dealID: t.foreignID })).toThrow(/belongs to another person/);
    expect(() => t.follow({ channel: "fax" })).toThrow(/Choose mail, chat or other/);
    expect(() => t.follow({ purpose: "x".repeat(201) })).toThrow(/too long/);
    expect(() => t.follow({ dueMs: START - HOUR })).toThrow(/future time/);
    expect(t.saved()).toBeUndefined();
  });
});

describe("drafts never count as sent", () => {
  it("keeps the waiting period while a draft is edited or discarded and marks it outdated after a reply", () => {
    const t = setup();
    t.follow();
    const first = t.state()!.key!;
    t.change({ op: "edit", key: first, text: "Hello Anna, did you get it?" });
    const edited = t.state()!;
    expect(edited.draft).toBe("Hello Anna, did you get it?");
    expect(edited.key).not.toBe(first);
    expect(t.saved()).toMatchObject({ dueMs: THURSDAY, sinceMs: START });
    expect(followUpSince(t.store)).toBe(START);

    expect(() => t.change({ op: "discard", key: first })).toThrow(/Review the current draft/);
    t.change({ op: "discard", key: edited.key! });
    expect(t.state()).toMatchObject({ status: "due", reason: expect.stringContaining("Draft discarded") as string });
    expect(t.state()).not.toHaveProperty("draft");

    t.change({ op: "edit", key: t.state()!.key!, text: "Hello again, any news?" });
    t.chat.push(t.reply("late", "Passt für mich, bestätigt.", { atMs: THURSDAY + HOUR }));
    const later = THURSDAY + 2 * HOUR;
    expect(t.state(later)).toMatchObject({ status: "answered", outdatedDraft: true });
    expect(t.lines(later)).toHaveLength(1);
    expect(t.lines(later)[0]).toContain("out of date");
    expect(t.lines(later)[0]).not.toContain("any news");
  });

  it("starts the next waiting period only with a confirmed send time and keeps one history", () => {
    const t = setup(), now = THURSDAY + HOUR, nextMs = THURSDAY + 7 * DAY;
    t.follow();
    const key = t.state(now)!.key!;
    const confirm = (sentMs: number) => t.change({ op: "confirm_sent", key, sentMs, dueMs: nextMs }, now);
    expect(() => confirm(THURSDAY - HOUR)).toThrow(/confirm when you sent/);
    expect(() => confirm(now + HOUR)).toThrow(/confirm when you sent/);
    expect(t.saved()).toMatchObject({ sinceMs: START, dueMs: THURSDAY });

    confirm(THURSDAY);
    expect(t.state(now)?.status).toBe("waiting");
    expect(followUpSince(t.store)).toBe(THURSDAY);
    expect(() => confirm(THURSDAY)).toThrow(/confirm when you sent/);
    t.change({ op: "done" }, now);
    expect(followUpSince(t.store)).toBeUndefined();
    t.change({ op: "follow", dueMs: nextMs }, now);
    expect(t.saved()?.confirmations).toEqual([expect.objectContaining({ sinceMs: START, dueMs: THURSDAY, sentMs: THURSDAY })]);
  });
});

describe("approval in the main conversation", () => {
  function conversation() {
    const t = setup();
    const since = START - HOUR / 4, dueMs = START;
    // The tool reads the chat of this workspace itself. Only the mail account comes from outside.
    const sources = [t.sources[0]!, t.channel("chat", [], { account: "workspace" })];
    t.change({ op: "follow", dueMs }, since, sources);
    const agents = new AgentStore(t.store, () => START);
    const approve = async (args: Record<string, JSONValue>) => {
      const name = "manage_commitment", input = { id: t.taskRowID, ...args };
      const run = agents.say("Yes, please.");
      agents.updateRun(run.id, { status: "running", lease: { owner: "demo", until: fromMs(START + HOUR) }, grantedCall: { name, arguments: input } });
      const result = await new WorkspaceTools(t.store, { commitmentApprovals: true }).callForRun(run.id, name, input, undefined, [t.sources[0]!]);
      agents.updateRun(run.id, { status: "done" });
      return result;
    };
    return { ...t, approve, now: () => t.state(START, sources) };
  }

  it("saves an edited draft and new details without sending anything", async () => {
    const t = conversation();
    expect(await t.approve({ op: "edit", key: t.now()!.key!, text: "Hello Anna" })).toMatchObject({ isError: false, text: expect.stringContaining("No message sent") as string });
    expect(t.now()?.draft).toBe("Hello Anna");
    expect(await t.approve({ op: "details", purpose: "the signed offer" })).toMatchObject({ isError: false });
    expect(t.now()).toMatchObject({ status: "due", purpose: "the signed offer", draft: "Hello Anna" });
  });

  it("takes note that a listed message is not the reply", async () => {
    const t = conversation();
    t.mail.push(t.reply("doubt", "Can we talk?", { atMs: START - HOUR / 12 }));
    expect(t.now()?.status).toBe("unknown");
    expect(await t.approve({ op: "not_reply", key: t.now()!.review!.key })).toMatchObject({ isError: false });
    expect(t.now()?.status).toBe("due");
  });

  it("rejects unknown fields instead of ignoring them", async () => {
    const t = conversation();
    expect((await t.approve({ op: "details", purpose: "the signed offer", recipient: "someone" })).isError).toBe(true);
    expect(t.saved()?.purpose).toBeUndefined();
  });
});
