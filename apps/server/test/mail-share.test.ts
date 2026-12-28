// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá, 28.12.2026: ein Konto aus dem lokalen Server der Mac-App am eigenen Based-Server anlegen (`…/accounts/:id/share`),
// und aus Spam oder Papierkorb geöffnete Mails, die zu einer Unterhaltung im Posteingang gehören.
import { httpMailApi } from "@based/brain/mail";
import { afterEach, expect, it } from "vitest";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { post, startApp, TOKEN } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

let apps: { close: () => Promise<void> }[] = [];
afterEach(async () => { for (const a of apps) await a.close(); apps = []; });

const transport = () => { const t = new FakeMailTransport(); t.mailbox(ME); return t; };
async function server(mail: Parameters<typeof startApp>[0] = {}) {
  const app = await startApp({ mail: { transport: transport(), pollMs: 20, retryMs: 10 }, ...mail });
  apps.push(app);
  return { app, api: httpMailApi({ url: app.url, token: TOKEN }) };
}

it("Konto vom Mac an den Server: dort mit Namen, Signatur und Passwort verbunden, am Mac ruht es", async () => {
  const mac = await server(), own = await server();
  const a = await mac.api.addAccount(accountInput(ME, "secret", { name: "Work", signature: { text: "Best, Me" } }));
  const share = (body: unknown) => post(`${mac.app.url}/mail/v1/accounts/${a.id}/share`, body);
  const done = await share({ url: own.app.url + "/", token: TOKEN });
  expect([done.status, done.body]).toEqual([200, { pending: false }]);
  await until(async () => (await own.api.accounts())[0]?.state === "connected", "account on the server");
  expect((await own.api.accounts())[0]).toMatchObject({ name: "Work", email: ME, senderName: "Me Myself", signature: { text: "Best, Me" } });
  expect((await mac.api.accounts()).map((x) => x.state)).toEqual(["paused"]);
  // Noch einmal: dort schon verbunden ist kein Fehler und legt nichts doppelt an.
  expect((await share({ url: own.app.url, token: TOKEN })).status).toBe(200);
  expect(await own.api.accounts()).toHaveLength(1);
});

it("scheitert es, bleibt das Konto am Mac, wie es war, und der Grund steht da", async () => {
  const mac = await server(), own = await server(), old = await server({ mail: false });
  const a = await mac.api.addAccount(accountInput());
  await until(async () => (await mac.api.accounts())[0]?.state === "connected", "first sync");
  const share = async (body: unknown) => { const r = await post(`${mac.app.url}/mail/v1/accounts/${a.id}/share`, body); return [r.status, r.body?.error] as const; };
  expect(await share({ url: own.app.url, token: "wrong" })).toEqual([403, expect.stringContaining("Sync & server")]);
  expect(await share({ url: old.app.url, token: TOKEN })).toEqual([502, expect.stringContaining("too old")]);
  expect(await share({ url: "http://127.0.0.1:1", token: TOKEN })).toEqual([502, expect.stringContaining("could not be reached")]);
  expect((await share({ url: "file:///etc/passwd", token: TOKEN }))[0]).toBe(400);
  expect((await mac.api.accounts()).map((x) => x.state)).toEqual(["connected"]);
  expect(await own.api.accounts()).toEqual([]);
});

it("eine Mail aus Junk oder Trash ist beim Öffnen dabei, auch wenn die Unterhaltung im Posteingang weitergeht", async () => {
  const { app, api } = await server();
  const box = (app.mail as unknown as { transport: FakeMailTransport }).transport.mailbox(ME);
  await box.deliver({ messageId: "<one@x>", subject: "Offer", text: "first", from: "Ann <ann@example.org>" });
  await box.deliver({ messageId: "<two@x>", inReplyTo: "<one@x>", references: ["<one@x>"], subject: "Re: Offer", text: "filtered", from: "Ann <ann@example.org>" });
  await api.addAccount(accountInput());
  const inbox = await until(async () => (await api.threads()).threads.find((t) => t.count === 2), "inbox");
  for (const [from, folder] of [["inbox", "junk"], ["junk", "trash"]] as const) {
    const second = (await api.thread(inbox.id, { folder: from })).messages.find((m) => m.text.includes("filtered"))!;
    await api.move([second.id], folder);
    const row = await until(async () => (await api.threads({ folder })).threads[0], folder);
    expect((await api.thread(row.id)).messages.map((m) => m.text.trim())).toEqual(["first"]);
    const opened = await api.thread(row.id, { folder });
    expect(opened.messages.map((m) => m.text.trim())).toEqual(["first", "filtered"]);
    expect(opened.messageIds).toEqual(expect.arrayContaining(row.messageIds));
  }
});
