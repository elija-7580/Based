// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mails rücken „Last contacted“ vor (docs/mail.md „Letzter Kontakt“): nur bei vorhandenen Personen und Firmen, je
// Abgleich ein Schreiben, nie zurück und nie zweimal für dieselbe Mail.
import { createCompany, createContact, noteMailContacts, overview } from "@based/brain/crm";
import { expect, it } from "vitest";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

const DAY = 86_400_000;

it("erster Abgleich, neue Mail und Senden rücken vorhandene Personen vor; angelegt wird niemand", async () => {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  const now = Math.floor(Date.now() / 1000) * 1000;
  for (let n = 10; n > 2; n--) await box.deliver({ from: "anna@berger.at", subject: "Old " + n, date: now - n * DAY });
  await box.deliver({ from: "stranger@globex.com", subject: "Hi", date: now - DAY });
  await box.deliver({ from: "tom@studio.example", subject: "From the future", date: now + 400 * DAY });
  const app = await startApp({ scheduleEvery: false, mail: { transport, pollMs: 20 } });
  try {
    const store = app.sync.store;
    const berger = createCompany(store, { name: "Berger", domain: "berger.at", atMs: now - 100 * DAY }).id;
    const anna = createContact(store, { name: "Anna", email: "anna@berger.at", atMs: now - 100 * DAY }).id;
    const paul = createContact(store, { name: "Paul", email: "paul@gmail.com" }).id;
    const tom = createContact(store, { name: "Tom", email: "tom@studio.example" }).id;
    createContact(store, { name: "Me", email: ME, linkCompany: false });
    const count = () => [overview(store).people.length, overview(store).companies.length];
    const before = count();
    const last = (id: string) => [...overview(store).people, ...overview(store).companies].find((x) => x.id === id)!.lastMs;
    let writes = 0;
    store.observe((c) => { if (c.keys.includes(`block:${anna}`)) writes++; });

    await app.mail.addAccount(accountInput());
    await until(() => last(anna) === now - 3 * DAY, "first sync");
    expect(writes, "acht alte Mails, ein Schreiben").toBe(1);
    expect(last(berger)).toBe(now - 3 * DAY);
    expect(last(tom), "Datum in der Zukunft (ohne Eingangszeit des Servers) zählt nicht").toBeUndefined();
    await until(async () => (await app.mail.accounts())[0]?.state === "connected");

    await box.deliver({ from: { name: "Anna", address: "Anna@Berger.at" }, subject: "New", date: now - DAY });
    await until(() => last(anna) === now - DAY, "new mail");
    expect(writes).toBe(2);
    await app.mail.syncAccount((await app.mail.accounts())[0]!.id);
    expect(writes, "derselbe Stand noch einmal: nichts zu schreiben").toBe(2);

    const late = createContact(store, { name: "Late", email: "stranger@globex.com", linkCompany: false }).id;
    await app.mail.syncAccount((await app.mail.accounts())[0]!.id);
    expect(last(late), "erst nach der Mail angelegt").toBe(now - DAY);
    before[0]! += 1;

    await app.mail.send({ accountId: (await app.mail.accounts())[0]!.id, to: [{ address: "paul@gmail.com" }], cc: [{ address: "anna@berger.at" }, { address: ME }, { address: "new@initech.com" }], subject: "Hello", text: "Hi" });
    await until(() => (last(paul) ?? 0) >= now, "sent");
    expect(last(anna)).toBe(last(paul));
    expect(count(), "niemand wird angelegt").toEqual(before);
    expect(overview(store).people.find((p) => p.email === ME)?.lastMs, "eigene Adresse").toBeUndefined();

    // ein zweites Gerät mit demselben Postfach sieht dieselbe oder eine ältere Mail
    expect(noteMailContacts(store, [{ email: "anna@berger.at", atMs: last(anna)! }, { email: "paul@gmail.com", atMs: now - DAY }, { email: "noreply@berger.at", atMs: now + DAY }])).toBe(0);
  } finally { await app.close(); }
});
