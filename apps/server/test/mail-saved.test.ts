// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: gespeicherte Suchen als Ansicht und als Regel für neue Mail (saved.ts).
import { savedView, type MailEvent, type MailThreadSummary } from "@based/brain/mail";
import { afterEach, describe, expect, it } from "vitest";
import type { MailService } from "../src/mail/service.js";
import { connected, until } from "./mail-helpers.js";

let open: MailService[] = [];
afterEach(async () => { for (const s of open) await s.close(); open = []; });
const subjects = (r: { threads: MailThreadSummary[] }) => r.threads.map((t) => t.subject).sort();
const start = async () => {
  const x = await connected({}, async (box) => {
    await box.deliver({ from: "bank@example.org", subject: "Statement November", text: "Your statement.", date: Date.now() - 3e6 });
    await box.deliver({ from: "bob@example.org", subject: "Lunch", text: "Friday?", date: Date.now() - 2e6 });
  });
  open.push(x.service);
  return x;
};

describe("Mail: gespeicherte Suchen", () => {
  it("zeigt Treffer aus allen Ordnern und merkt sich, woher sie stammen", async () => {
    const { service } = await start();
    const s = await service.saveSearch({ name: " Bank ", q: "from:bank" });
    expect(s).toMatchObject({ name: "Bank", q: "from:bank" });
    const list = () => service.threads({ folder: savedView(s.id) });
    expect(await list()).toMatchObject({ threads: [{ subject: "Statement November", origin: "inbox" }], more: false });
    expect(await service.searches()).toEqual([{ ...s, unread: 1 }]);
    await service.move((await list()).threads[0]!.messageIds, "archive");
    await until(async () => (await list()).threads[0]?.origin === "archive", "im Archiv gefunden");
    expect(subjects(await service.threads({ folder: savedView(s.id), q: "nothing" }))).toEqual([]);
    // Im Papierkorb sucht sie nicht
    await service.move((await list()).threads[0]!.messageIds, "trash");
    expect(subjects(await list())).toEqual([]);
    await service.deleteSearch(s.id);
    await expect(list()).rejects.toMatchObject({ status: 404 });
  });

  it("räumt nur neue Mail weg, die passt, und meldet sie still", async () => {
    const { service, box } = await start();
    const events: MailEvent[] = [];
    const { seq } = await service.wait(0, { timeoutSeconds: 1 });
    await service.saveSearch({ name: "Bank", q: "from:bank", apply: { to: "archive", read: true } });
    await service.saveSearch({ name: "Bob", q: "from:bob -lunch", apply: { flag: true } });
    await box.deliver({ from: "bank@example.org", subject: "Statement December", text: "Your statement.", date: Date.now() });
    await box.deliver({ from: "bob@example.org", subject: "Re: Lunch", text: "Or Monday?", date: Date.now() });
    await box.deliver({ from: "bob@example.org", subject: "Photos", text: "From the trip", date: Date.now() });
    await until(async () => subjects(await service.threads({ folder: "archive" })).includes("Statement December"), "weggelegt");
    await until(async () => (await service.threads({ flagged: true })).threads.length === 1, "markiert");
    const inbox = await service.threads();
    // Was schon da war, bleibt liegen
    expect(subjects(inbox)).toEqual(expect.arrayContaining(["Photos", "Statement November"]));
    expect(subjects(inbox)).not.toContain("Statement December");
    expect(subjects(await service.threads({ flagged: true }))).toEqual(["Photos"]);
    expect((await service.threads({ folder: "archive" })).threads[0]).toMatchObject({ unread: false });
    expect([...box.folder("Archive").messages.at(-1)!.flags]).toContain("\\Seen");
    events.push(...(await service.wait(seq, { timeoutSeconds: 1 })).events);
    expect(events.find((e) => e.subject === "Statement December")).toMatchObject({ muted: true });
    expect(events.find((e) => e.subject === "Photos")?.muted).toBeUndefined();
  });

  it("zieht mit, wenn der Ordner umbenannt wird, und lässt Mail liegen, wenn er weg ist", async () => {
    const { service } = await start();
    const accountId = (await service.accounts())[0]!.id;
    const folder = await service.createFolder(accountId, "Bank");
    await expect(service.saveSearch({ name: "x", q: "from:bank", apply: { to: folder.path } })).rejects.toMatchObject({ status: 400 });
    await service.saveSearch({ name: "x", q: "from:bank", accountId, apply: { to: folder.path, read: true } });
    const renamed = await service.renameFolder(accountId, folder.path, "Money");
    expect((await service.searches())[0]!.apply).toEqual({ to: renamed.path, read: true });
    await service.deleteFolder(accountId, renamed.path);
    expect((await service.searches())[0]!.apply).toEqual({ read: true });
    await expect(service.saveSearch({ name: "x", q: "  " })).rejects.toMatchObject({ status: 400 });
    await expect(service.saveSearch({ name: "x", q: "a", apply: { to: "sent" } })).rejects.toMatchObject({ status: 400 });
    // Das Konto geht, seine Suchen gehen mit
    await service.removeAccount(accountId);
    expect(await service.searches()).toEqual([]);
  });
});
