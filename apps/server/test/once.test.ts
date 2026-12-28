// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anfragen mit Kennung (src/once.ts): kommt die Antwort nicht an, bringt dieselbe Anfrage das erste Ergebnis und wirkt
// nicht noch einmal. Nach einem Neustart sagt der Server, was er weiß.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withOperation } from "@based/brain/mail";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import { EffectLedger } from "../src/effect-ledger.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { MailTransportError } from "../src/mail/transport.js";
import { OnceRequests } from "../src/once.js";
import { silentLogger } from "../src/log.js";
import { auth, get, post, startApp } from "./helpers.js";
import { accountInput, gate, ME, until } from "./mail-helpers.js";

const apps: { close(): Promise<void> }[] = [], dirs: string[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const OP = "4f0c1c1e-0000-4000-8000-000000000001";
const mail = { accountId: "", to: [{ address: "anna@example.org" }], subject: "Hi", text: "Hello" };
const invitation = Buffer.from(["From: Jonas <jonas@example.org>", `To: ${ME}`, "Subject: Invitation", "Message-ID: <i@example.org>", `Date: ${new Date().toUTCString()}`, "MIME-Version: 1.0",
  "Content-Type: text/calendar; charset=utf-8; method=REQUEST", "", "BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:kick@example.org", "SEQUENCE:0", "SUMMARY:Kick-off",
  "DTSTART:20270112T090000Z", "DTEND:20270112T100000Z", "ORGANIZER;CN=Jonas:mailto:jonas@example.org", `ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:${ME}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"));

async function setup() {
  const transport = new FakeMailTransport(), box = transport.mailbox(ME);
  const dir = mkdtempSync(join(tmpdir(), "once-")); dirs.push(dir);
  const db = join(dir, "w.sqlite");
  const start = async () => { const app = await startApp({ db, mail: { transport, pollMs: 20, retryMs: 10 } }); apps.push(app); return app; };
  await box.appendRaw("INBOX", invitation, []);
  let app = await start();
  const { account } = (await post(app.url + "/mail/v1/accounts", accountInput())).body as { account: { id: string } };
  const message = await until(async () => {
    const { threads } = (await get(app.url + "/mail/v1/threads")).body as { threads: { id: string }[] };
    return threads[0] && ((await get(app.url + "/mail/v1/threads/" + encodeURIComponent(threads[0].id))).body as { thread: { messages: { id: string }[] } }).thread.messages[0];
  });
  return {
    transport, box, message, input: { ...mail, accountId: account.id }, url: () => app.url,
    ask: (path: string, body: unknown, op: string | undefined = OP) => post(app.url + (op ? withOperation(path, op) : path), body),
    /** Der Server endet hart: sein Journal bleibt, wie es ist. */
    restart: async (state?: "running") => {
      await app.close(); apps.splice(apps.indexOf(app), 1);
      if (state) { const raw = openNodeDatabase(db); raw.run("UPDATE server_effects SET state=? WHERE id=?", [state, "op:" + OP]); raw.close(); }
      app = await start();
    },
  };
}

it("dieselbe Anfrage noch einmal sendet nicht noch einmal: Mail, Weiterreichen, Zusage", async () => {
  const s = await setup();
  const m = encodeURIComponent(s.message.id);
  let sent = 0;
  for (const [path, body, op] of [
    ["/mail/v1/send", s.input, OP], ["/mail/v1/outbox/send", { ...s.input, attachments: [{ filename: "a.txt", contentType: "text/plain", base64: btoa("a") }] }, OP.replace(/1$/, "2")],
    [`/mail/v1/messages/${m}/redirect`, { to: [{ address: "tom@example.org" }] }, OP.replace(/1$/, "3")], [`/mail/v1/messages/${m}/invite`, { answer: "accepted" }, OP.replace(/1$/, "4")],
  ] as const) {
    const first = await s.ask(path, body, op);
    expect(first.status, path + JSON.stringify(first.body)).toBe(200);
    expect(await s.ask(path, body, op), path).toEqual(first);
    expect(s.box.sent, path).toHaveLength(++sent);
  }
  // Eine neue Kennung ist eine neue Handlung; ohne Kennung (ältere App) läuft jede Anfrage wie bisher.
  await s.ask("/mail/v1/send", s.input, OP.replace(/1$/, "5"));
  await s.ask("/mail/v1/send", s.input, "");
  await s.ask("/mail/v1/send", s.input, "");
  expect(s.box.sent).toHaveLength(sent + 3);
});

it("ein Entwurf liegt nach der Wiederholung einmal im Postfach", async () => {
  const s = await setup();
  expect((await s.ask("/mail/v1/drafts", s.input)).status).toBe(200);
  expect((await s.ask("/mail/v1/drafts", s.input)).status).toBe(200);
  expect(s.box.folder("Drafts").messages).toHaveLength(1);
});

it("die Wiederholung wartet auf die erste, auch wenn deren Leitung weg ist", async () => {
  const s = await setup();
  const { closed, open } = gate(), abort = new AbortController();
  const real = s.transport.sendMail.bind(s.transport);
  let started = false;
  s.transport.sendMail = async (...a) => { started = true; await closed; return real(...a); };
  const lost = fetch(s.url() + withOperation("/mail/v1/send", OP), { method: "POST", signal: abort.signal, headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(s.input) }).catch(() => undefined);
  await until(() => started);
  abort.abort();
  const repeats = [s.ask("/mail/v1/send", s.input), s.ask("/mail/v1/send", s.input)];
  setTimeout(open, 50);
  const [again, third] = await Promise.all(repeats);
  await lost;
  expect([again!.status, third!.status]).toEqual([200, 200]);
  expect(s.box.sent).toHaveLength(1);
});

it("Neustart nach dem Senden: die Wiederholung sagt, dass es gesendet ist", async () => {
  const s = await setup();
  await s.ask("/mail/v1/send", s.input);
  await s.restart();
  expect(await s.ask("/mail/v1/send", s.input)).toEqual({ status: 200, body: { ok: true } });
  expect(s.box.sent).toHaveLength(1);
});

it("Neustart mitten im Senden: nichts geht noch einmal hinaus, und die Antwort sagt, dass es offen ist", async () => {
  const s = await setup();
  await s.ask("/mail/v1/send", s.input);
  await s.restart("running");
  const r = await s.ask("/mail/v1/send", s.input);
  expect(r.status).toBe(409);
  expect(r.body).toMatchObject({ uncertain: true, error: expect.stringMatching(/could not confirm.*Check Sent/i) });
  expect(s.box.sent).toHaveLength(1);
});

it("sicher nicht gesendet: dieselbe Kennung darf es noch einmal versuchen", async () => {
  const s = await setup();
  s.transport.fail = (step) => (step === "send" ? new MailTransportError("refused", "smtp") : undefined);
  const failed = await s.ask("/mail/v1/send", s.input);
  expect(failed.status).toBeGreaterThanOrEqual(400);
  expect(failed.body).not.toHaveProperty("uncertain");
  s.transport.fail = undefined;
  expect((await s.ask("/mail/v1/send", s.input)).status).toBe(200);
  expect(s.box.sent).toHaveLength(1);
});

it("dieselbe Kennung mit anderem Inhalt wird abgelehnt", async () => {
  const s = await setup();
  await s.ask("/mail/v1/send", s.input);
  expect(await s.ask("/mail/v1/send", { ...s.input, text: "Other" })).toMatchObject({ status: 409, body: { error: expect.stringMatching(/different content/) } });
  expect((await s.ask("/mail/v1/send", s.input, "short")).status).toBe(400);
  expect(s.box.sent).toHaveLength(1);
});

it("Buchungslink: die Wiederholung bringt denselben Link", async () => {
  const app = await startApp({ shareURL: "https://share.example" }); apps.push(app);
  const at = Math.ceil(Date.now() / 1_800_000) * 1_800_000 + 86_400_000, path = "/calendar/v1/booking-links";
  const make = () => post(app.url + withOperation(path, OP), { title: "Intro", singleUse: true, slots: [{ startMs: at, endMs: at + 1_800_000 }], zone: "UTC" });
  const first = await make();
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  expect(await make()).toEqual(first);
  expect((await get(app.url + path)).body!.links).toHaveLength(1);
});

it("eine Handlung, die sich wiederholen lässt, läuft nach dem Neustart neu; das Journal wächst nicht ohne Ende", async () => {
  const db = openNodeDatabase(":memory:");
  let now = 1_800_000_000_000, ran = 0;
  const ledger = () => new EffectLedger(db, () => now);
  const ask = { op: OP, route: "POST /x", path: "/x", body: Buffer.from("{}") }, work = () => { ran++; return { status: 200, json: { ran } }; };
  await new OnceRequests(ledger(), silentLogger, () => now).run({ unsure: "?", again: true }, ask, work);
  expect(await new OnceRequests(ledger(), silentLogger, () => now).run({ unsure: "?", again: true }, ask, work)).toMatchObject({ json: { ran: 2 } });
  expect(await new OnceRequests(ledger(), silentLogger, () => now).run({ unsure: "?" }, ask, work)).toMatchObject({ status: 409, json: { uncertain: true } });
  now += 367 * 86_400_000;
  new OnceRequests(ledger(), silentLogger, () => now);
  expect(db.all("SELECT id FROM server_effects")).toEqual([]);
  db.close();
});

it("was noch läuft, bleibt bekannt, auch wenn viele neuere Anfragen kommen", async () => {
  const db = openNodeDatabase(":memory:"), once = new OnceRequests(new EffectLedger(db), silentLogger), { closed, open } = gate();
  let ran = 0;
  const ask = (n: number) => ({ op: `operation-${String(n).padStart(8, "0")}`, route: "POST /x", path: "/x", body: Buffer.from("{}") });
  const slow = () => once.run({ unsure: "?", again: true }, ask(0), async () => { ran++; await closed; return { status: 200, json: { ran } }; });
  const first = slow();
  for (let n = 1; n <= 205; n++) await once.run({ unsure: "?" }, ask(n), () => ({ status: 200, json: {} }));
  const second = slow();
  open();
  expect(await Promise.all([first, second])).toMatchObject([{ json: { ran: 1 } }, { json: { ran: 1 } }]);
  db.close();
});

it("behaltene Antworten haben zusammen eine Grenze, die neuesten bleiben", async () => {
  const db = openNodeDatabase(":memory:"), once = new OnceRequests(new EffectLedger(db), silentLogger), text = "x".repeat(4 << 20);
  const ask = (n: number) => once.run({ unsure: "?" }, { op: `operation-${String(n).padStart(8, "0")}`, route: "POST /x", path: "/x", body: Buffer.from("{}") }, () => ({ status: 200, ...(n % 2 ? { json: { text } } : { body: Buffer.from(text) }) }));
  for (let n = 0; n < 20; n++) await ask(n);
  const again = await Promise.all(Array.from({ length: 20 }, (_, n) => ask(n)));
  expect(again.map((r) => r?.status)).toEqual([...Array<number>(13).fill(409), ...Array<number>(7).fill(200)]);
  db.close();
});
