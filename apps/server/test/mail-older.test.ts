// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ältere Mails (Maßstab Apple Mail: das ganze Postfach ist erreichbar): Blättern lädt Köpfe jenseits des Fensters der
// neuesten n nach, die Suche fragt auch den Mailserver, und beides übersteht den laufenden Abgleich.
import { afterEach, describe, expect, it } from "vitest";
import type { MailService } from "../src/mail/service.js";
import { remoteCriteria } from "../src/mail/service.js";
import { connected, until } from "./mail-helpers.js";

let open: MailService[] = [];
afterEach(async () => { for (const s of open) await s.close(); open = []; });
const day = (n: number) => Date.UTC(2026, 0, 1, 9, 0, 0) + n * 86_400_000;

async function seeded(count: number, inboxLimit: number) {
  const x = await connected({ inboxLimit }, async (box) => {
    for (let i = 1; i <= count; i++) {
      await box.deliver({ from: `p${i}@example.org`, subject: `Mail ${i}`, text: i === 3 ? "The contract for the harbour office is attached." : `Body ${i}`, date: day(i), flags: ["\\Seen"] });
    }
  });
  open.push(x.service);
  return x;
}

describe("Mail: ältere Nachrichten", () => {
  it("lädt beim Blättern ältere Köpfe nach, bis der Ordner zu Ende ist", async () => {
    const { service } = await seeded(30, 10);
    const first = await service.threads({ limit: 10 });
    expect(first.threads.map((t) => t.subject)).toEqual(Array.from({ length: 10 }, (_, i) => `Mail ${30 - i}`));
    expect(first.more).toBe(true);
    const seen = [...first.threads];
    for (let i = 0; i < 6 && seen.length < 30; i++) {
      const last = seen.at(-1)!;
      const page = await service.threads({ limit: 10, before: last.date, beforeId: last.id });
      seen.push(...page.threads);
      if (!page.more) break;
    }
    expect(seen.map((t) => t.subject)).toEqual(Array.from({ length: 30 }, (_, i) => `Mail ${30 - i}`));
    const last = seen.at(-1)!;
    expect((await service.threads({ limit: 10, before: last.date, beforeId: last.id })).more).toBe(false);
    // Eine nachgeladene Mail lässt sich öffnen.
    expect((await service.thread(last.id)).messages[0]!.text).toContain("Body 1");
  });

  it("neue Mail kürzt Nachgeladenes nicht weg", async () => {
    const { service, box } = await seeded(30, 10);
    const first = await service.threads({ limit: 10 });
    const last = first.threads.at(-1)!;
    await service.threads({ limit: 10, before: last.date, beforeId: last.id });
    await box.deliver({ from: "new@example.org", subject: "Brand new", text: "hi", date: day(40) });
    await until(async () => (await service.threads({ limit: 5 })).threads[0]?.subject === "Brand new", "new mail");
    const all = await service.threads({ limit: 100 });
    expect(all.threads.some((t) => t.subject === "Mail 1")).toBe(true);
  });

  it("die Suche findet Mails, die nie im Zwischenspeicher waren, auch nur über den Inhalt", async () => {
    const { service } = await seeded(30, 10);
    const bySubject = await service.threads({ q: "\"Mail 2\"" });
    expect(bySubject.threads.map((t) => t.subject).sort()).toEqual(["Mail 2", "Mail 20", "Mail 21", "Mail 22", "Mail 23", "Mail 24", "Mail 25", "Mail 26", "Mail 27", "Mail 28", "Mail 29"].sort());
    const byBody = await service.threads({ q: "harbour contract" });
    expect(byBody.threads.map((t) => t.subject)).toEqual(["Mail 3"]);
    expect(byBody.searching).toBeUndefined();
    const byFrom = await service.threads({ q: "from:p7@example.org" });
    expect(byFrom.threads.map((t) => t.subject)).toEqual(["Mail 7"]);
    expect((await service.threads({ q: "nothing-like-this" })).threads).toEqual([]);
  });

  it("übersetzt Suchwörter in Bedingungen für den Mailserver", () => {
    expect(remoteCriteria(["from:ann", "is:unread", "before:2026-03-01", "has:attachment", "hello"])).toEqual({
      criteria: [{ from: "ann" }, { unread: true }, { before: Date.parse("2026-03-01") }, { text: "hello" }], words: ["hello"],
    });
  });

  it("nennt in Sent die Empfänger", async () => {
    const x = await connected({}, async (box) => {
      await box.deliver({ from: "me@example.org", to: [{ name: "Ann", address: "ann@example.org" }, "bob@example.org"], subject: "Plan", text: "x", date: day(1), flags: ["\\Seen"] }, "Sent");
    });
    open.push(x.service);
    const { threads } = await x.service.threads({ folder: "sent" });
    expect(threads[0]!.recipients).toEqual([{ name: "Ann", address: "ann@example.org" }, { address: "bob@example.org" }]);
  });
});
