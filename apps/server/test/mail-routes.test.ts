// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Routen /mail/v1: nur der Besitzer, geprüfte Eingaben, Fehler als {error, field?} – und der HTTP-Client aus
// @based/brain/mail (`httpMailApi`) gegen den echten Server, damit beide Seiten denselben Vertrag sprechen.
import { httpMailApi, mailToolHost, mailAttachmentPath, MailError, type MailApi } from "@based/brain/mail";
import { afterEach, describe, expect, it } from "vitest";
import type { MailTransport } from "../src/mail/transport.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { auth, get, post, startApp, TOKEN } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

let apps: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const a of apps) await a.close();
  apps = [];
});

async function setup() {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  const app = await startApp({ mail: { transport, pollMs: 20, retryMs: 10 } });
  apps.push(app);
  const api: MailApi = httpMailApi({ url: app.url, token: TOKEN });
  return { app, transport, box, api };
}
const send = (url: string, method: string, body?: unknown, headers: Record<string, string> = auth) =>
  fetch(url, { method, headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
const day = (n: number) => Date.UTC(2026, 11, n, 9, 0, 0);

describe("/mail/v1: Zugriff", () => {
  it("ohne Token 401, mit Gast-Token 403, auf jeder Route", async () => {
    const { app } = await setup();
    const page = app.pages.create({ title: "Shared", markdown: "x" });
    const invite = app.share.createLink("invite", page, "full", { kind: "owner" });
    const guest = { Authorization: `Bearer ${app.share.acceptInvite(invite.secret!, "Guest").token}` };
    const routes = app.router.routes.filter((r) => r.path.startsWith("/mail/v1"));
    expect(routes.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
      "DELETE /mail/v1/accounts/:id", "DELETE /mail/v1/delivery/:id", "DELETE /mail/v1/review/:id", "GET /mail/v1/accounts", "GET /mail/v1/agent-address", "GET /mail/v1/correspondents", "GET /mail/v1/delivery", "GET /mail/v1/delivery/:id/copy", "GET /mail/v1/folders", "GET /mail/v1/messages/:id", "GET /mail/v1/messages/:id/attachments/:att", "GET /mail/v1/messages/:id/source",
      "GET /mail/v1/review", "GET /mail/v1/review/candidates", "GET /mail/v1/searches", "GET /mail/v1/senders", "GET /mail/v1/task-links", "GET /mail/v1/threads", "GET /mail/v1/threads/:id", "GET /mail/v1/wait", "PATCH /mail/v1/accounts/:id", "POST /mail/v1/accounts", "POST /mail/v1/accounts/:id/share", "POST /mail/v1/accounts/:id/sync",
      "POST /mail/v1/accounts/test", "POST /mail/v1/agent-address", "POST /mail/v1/archive/export", "POST /mail/v1/archive/import", "POST /mail/v1/delegate", "POST /mail/v1/delivery", "POST /mail/v1/delivery/:id/dismiss", "POST /mail/v1/delivery/:id/retry", "POST /mail/v1/drafts", "POST /mail/v1/folders", "POST /mail/v1/folders/delete", "POST /mail/v1/gmail/config", "POST /mail/v1/gmail/finish", "POST /mail/v1/gmail/labels", "POST /mail/v1/gmail/start", "POST /mail/v1/gmail/workspace", "POST /mail/v1/images", "POST /mail/v1/link", "POST /mail/v1/messages/:id/invite", "POST /mail/v1/messages/:id/redirect", "POST /mail/v1/messages/:id/unsubscribe", "POST /mail/v1/messages/flags", "POST /mail/v1/messages/move", "POST /mail/v1/outbox/drafts", "POST /mail/v1/outbox/send", "POST /mail/v1/review", "POST /mail/v1/review/send", "POST /mail/v1/searches", "POST /mail/v1/searches/delete", "POST /mail/v1/send", "POST /mail/v1/senders", "POST /mail/v1/task", "POST /mail/v1/threads/marks", "POST /mail/v1/threads/messages",
    ]);
    for (const r of routes) {
      expect(r.access, r.path).toBe("owner");
      const url = app.url + r.path.replace(":id", "x").replace(":att", "1");
      const body = r.method === "GET" || r.method === "DELETE" ? undefined : {};
      expect((await send(url, r.method, body, {})).status, `${r.method} ${r.path} without token`).toBe(401);
      expect((await send(url, r.method, body, { Authorization: "Bearer wrong" })).status, `${r.method} ${r.path} wrong token`).toBe(401);
      expect((await send(url, r.method, body, guest)).status, `${r.method} ${r.path} guest`).toBe(403);
    }
    // Ein Token in der Adresse zählt nie.
    expect((await fetch(`${app.url}/mail/v1/accounts?token=${TOKEN}`)).status).toBe(401);
  });

  it("mail: false – keine Routen, der Dienst verbindet nie", async () => {
    const app = await startApp({ mail: false });
    apps.push(app);
    expect((await get(`${app.url}/mail/v1/accounts`)).status).toBe(404);
    expect(await app.mail.accounts()).toEqual([]);
  });
});

describe("/mail/v1: Eingaben", () => {
  it("kaputte und unvollständige Eingaben → 400 mit Feld; zu große Körper → 413", async () => {
    const { app, api } = await setup();
    const u = app.url + "/mail/v1";
    expect((await post(`${u}/accounts`, "{nope")).body).toEqual({ error: "body is not JSON" });
    const cases: [unknown, string | undefined][] = [
      [{ ...accountInput(), email: "not-an-address" }, "email"],
      [{ ...accountInput(), password: "" }, "password"],
      [{ ...accountInput(), imap: { host: "imap.example.org", port: 99999, secure: true } }, "imap"],
      [{ ...accountInput(), imap: { host: "imap.example.org/evil path", port: 993, secure: true } }, "imap"],
      [{ ...accountInput(), smtp: { host: "smtp.example.org", port: 465 } }, "smtp"],
      [{ ...accountInput(), smtp: undefined }, "smtp"],
      [[], undefined],
    ];
    for (const [body, field] of cases) {
      for (const path of ["/accounts", "/accounts/test"]) {
        const r = await post(u + path, body);
        expect([r.status, r.body?.field], JSON.stringify(body)).toEqual([400, field]);
        expect(typeof r.body?.error).toBe("string");
      }
    }
    expect(await api.accounts()).toEqual([]);
    expect((await send(`${u}/accounts/x`, "PATCH", { email: "new@example.org", paused: "yes" })).status).toBe(400);
    expect((await send(`${u}/accounts/x`, "PATCH", { paused: true })).status).toBe(404);
    expect((await post(`${u}/messages/flags`, { ids: [], unread: true })).status).toBe(400);
    expect((await post(`${u}/messages/flags`, { ids: ["a"] })).status).toBe(400);
    expect((await post(`${u}/messages/flags`, { ids: ["a"], unread: "yes" })).status).toBe(400);
    expect((await post(`${u}/messages/flags`, { ids: Array.from({ length: 501 }, (_, i) => `m${i}`), unread: true })).status).toBe(400);
    expect((await post(`${u}/messages/move`, { ids: ["a"] })).status).toBe(400);
    expect((await post(`${u}/messages/move`, { ids: ["a"], to: "trash" })).status).toBe(404);
    expect((await post(`${u}/send`, { accountId: "a", to: [{ address: "nope" }], subject: "s", text: "t" })).status).toBe(400);
    expect((await post(`${u}/send`, { accountId: "a", to: [{ address: "a@example.org" }], subject: "s\r\nBcc: x@example.org", text: "t" })).status).toBe(400);
    expect((await post(`${u}/send`, { accountId: "a", to: [{ address: "a@example.org" }], subject: "s" })).status).toBe(400);
    expect((await post(`${u}/drafts`, { accountId: "a", to: [], subject: "s", text: "t" })).status).toBe(404);
    for (const q of ["limit=0", "limit=101", "limit=abc", "before=-1", "before=x"]) expect((await get(`${u}/threads?${q}`)).status, q).toBe(400);
    expect((await get(`${u}/threads?limit=100&unread=1&flagged=1&q=x`)).body).toEqual({ threads: [], more: false });
    expect((await get(`${u}/threads?folder=Some/Path`)).status).toBe(400);
    expect((await get(`${u}/folders?account=nope`)).status).toBe(404);
    expect((await get(`${u}/wait?after=x`)).status).toBe(400);
    expect((await get(`${u}/wait?timeout=soon`)).status).toBe(400);
    expect((await get(`${u}/threads/nope`)).status).toBe(404);
    expect((await get(`${u}/messages/nope`)).status).toBe(404);
    expect((await get(`${u}/messages/nope/attachments/1`)).status).toBe(404);
    // Grenzen: 1 MiB überall, 8 MiB beim Senden und bei Entwürfen
    const big = (n: number) => JSON.stringify({ accountId: "a", to: [{ address: "a@example.org" }], subject: "s", text: "x".repeat(n) });
    expect((await post(`${u}/messages/flags`, JSON.stringify({ ids: ["a"], unread: true, pad: "x".repeat(1 << 20) }))).status).toBe(413);
    expect((await post(`${u}/send`, big(2 << 20))).status).toBe(404);
    expect((await post(`${u}/send`, big(5 << 20))).status).toBe(400);
    expect((await post(`${u}/drafts`, big(9 << 20))).status).toBe(413);
  });
});

it.each([false, true])("returns partial SMTP acceptance on replay without sending twice (attachments %s)", async (files) => {
  const { api, box, transport } = await setup();
  const account = await api.addAccount(accountInput());
  const rejected = ["lee@example.org", "sam@example.org"];
  const send = transport.sendMail.bind(transport);
  const smtp: MailTransport = transport;
  smtp.sendMail = async (creds, mail) => {
    await send(creds, { ...mail, to: mail.to.filter((address) => !rejected.includes(address)) });
    return { rejected };
  };
  const input = {
    accountId: account.id, to: [{ address: "anna@example.org" }], cc: [{ address: rejected[0]! }], bcc: [{ address: rejected[1]! }],
    subject: "Report", text: "Hello", ...(files ? { attachments: [{ filename: "a.txt", contentType: "text/plain", base64: "YQ==" }] } : {}),
  };
  const op = "4f0c1c1e-0000-4000-8000-000000000601";
  expect(await api.send(input, op)).toEqual({ rejected });
  expect(await api.send(input, op)).toEqual({ rejected });
  expect(box.sent).toHaveLength(1);
});

describe("/mail/v1 über httpMailApi", () => {
  it("Konto prüfen und anlegen, lesen, Anhang laden, markieren, verschieben, senden, Entwurf, Long-Poll, entfernen", async () => {
    const { app, box, api } = await setup();
    await box.deliver({ from: { name: "Ann", address: "ann@example.org" }, subject: "Hello", text: "Hi there", messageId: "<h1@x>", date: day(1) });
    await box.appendRaw("INBOX", Buffer.from([
      "From: bob@example.org", `To: ${ME}`, "Subject: File", "Message-ID: <f1@x>", "Date: Wed, 02 Dec 2026 09:00:00 +0000", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="b"', "",
      "--b", "Content-Type: text/plain", "", "See attachment.", "--b", "Content-Type: text/html; name=\"Übersicht.html\"", "Content-Disposition: attachment; filename*=UTF-8''%C3%9Cbersicht.html", "", "<script>alert(1)</script>", "--b--", "",
    ].join("\r\n")));

    const wrong = await api.testAccount(accountInput(ME, "nope")).catch((e: unknown) => e);
    expect(wrong).toBeInstanceOf(MailError);
    expect([(wrong as MailError).status, (wrong as MailError).field]).toEqual([422, "password"]);
    await api.testAccount(accountInput());
    const created = await post(`${app.url}/mail/v1/accounts`, accountInput());
    expect(created.status).toBe(201);
    expect(JSON.stringify(created.body)).not.toContain("secret");
    const account = (await api.accounts())[0]!;
    expect(account.email).toBe(ME);
    await until(async () => (await api.accounts())[0]?.state === "connected");
    await api.syncAccount(account.id);

    expect((await api.folders(account.id)).map((f) => f.role)).toEqual(["inbox", "sent", "drafts", "trash", "junk"]);
    const list = await api.threads({ accountId: account.id, folder: "inbox", limit: 10 });
    expect(list.threads.map((t) => t.subject)).toEqual(["File", "Hello"]);
    expect((await api.threads({ q: "ann@", unread: true })).threads.map((t) => t.subject)).toEqual(["Hello"]);
    const thread = await api.thread(list.threads[0]!.id);
    const file = thread.messages[0]!;
    expect([file.text.trim(), file.attachments.map((a) => a.filename)]).toEqual(["See attachment.", ["Übersicht.html"]]);
    expect((await api.message(file.id)).id).toBe(file.id);

    // Anhang: als Datei zum Speichern, nie als HTML
    const res = await fetch(app.url + mailAttachmentPath(file.id, file.attachments[0]!.id), { headers: auth });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="_bersicht.html"; filename*=UTF-8''%C3%9Cbersicht.html`);
    expect(await res.text()).toBe("<script>alert(1)</script>");

    const hello = list.threads[1]!.messageIds[0]!;
    await api.setFlags([hello], { unread: false, flagged: true });
    expect([...box.folder("INBOX").messages[0]!.flags].sort()).toEqual(["\\Flagged", "\\Seen"]);
    expect((await api.accounts())[0]!.unread).toBe(1);

    // Long-Poll: wartet, antwortet mit dem Ereignis; ein abgebrochener Aufruf hinterlässt nichts
    const seq = (await api.wait(0, { timeoutSeconds: 1 })).seq;
    const waiting = api.wait(seq, { timeoutSeconds: 20 });
    await box.deliver({ from: "carl@example.org", subject: "Fresh", text: "new", date: day(5) });
    const changes = await waiting;
    expect(changes.seq).toBeGreaterThan(seq);
    await until(async () => (await api.wait(seq, { timeoutSeconds: 1 })).events.some((e) => e.type === "mail.received" && e.subject === "Fresh"));
    const ctl = new AbortController();
    const aborted = api.wait((await api.wait(0, { timeoutSeconds: 1 })).seq, { timeoutSeconds: 50, signal: ctl.signal }).catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 30));
    ctl.abort();
    expect((await aborted as Error).name).toBe("AbortError");

    await api.send({ accountId: account.id, to: [{ address: "ann@example.org" }], subject: "Re: Hello", text: "Hi Ann", replyTo: hello });
    expect(box.sent[0]!.raw.toString()).toMatch(/^In-Reply-To: <h1@x>$/m);
    await api.saveDraft({ accountId: account.id, to: [], subject: "Later", text: "…" });
    expect(box.folder("Drafts").messages).toHaveLength(1);

    await api.move([hello], "archive");
    expect((await api.threads({ folder: "archive" })).threads.map((t) => t.subject)).toEqual(["Hello"]);

    const paused = await api.updateAccount(account.id, { paused: true, name: "Work" });
    expect([paused.state, paused.name]).toEqual(["paused", "Work"]);
    await api.removeAccount(account.id);
    expect(await api.accounts()).toEqual([]);
    expect((await api.threads()).threads).toEqual([]);
  });

  it("Schließen der App beendet offene Long-Polls", async () => {
    const { app, api } = await setup();
    const seq = (await api.wait(0, { timeoutSeconds: 1 })).seq;
    const pending = api.wait(seq, { timeoutSeconds: 50 }).catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 30));
    const started = Date.now();
    apps = [];
    await app.close();
    await pending;
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe("/mail/v1: aus dem Browser", () => {
  it("der Preflight erlaubt PATCH (Konto ändern) für den eingetragenen Origin", async () => {
    const app = await startApp({ allowedOrigin: "https://app.example.org", mail: { transport: new FakeMailTransport() } });
    apps.push(app);
    const r = await fetch(`${app.url}/mail/v1/accounts/x`, { method: "OPTIONS", headers: { Origin: "https://app.example.org", "Access-Control-Request-Method": "PATCH" } });
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://app.example.org");
    expect(r.headers.get("access-control-allow-methods")).toMatch(/\bPATCH\b/);
  });
});

describe("Reply review", () => {
  it("prepares once, rejects recipient injection and sends only one explicitly reviewed reply", async () => {
    const { app, box, api } = await setup();
    await box.deliver({ from: "lisa@example.net", subject: "Project check-in", text: "Do you have an update?" });
    const account = await api.addAccount(accountInput());
    await until(async () => (await api.accounts())[0]?.state === "connected");
    const saved = await api.updateAccount(account.id, {
      signature: { text: "Default" }, replySignature: { text: "", html: "<b>Team</b><script>bad()</script>" },
      forwardSignature: { text: "Forward" },
    });
    expect(saved.replySignature?.text).toBe("Team");
    expect(saved.replySignature?.html).not.toContain("script");
    expect((await api.accounts())[0]?.forwardSignature?.text).toBe("Forward");
    const [candidate] = await api.reviewCandidates!(account.id);
    expect(candidate?.source).toContain("Do you have an update?");
    const messageId = candidate!.messageId;
    await api.prepareReply!(account.id, messageId, "Proposed response");
    await expect(api.prepareReply!(account.id, messageId, "Duplicate")).rejects.toMatchObject({ status: 409 });
    expect(await api.reviewCandidates!(account.id)).toEqual([]);
    expect((await api.reviewBatch!(account.id)).rows[0]?.text).toBe("Proposed response");
    const input = { messageId, text: "Reviewed response", signature: "replySignature" } as const;
    const bad = await post(app.url + "/mail/v1/review/send", { ...input, to: "someone@example.net" });
    expect(bad.status).toBe(400);
    expect(box.sent).toHaveLength(0);
    const sent = await Promise.allSettled([api.sendReviewed!(input), api.sendReviewed!(input)]);
    expect(sent.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(box.sent).toHaveLength(1);
    expect(box.sent[0]?.to).toEqual(["lisa@example.net"]);
    expect(Buffer.from(box.sent[0]!.raw).toString()).toContain("Reviewed response");
    expect(Buffer.from(box.sent[0]!.raw).toString()).toContain("Team");
    expect((await api.reviewBatch!(account.id)).rows).toEqual([]);
  });
});

it("schickt die Texte einer Unterhaltung beim Auffrischen nicht noch einmal und löst Kennungen ohne Inhalte auf", async () => {
  const { app, api, box, transport } = await setup();
  const long = "Lorem ipsum dolor. ".repeat(3000);
  await box.deliver({ from: "a@example.org", messageId: "<a@x>", subject: "Plan", text: long, date: day(1) });
  await box.deliver({ from: "b@example.org", inReplyTo: "<a@x>", subject: "Re: Plan", text: "Short", date: day(2) });
  await api.addAccount(accountInput());
  await until(async () => (await api.threads()).threads[0]?.count === 2, "both messages");
  const t = (await api.threads()).threads[0]!;
  let sources = 0;
  transport.fail = (step) => { if (step === "source") sources++; return undefined; };
  const ids = await api.messageIds!([t.id, "unknown"]);
  expect(ids).toEqual({ ids: [...t.messageIds, "unknown"], threads: 1 });
  expect(sources).toBe(0);

  const sizes: number[] = [];
  const watched = httpMailApi({ url: app.url, token: TOKEN, fetch: async (url, init) => {
    const res = await fetch(url, init), body = await res.text();
    sizes.push(body.length);
    return new Response(body, { status: res.status });
  } });
  const first = await watched.thread(t.id), again = await watched.thread(t.id);
  expect(again).toEqual(first);
  expect(first.messages[0]!.text.trim()).toBe(long.trim());
  expect(sizes[0]).toBeGreaterThan(long.length);
  expect(sizes[1]).toBeLessThan(5_000);
  // Was sich ohne die Texte ändert, kommt trotzdem an; eine neue Nachricht bringt alles neu.
  await watched.setFlags([t.messageIds[0]!], { unread: false, flagged: true });
  const marked = await watched.thread(t.id);
  expect(marked.messages.map((m) => [m.unread, m.flagged, m.text])).toEqual([[false, true, first.messages[0]!.text], [true, false, first.messages[1]!.text]]);
  await box.deliver({ from: "a@example.org", inReplyTo: "<a@x>", subject: "Re: Plan", text: "Third", date: day(3) });
  await until(async () => (await watched.thread(t.id)).messages.length === 3, "third message");
  expect((await watched.thread(t.id)).messages.at(-1)!.text.trim()).toBe("Third");
  // Ältere Apps fragen ohne `have` und bekommen immer alles.
  const plain = (await get(`${app.url}/mail/v1/threads/${t.id}`)).body as unknown as { thread: { messages: { text: string }[] } };
  expect(plain.thread.messages.every((m) => m.text.length > 0)).toBe(true);
});

it("round-trips user-picked files in drafts and SMTP, exports original .eml and searches cached messages", async () => {
  const { app, api, box } = await setup();
  await box.deliver({ from: "person@example.org", to: [ME], subject: "Project review", text: "Agenda", date: day(2) });
  await box.deliver({ from: "other@example.org", subject: "Project review", text: "Follow-up", date: day(3) });
  const account = await api.addAccount(accountInput());
  await until(async () => (await api.accounts())[0]?.state === "connected");
  const agent = mailToolHost(api);
  const paths = await agent.call("mail_list", { account: account.id, list_folders: true }, new AbortController().signal);
  expect(paths.text).toContain("INBOX");
  const { threads } = await api.threads({ q: 'from:person to:me subject:"Project review" after:2026-12-02 before:2026-12-03 is:unread' });
  expect(threads).toHaveLength(1);
  expect(threads[0]?.participants[0]?.address).toBe("person@example.org");
  const id = threads[0]!.messageIds[0]!;
  const source = await fetch(app.url + "/mail/v1/messages/" + id + "/source", { headers: auth });
  expect(source.headers.get("Content-Type")).toContain("message/rfc822");
  expect(source.headers.get("Content-Disposition")).toContain(".eml");
  expect(Buffer.from(await source.arrayBuffer())).toEqual(box.folder("INBOX").messages[0]!.raw);
  const base64 = Buffer.from([0, 1, 3, 238, 8, 15]).toString("base64");
  const attachment = { filename: "folder/report.bin", contentType: "application/octet-stream", base64 };
  const input = { accountId: account.id, to: [{ address: "anna@example.org" }], subject: "Report", text: "See attached", attachments: [attachment] };
  await api.saveDraft(input);
  expect(box.sent).toHaveLength(0);
  const drafts = await api.threads({ folder: "drafts", q: "has:attachment subject:report" });
  expect(drafts.threads).toHaveLength(1);
  const draft = await api.message(drafts.threads[0]!.messageIds[0]!);
  expect(draft.attachments[0]).toMatchObject({ filename: "report.bin", size: 6 });
  expect(Buffer.from((await app.mail.attachment(draft.id, draft.attachments[0]!.id)).bytes).toString("base64")).toEqual(base64);
  const url = app.url + "/mail/v1/outbox/send";
  for (const invalid of [{ ...attachment, base64: "not valid!" }, { ...attachment, path: "forbidden" }]) {
    expect((await post(url, { ...input, attachments: [invalid] })).status).toBe(400);
  }
  expect((await post(app.url + "/mail/v1/send", input)).status).toBe(400);
  expect(box.sent).toHaveLength(0);
  await api.send(input);
  expect(box.sent).toHaveLength(1);
  expect(Buffer.from(box.sent[0]!.raw).toString()).toContain(base64);
});
