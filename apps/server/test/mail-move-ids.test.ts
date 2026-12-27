// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verschieben nennt die neuen Kennungen: nur, was der Mailserver selbst gesagt hat (COPYUID), sonst fehlt die Angabe.
import { httpMailApi } from "@based/brain/mail";
import { afterEach, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";
import { accountInput, connected, ME, until, Watched } from "./mail-helpers.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";

const open: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const o of open.splice(0)) await o.close(); });
const seed = async (b: ReturnType<FakeMailTransport["mailbox"]>) => {
  for (const n of ["One", "Two"]) await b.deliver({ from: "ann@example.org", subject: n, text: n, messageId: `<${n}@x>`, date: 1000 });
};

it("nennt zu jeder verlangten Kennung die neue, auch zu einer von vor dem letzten Verschieben", async () => {
  const { service } = await connected({}, seed);
  open.push(service);
  const ids = (await service.threads()).threads.flatMap((t) => t.messageIds);
  const first = await service.move(ids, "trash");
  const now = (await service.threads({ folder: "trash" })).threads.flatMap((t) => t.messageIds);
  expect(Object.keys(first.moved!).sort()).toEqual([...ids].sort());
  expect(Object.values(first.moved!).sort()).toEqual([...now].sort());
  const again = await service.move([ids[0]!], "inbox");
  expect((await service.threads()).threads.flatMap((t) => t.messageIds)).toEqual([again.moved![ids[0]!]]);
});

it("ohne COPYUID oder bei nur einem Teil davon fehlt, was niemand sicher weiß", async () => {
  const transport = new Watched(), { service } = await connected({ transport }, seed);
  open.push(service);
  const ids = (await service.threads()).threads.flatMap((t) => t.messageIds);
  transport.answer = (name) => (name === "move" ? { value: undefined } : undefined);
  expect(await service.move([ids[0]!], "trash")).toEqual({});
  transport.answer = (name, args) => (name === "move" ? { value: new Map([[(args[1] as number[])[0]! + 99, 7]]) } : undefined);
  expect(await service.move([ids[1]!], "trash")).toEqual({});
});

it("über HTTP: `ok` bleibt, `moved` kommt dazu", async () => {
  const transport = new FakeMailTransport();
  await seed(transport.mailbox(ME));
  const app = await startApp({ mail: { transport, pollMs: 20, retryMs: 10 } });
  open.push(app);
  const api = httpMailApi({ url: app.url, token: TOKEN });
  await api.addAccount(accountInput());
  const [a, b] = await until(async () => { const l = (await api.threads()).threads.flatMap((t) => t.messageIds); return l.length === 2 ? l : undefined; });
  const raw = await fetch(`${app.url}/mail/v1/messages/move`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ ids: [a], to: "trash" }) });
  expect(await raw.json()).toEqual({ ok: true, moved: { [a!]: expect.any(String) as string } });
  const answer = await api.move([b!], "trash");
  expect((await api.message(answer!.moved![b!]!)).folder).toBe("Trash");
});
