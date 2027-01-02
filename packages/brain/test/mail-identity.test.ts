// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { addRow, ensureWorkspaceTasks, MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { fromMs, putRecord } from "../src/agents/records.js";
import { createContact, P } from "../src/crm/customers.js";
import { OBJECT_LINK_TYPE, objectLinkID } from "../src/domain/links.js";
import type { BriefingItem } from "../src/home/sourceState.js";
import { senderKey } from "../src/mail/identity.js";
import { linkMailSources, mailBriefingSources, mailSourceID, type MailMessage } from "../src/mail/index.js";
import { account, fakeMail, message } from "./mail-fake.js";

const HOUR = 3_600_000, now = Date.UTC(2026, 11, 28, 10);
const ADDRESS = "ann@x.org";

function setup() {
  const store = new WorkspaceStore({ node: "identity", persistence: new MemoryPersistence(), now: () => fromMs(now) });
  const taskRowID = addRow(store, ensureWorkspaceTasks(store)!.databaseID, { title: "Send proposal" })!;
  const person = (name: string, email?: string): string => {
    const id = createContact(store, { name, linkCompany: false }).id;
    // Two people can share an address, for example a household or a team inbox.
    if (email) setValue(store, id, P.email, pv("email", email));
    return id;
  };
  const link = (accountID: string, threadID: string, type: "task" | "person", id: string): void => {
    const source = mailSourceID(accountID, threadID);
    store.transact("Link", tx => putRecord(store, tx, OBJECT_LINK_TYPE, objectLinkID(id, source), "", { v: 1, a: { type: "mail", id: source }, b: { type, id } }));
  };
  return { store, taskRowID, person, link };
}

describe("who wrote a linked mail", () => {
  function received(t: ReturnType<typeof setup>, over: Partial<BriefingItem> = {}, address = ADDRESS) {
    const item: BriefingItem = { id: "mail:demo", title: "Delivery", detail: "Bestätigt, das passt.", href: "based://mail/demo", atMs: now - HOUR,
      direction: "in", senderID: senderKey(address), taskRowID: t.taskRowID, ...over };
    const sources = linkMailSources(t.store, [{ source: "mail", account: "a1", fromMs: now - 24 * HOUR, toMs: now, items: [item] }]);
    expect(JSON.stringify(sources)).not.toContain(address);
    return sources[0]!.items[0]!;
  }

  it("accepts a confirmation only from the linked person's own address", () => {
    const t = setup(), ann = t.person("Ann Lee", ADDRESS);
    expect(received(t, { contactID: ann })).toMatchObject({ contactID: ann, reply: "answer" });
    expect(received(t, { contactID: ann }, "stranger@x.org")).toMatchObject({ contactID: ann, reply: "ambiguous" });
  });

  it("keeps both people when another known person wrote", () => {
    const t = setup(), ann = t.person("Ann Lee", ADDRESS), other = t.person("Ann Lee", "ann.lee@y.org");
    const item = received(t, { contactID: ann }, "ann.lee@y.org");
    expect(item).toMatchObject({ candidates: { contactID: [ann, other].sort() }, reply: "ambiguous" });
    expect(item.contactID).toBeUndefined();
  });

  it("does not choose between two people who share one address", () => {
    const t = setup(), people = [t.person("Ann Lee", ADDRESS), t.person("Bo Lee", ADDRESS)].sort();
    expect(received(t)).toMatchObject({ candidates: { contactID: people }, reply: "ambiguous" });
  });

  it("uses a single matching address and does not read a missing one as a contradiction", () => {
    const t = setup(), silent = t.person("No Address");
    expect(received(t, { contactID: silent })).toMatchObject({ contactID: silent, reply: "answer" });
    const ann = t.person("Ann Lee", ADDRESS);
    expect(received(t)).toMatchObject({ contactID: ann, reply: "answer" });
  });

  it("compares addresses without case and surrounding spaces", () => {
    expect(senderKey(" Ann@X.org ")).toBe(senderKey(ADDRESS));
    expect(senderKey(ADDRESS)).not.toContain("ann");
  });
});

describe("mail threads of the connected accounts", () => {
  const accounts = () => [account("a1", "demo@example.org", { syncedAt: now }), account("a2", "second@example.org", { syncedAt: now })];

  async function read(t: ReturnType<typeof setup>, messages: MailMessage[], recipients = [ADDRESS]) {
    const api = fakeMail(accounts(), messages), threads = api.threads;
    api.folders = async () => [];
    api.threads = async q => {
      const result = await threads(q);
      return { ...result, threads: result.threads.map(x => ({ ...x, recipients: recipients.map(address => ({ address })) })) };
    };
    const sources = await mailBriefingSources(api, now, [], t.store);
    // Nothing was sent, moved or marked as read.
    expect(api.log).toEqual([]);
    return sources.find(s => s.account === "a1")!.items;
  }
  const asked = () => message("ask", { folder: "sent", threadId: "t-offer", from: { address: "demo@example.org" }, to: [{ address: ADDRESS }], date: now - 2 * HOUR, text: "Does Friday work?" });
  const reply = () => message("reply", { threadId: "t-offer", date: now - HOUR, text: "Bestätigt, das passt." });

  it("counts a reply to a mail sent to exactly this person", async () => {
    const t = setup(), ann = t.person("Ann Lee", ADDRESS);
    t.link("a1", "t-offer", "task", t.taskRowID);
    expect(await read(t, [asked(), reply()])).toMatchObject([{ taskRowID: t.taskRowID, contactID: ann, direction: "in", reply: "answer" }]);
    expect(await read(t, [asked(), reply()], [ADDRESS, "team@x.org"])).toMatchObject([{ direction: "in", reply: "ambiguous" }]);
    expect(await read(t, [reply()])).toMatchObject([{ direction: "in", reply: "ambiguous" }]);
  });

  it("does not take a mail between the user's own accounts for a reply", async () => {
    const t = setup();
    t.link("a1", "t-offer", "task", t.taskRowID);
    const [item] = await read(t, [asked(), { ...reply(), from: { address: "Second@example.org" } }]);
    expect(item).toMatchObject({ direction: "out", taskRowID: t.taskRowID });
    expect(item!.reply).toBeUndefined();
  });

  it("does not apply a link of another account", async () => {
    const t = setup();
    t.link("a2", "t-offer", "task", t.taskRowID);
    const [item] = await read(t, [asked(), reply()]);
    expect(item!.taskRowID).toBeUndefined();
    expect(item!.candidates).toBeUndefined();
  });
});
