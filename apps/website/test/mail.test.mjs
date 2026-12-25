// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The confirmation mail of the waitlist (server/mail.mjs) and its link. The mail server is a fake on this machine with
// a certificate made for the run (openssl): these tests never send anything out.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as tcpServer } from "node:net";
import { createServer as tlsServer, TLSSocket } from "node:tls";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { SUBJECT, asciiAddress, buildMail, createMails, mailConfig, mailHtml, mailText, quoted, sendMail } from "../server/mail.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), ".."), SERVER = join(ROOT, "server", "waitlist.mjs"), REPO = join(ROOT, "..", "..");
const TMP = mkdtempSync(join(tmpdir(), "based-mail-"));
after(() => rmSync(TMP, { recursive: true, force: true }));
const CERT = join(TMP, "cert.pem"), KEY = join(TMP, "key.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", KEY, "-out", CERT], { stdio: "ignore" });
const pem = { cert: readFileSync(CERT), key: readFileSync(KEY) };
const LEAVE = "https://basednotes.app/api/waitlist/leave?t=abc", PICTURE = Buffer.from("picture");

/** A mail server on 127.0.0.1. `answer(line)` may return a line of its own instead of the usual one. */
async function fakeSmtp({ implicit = false, answer = () => undefined } = {}) {
  const mails = [], lines = [], open = new Set();
  const talk = (sock, secure) => {
    let buf = "", data, mail = { secure };
    const say = (l) => sock.write(`${l}\r\n`);
    sock.on("error", () => {});
    const onData = (d) => {
      buf += d;
      for (;;) {
        if (data) { const end = buf.indexOf("\r\n.\r\n"); if (end < 0) return; mail.raw = buf.slice(0, end).replace(/^\.\./gm, "."); buf = buf.slice(end + 5); data = false; const own = answer("(message)"); if (own) say(own); else { mails.push(mail); say("250 2.0.0 Ok"); } continue; }
        const at = buf.indexOf("\r\n"); if (at < 0) return;
        const line = buf.slice(0, at); buf = buf.slice(at + 2); lines.push(line);
        const own = answer(line); if (own) { say(own); continue; }
        if (/^EHLO/.test(line)) say(`250-localhost\r\n${secure ? "250 AUTH PLAIN" : "250 STARTTLS"}`);
        else if (line === "STARTTLS") { say("220 go"); sock.off("data", onData); return talk(new TLSSocket(sock, { isServer: true, ...pem }), true); }
        else if (/^AUTH PLAIN /.test(line)) { mail.login = Buffer.from(line.slice(11), "base64").toString().split("\0").slice(1); say("235 ok"); }
        else if (/^MAIL FROM/.test(line)) { mail.from = line.slice(10); say("250 ok"); }
        else if (/^RCPT TO/.test(line)) { mail.to = line.slice(8); say("250 ok"); }
        else if (line === "DATA") { data = true; say("354 go"); }
        else if (line === "QUIT") { say("221 bye"); sock.end(); }
        else say("500 what");
      }
    };
    sock.on("data", onData);
    if (!secure || implicit) say("220-hello\r\n220 localhost");
  };
  const server = implicit ? tlsServer(pem, (s) => talk(s, true)) : tcpServer((s) => talk(s, false));
  server.on("connection", (s) => { open.add(s); s.on("close", () => open.delete(s)); s.on("error", () => {}); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return { mails, lines, port, close: () => new Promise((r) => { server.close(r); for (const s of open) s.destroy(); }), env: { WAITLIST_SMTP_HOST: "localhost", WAITLIST_SMTP_PORT: String(port), WAITLIST_SMTP_USER: "me@icloud.example", WAITLIST_SMTP_PASS: "abcd-efgh", WAITLIST_SMTP_CA: CERT } };
}
const until = async (ok, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const unquote = (s) => Buffer.from(s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
const linkIn = (raw) => /https:\/\/basednotes\.app(\/api\/waitlist\/leave\?t=[A-Za-z0-9_-]{32})\s/.exec(unquote(raw))[1];

async function withService(fn, env = {}) {
  const dir = mkdtempSync(join(TMP, "w-"));
  const all = { ...process.env, PORT: "0", WAITLIST_DB: join(dir, "w.sqlite"), WAITLIST_ORIGINS: "https://basednotes.app", WAITLIST_STATS_TOKEN: "stats", NOTION_TOKEN: "", NOTION_BACKLOG_DATA_SOURCE: "", WAITLIST_SMTP_HOST: "", ...env };
  const child = spawn(process.execPath, ["--no-warnings", SERVER], { env: all, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stderr.on("data", (d) => { log += d; });
  const port = await new Promise((resolve, reject) => { child.stdout.on("data", (d) => { const m = /service on :(\d+)/.exec(d); if (m) resolve(m[1]); }); child.on("exit", () => reject(new Error(log))); });
  const base = `http://127.0.0.1:${port}`;
  // not execFileSync: it would stop the fake mail server in this process too
  const cli = async (...a) => (await promisify(execFile)(process.execPath, ["--no-warnings", SERVER, ...a], { env: all, encoding: "utf8", timeout: 10_000 })).stdout;
  const join_ = (email) => fetch(`${base}/api/waitlist`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) });
  try { await fn({ base, cli, join: join_, log: () => log, stats: async () => (await (await fetch(`${base}/api/waitlist/stats`, { headers: { authorization: "Bearer stats" } })).json()) }); }
  finally { const gone = new Promise((r) => child.once("exit", r)); child.kill(); await gone; }
}

test("mail: says what is true today, carries the way out, loads nothing", () => {
  for (const s of [mailText(LEAVE), mailHtml(LEAVE)]) {
    assert.match(s, /You're on the list\./); assert.match(s, /nothing to download yet/); assert.ok(s.includes(LEAVE)); assert.match(s, /\/imprint\//); assert.match(s, /\/privacy\//);
    assert.doesNotMatch(s, /[—–·]/);
  }
  assert.deepEqual([...mailHtml(LEAVE).matchAll(/src="([^"]+)"/g)].map((m) => m[1]), ["cid:list@basednotes.app"], "the picture is attached, not loaded");
  const raw = buildMail({ to: "a@example.org", from: "hello@basednotes.app", leave: LEAVE, id: "one", picture: PICTURE });
  assert.ok(raw.split("\r\n").every((l) => l.length <= 998 && !/[\r\n]/.test(l)), "clean lines");
  assert.match(raw, new RegExp(`\r\nSubject: ${SUBJECT}\r\n`)); assert.match(raw, /\r\nList-Unsubscribe: <https:[^>]+>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n/);
  assert.ok(unquote(raw).includes("Gföhl")); assert.ok(raw.includes(PICTURE.toString("base64")));
  const id = (x) => /Message-ID: (\S+)/.exec(buildMail({ to: "a@example.org", from: "b@example.org", leave: LEAVE, id: x, picture: PICTURE }))[1];
  assert.equal(id("one"), id("one"), "a retry keeps its Message-ID"); assert.notEqual(id("one"), id("two"));
  const long = `${"ö".repeat(60)} = end `; assert.equal(unquote(quoted(long)), long); assert.ok(quoted(long).split("\r\n").every((l) => l.length <= 76));
  assert.equal(asciiAddress("a@bücher.example"), "a@xn--bcher-kva.example"); assert.equal(asciiAddress("ä@example.org"), undefined);
  assert.equal(mailConfig({ WAITLIST_SMTP_HOST: "x", WAITLIST_SMTP_USER: "y" }), undefined, "incomplete: off");
});

test("smtp: STARTTLS and TLS, login only when encrypted, a stranger's certificate stops it", async () => {
  assert.equal(mailConfig({ WAITLIST_SMTP_HOST: "x", WAITLIST_SMTP_USER: "u", WAITLIST_SMTP_PASS: "p", WAITLIST_SMTP_PORT: "465" }).direct, true);
  for (const direct of [false, true]) {
    const smtp = await fakeSmtp({ implicit: direct });
    const cfg = { host: "localhost", port: smtp.port, direct, user: "u", pass: "p", from: "hello@basednotes.app", ca: pem.cert };
    await sendMail(cfg, "a@example.org", "Subject: x\r\n\r\n.dot\r\nend\r\n");
    assert.deepEqual(smtp.mails.map((m) => [m.secure, m.login, m.from, m.to]), [[true, ["u", "p"], "<hello@basednotes.app>", "<a@example.org>"]]);
    assert.match(smtp.mails[0].raw, /\r\n\.dot\r\nend/, "a dot at the start of a line survives");
    await assert.rejects(sendMail({ ...cfg, ca: undefined }, "a@example.org", "x"), /certificate/);
    assert.equal(smtp.lines.filter((l) => l.startsWith("AUTH")).length, 1, "no login without a trusted certificate");
    await smtp.close();
  }
  const noTls = await fakeSmtp({ answer: (l) => (l === "STARTTLS" ? "502 no" : undefined) });
  await assert.rejects(sendMail({ host: "localhost", port: noTls.port, user: "u", pass: "geheim", from: "f@example.org", ca: pem.cert }, "a@example.org", "x"), /STARTTLS: 502/);
  assert.ok(!noTls.lines.some((l) => l.startsWith("AUTH"))); await noTls.close();
  const wrong = await fakeSmtp({ answer: (l) => (l.startsWith("AUTH") ? "535 bad login" : undefined) });
  await assert.rejects(sendMail({ host: "localhost", port: wrong.port, user: "u", pass: "geheim", from: "f@example.org", ca: pem.cert }, "a@example.org", "x"), (e) => /^login: 535/.test(e.message) && !e.message.includes("geheim") && !e.refused);
  await wrong.close();
});

test("sign-up: one confirmation per address, and its link takes the address off", async () => {
  const smtp = await fakeSmtp();
  await withService(async ({ base, cli, join: signUp, stats }) => {
    assert.deepEqual(await (await signUp("Ada@Example.org")).json(), { ok: true, mail: true });
    assert.ok(await until(() => smtp.mails.length === 1)); assert.equal(smtp.mails[0].to, "<ada@example.org>");
    assert.ok(await until(async () => (await stats()).mails.sent === 1));
    assert.deepEqual(await (await signUp("ada@example.org")).json(), { ok: true, mail: true }, "same answer for a known address");
    await new Promise((r) => setTimeout(r, 200)); assert.equal(smtp.mails.length, 1, "no second mail");
    const link = base + linkIn(smtp.mails[0].raw);
    let res = await fetch(link); assert.equal(res.status, 200); assert.match(await res.text(), /<form method="post"/);
    assert.match(await cli("export"), /ada@example\.org/, "opening the link deletes nobody");
    await cli("invite", "ada@example.org");
    res = await fetch(link, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
    assert.match(await res.text(), /You are off the list/); assert.doesNotMatch(await cli("export") + await cli("invites"), /ada@/, "list and invitation");
    assert.match(await (await fetch(link)).text(), /You are not on the list/);
    assert.match(await (await fetch(`${base}/api/waitlist/leave?t=nope`)).text(), /You are not on the list/);
    assert.match(await cli("mails", "test", "me@example.org"), /sent to me@example\.org/); assert.ok(await until(() => smtp.mails.at(-1).to === "<me@example.org>"));
  }, smtp.env);
  await smtp.close();
});

test("sign-up: without a mail server it works as before, and the confirmation follows once there is one", async () => {
  await withService(async ({ cli, join: signUp, stats }) => {
    assert.deepEqual(await (await signUp("a@example.org")).json(), { ok: true, mail: false });
    assert.deepEqual((await stats()).mails, { configured: false, sent: 0, waiting: 1, failed: 0 });
    await assert.rejects(cli("mails", "test", "me@example.org"), /not configured/);
  });
});

test("queue: tries again later, gives up on a refused address, keeps the daily limit, leaves old sign-ups alone", async () => {
  const db = new DatabaseSync(":memory:"), quiet = { log() {}, error() {} }, day = (n) => new Date(Date.now() - n * 86400_000).toISOString();
  db.exec("CREATE TABLE waitlist (email TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, consent TEXT NOT NULL)");
  const add = (email, at = day(0)) => db.prepare("INSERT INTO waitlist (email, created_at, updated_at, consent) VALUES (?, ?, ?, '')").run(email, at, at);
  add("before@example.org", day(20));
  const env = { WAITLIST_SMTP_HOST: "x", WAITLIST_SMTP_USER: "u", WAITLIST_SMTP_PASS: "p", WAITLIST_MAIL_BACKOFF_MS: "1", WAITLIST_MAIL_MAX_PER_DAY: "3" };
  const got = []; let fail;
  const mails = createMails({ db, site: "https://basednotes.app", env, log: quiet, send: async (_c, to) => { if (fail) throw Object.assign(new Error(`no ${to}`), fail); got.push(to); } });
  createMails({ db, site: "", env, log: quiet }); // opening the same file twice is fine
  const sign = (e, at) => { add(e, at); mails.queue(e); };
  sign("a@example.org"); fail = { refused: false }; await mails.pump(); assert.deepEqual(mails.stats(), { configured: true, sent: 0, waiting: 1, failed: 0 });
  await new Promise((r) => setTimeout(r, 5)); fail = undefined; await mails.pump(); assert.deepEqual(got, ["a@example.org"]);
  sign("gone@example.org"); fail = { refused: true }; await mails.pump(); assert.equal(mails.stats().failed, 1);
  fail = undefined; await new Promise((r) => setTimeout(r, 5)); await mails.pump(); assert.equal(got.length, 1, "not tried again");
  sign("late@example.org", day(8)); await mails.pump(); assert.equal(got.length, 1, "a confirmation a week later only confuses");
  for (const e of ["b@example.org", "c@example.org", "d@example.org"]) sign(e);
  await mails.pump(); assert.equal(got.length, 3, "three a day"); assert.ok(!got.includes("before@example.org"));
});

test("deploy: the mail variables reach the service, the setup asks for the password on the server", () => {
  const at = (f) => readFileSync(join(REPO, "deploy", "website", f), "utf8");
  for (const f of ["docker-compose.yml", "edge/docker-compose.yml"]) for (const v of ["HOST", "PORT", "USER", "PASS"]) assert.ok(at(f).includes(`WAITLIST_SMTP_${v}: \${WAITLIST_SMTP_${v}:-}`), `${f}: ${v}`);
  assert.match(at(".env.example"), /# WAITLIST_SMTP_PASS=/); assert.match(at("README.md"), /setup-mail\.sh/);
  assert.match(at("setup-mail.sh"), /read -rs/, "the password is typed in, not passed as an argument");
  execFileSync("bash", ["-n", join(REPO, "deploy", "website", "setup-mail.sh")]);
});
