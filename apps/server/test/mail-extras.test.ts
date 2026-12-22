// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Flaggen in Farben, Umleiten, Suche mit OR und Ausschluss (flags.ts, search.ts, `redirect`).
import type { MailThreadSummary } from "@based/brain/mail";
import { afterEach, describe, expect, it } from "vitest";
import { flagColorChange, flagColorOf } from "../src/mail/flags.js";
import { parseSearch, remoteSearches } from "../src/mail/search.js";
import type { MailService } from "../src/mail/service.js";
import { connected, ME, until } from "./mail-helpers.js";

let open: MailService[] = [];
afterEach(async () => { for (const s of open) await s.close(); open = []; });
const subjects = (r: { threads: MailThreadSummary[] }) => r.threads.map((t) => t.subject).sort();
const start = async () => {
  const x = await connected({}, async (box) => {
    await box.deliver({ from: "ann@example.org", subject: "Contract", text: "Please sign.", date: Date.now() - 3e6 });
    await box.deliver({ from: "bob@example.org", subject: "Lunch", text: "Friday?", date: Date.now() - 2e6 });
    await box.deliver({ from: "news@example.org", subject: "Lunch offers", text: "Newsletter", date: Date.now() - 1e6 });
  });
  open.push(x.service);
  return x;
};

describe("Mail: Flaggen in Farben", () => {
  it("rechnet Kennzeichen wie Apple Mail um", () => {
    expect(flagColorOf(["\\Flagged"])).toBe(0);
    expect(flagColorOf(["\\Flagged", "$MailFlagBit2"])).toBe(4);
    expect(flagColorOf(["$MailFlagBit2"])).toBe(0);
    expect(flagColorOf(["\\Flagged", "$MailFlagBit0", "$MailFlagBit1", "$MailFlagBit2"])).toBe(0);
    expect(flagColorChange(3)).toEqual({ add: ["$MailFlagBit0", "$MailFlagBit1"], remove: ["$MailFlagBit2"] });
  });

  it("setzt, wechselt und entfernt die Farbe am Mailserver und liest fremde Änderungen", async () => {
    const { service, box } = await start();
    const t = (await service.threads()).threads.find((x) => x.subject === "Contract")!;
    const remote = () => box.folder("INBOX").messages[0]!;
    await service.setFlags(t.messageIds, { flagColor: "green" });
    expect([...remote().flags]).toEqual(expect.arrayContaining(["\\Flagged", "$MailFlagBit0", "$MailFlagBit1"]));
    expect((await service.thread(t.id))).toMatchObject({ flagged: true, flagColor: "green" });
    await service.setFlags(t.messageIds, { flagColor: "blue" });
    expect(remote().flags.has("$MailFlagBit0")).toBe(false);
    // In Apple Mail auf Lila gestellt
    box.setFlags("INBOX", remote().uid, { add: ["$MailFlagBit0"] });
    await until(async () => (await service.thread(t.id)).flagColor === "purple", "purple");
    await service.setFlags(t.messageIds, { flagged: false });
    expect([...remote().flags].filter((f) => /flag/i.test(f))).toEqual([]);
    expect((await service.thread(t.id)).flagColor).toBeUndefined();
    await service.setFlags(t.messageIds, { flagged: true });
    expect((await service.thread(t.id)).flagColor).toBe("red");
  });
});

describe("Mail: Umleiten", () => {
  it("reicht die Bytes unverändert weiter, mit Resent-Kopfzeilen davor", async () => {
    const { service, box } = await start();
    const t = (await service.threads()).threads.find((x) => x.subject === "Contract")!;
    const original = await service.source(t.messageIds[0]!);
    await service.redirect(t.messageIds[0]!, [{ name: "Carl", address: "carl@example.org" }, { address: "dora@example.org" }]);
    const sent = box.sent.at(-1)!;
    expect(sent).toMatchObject({ from: ME, to: ["carl@example.org", "dora@example.org"] });
    const raw = sent.raw.toString("utf8");
    expect(raw.endsWith(original.toString("utf8"))).toBe(true);
    const head = raw.slice(0, raw.length - original.toString("utf8").length);
    expect(head).toMatch(/^Resent-Date: [A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d \+0000\r\n/);
    expect(head).toContain(`Resent-From: <${ME}>\r\nResent-To: <carl@example.org>,\r\n <dora@example.org>\r\nResent-Message-ID: <`);
    await expect(service.redirect(t.messageIds[0]!, [])).rejects.toMatchObject({ status: 400 });
    await expect(service.redirect("nope", [{ address: "carl@example.org" }])).rejects.toMatchObject({ status: 404 });
  });
});

describe("Mail: Suche mit OR und Ausschluss", () => {
  it("zerlegt die Zeile", () => {
    expect(parseSearch('from:Ann OR from:bob -"weekly news" plan')).toEqual([
      [{ text: "from:ann", not: false }, { text: "from:bob", not: false }], [{ text: "weekly news", not: true }], [{ text: "plan", not: false }],
    ]);
    expect(parseSearch("OR - or")).toEqual([[{ text: "-", not: false }], [{ text: "or", not: false }]]);
    expect(parseSearch(undefined)).toEqual([]);
    expect(remoteSearches(parseSearch("a OR b -c d"))).toEqual([["a", "d"], ["b", "d"]]);
    expect(remoteSearches(parseSearch("-c"))).toEqual([]);
  });

  it("findet eins von beiden und lässt Ausgeschlossenes weg", async () => {
    const { service } = await start();
    expect(subjects(await service.threads({ q: "from:ann OR from:bob" }))).toEqual(["Contract", "Lunch"]);
    expect(subjects(await service.threads({ q: "lunch -from:news" }))).toEqual(["Lunch"]);
    expect(subjects(await service.threads({ q: "-lunch" }))).toEqual(["Contract"]);
    expect(subjects(await service.threads({ q: "from:ann OR subject:offers -newsletter" }))).toEqual(["Contract"]);
  });
});
