// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Mail und Kalender: der echte Based-Server mit dem echten Transport (imapflow, nodemailer, CalDAV über HTTP)
// gegen nachgestellte Anbieter im selben Prozess – hoodiecrow-imap (IMAP, MIT), smtp-server (SMTP, MIT-0) und ein
// kleiner CalDAV-Server. Für Abläufe im Browser (apps/web/e2e/mail-real.spec.ts) und zum Durchspielen von Hand:
//
//   pnpm --filter @based/server exec tsx test/real-stack.ts --web http://localhost:4173 [--port 0] [--mails 200] [--inbox-limit 30] [--share]
//
// `--share` (Abnahme E3, Buchung): das eingeschränkte Tor (`listenPublic`) hinter einem TLS-Abschluss mit selbstsigniertem
// Zertifikat, wie im Betrieb `BASED_SHARE_PORT` hinter HTTPS; `shareURL` ist dann `https://127.0.0.1:<port>`.
//
// Der Prozess meldet seine Adressen als JSON (über `process.send` an den Elternprozess, sonst auf stdout). Über die
// Steuerung (`control`) stellt ein Test Mail zu, nimmt den IMAP-Server weg, füllt das Postfach oder ändert einen Termin
// „von außen“. Nichts davon erreicht ein fremdes Netz: alles lauscht auf 127.0.0.1.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createTLSServer } from "node:https";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SMTPServer } from "smtp-server";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { createImapSmtpTransport } from "../src/mail/imap-transport.js";

const require = createRequire(import.meta.url);
interface Hoodiecrow {
  listen(port: number, host: string, cb: () => void): void;
  close(cb?: () => void): void;
  address(): { port: number };
  appendMessage(mailbox: string, flags: string[], internaldate: string | undefined, raw: string): void;
  users: Record<string, { password: string }>;
}
const hoodiecrow = require("hoodiecrow-imap") as (options: Record<string, unknown>) => Hoodiecrow;
const certDir = join(dirname(require.resolve("hoodiecrow-imap/package.json")), "cert");
const credentials = { key: readFileSync(join(certDir, "server.key")), cert: readFileSync(join(certDir, "server.crt")) };

export const STACK_TOKEN = "real-stack-token-0123456789";
export const STACK_USER = "ann@northwind.test";
export const STACK_PASSWORD = "app-password";

export interface StackInfo {
  /** Based-Server (Einstellungen → Sync & server). */
  server: string;
  token: string;
  imap: number;
  smtp: number;
  /** CalDAV-Startadresse (http, nur im Test erlaubt). */
  caldav: string;
  /** Steuerung: POST /deliver, /imap, /smtp, /quota, /caldav/edit, /caldav/add, /caldav/move, /caldav/remove, /caldav/clear; GET /state. */
  control: string;
  /** Mit `--share`: HTTPS-Adresse des Freigabe-Tors (selbstsigniert). */
  share?: string;
  user: string;
  password: string;
}

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};
const port = (name: string) => Number(arg(name, "0"));

const HOUR = 3_600_000;
const imapDate = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
};
const rfcDate = (ms: number) => new Date(ms).toUTCString().replace("GMT", "+0000");

let serial = 0;
/** Namen mit Umlauten so, wie Mailprogramme sie schreiben (RFC 2047). */
const header = (value: string) => value.replace(/^([^<]*[^\p{ASCII}][^<]*?)(\s*<)/u, (_m, name: string, rest: string) => `=?UTF-8?B?${Buffer.from(name.trim()).toString("base64")}?=${rest}`);
function raw(o: { from: string; to?: string; subject: string; text: string; date: number; id?: string; replyTo?: string; refs?: string[]; attachment?: { name: string; type: string; content: string } }): string {
  const id = o.id ?? `<seed-${++serial}@northwind.test>`;
  const head = [`From: ${header(o.from)}`, `To: ${header(o.to ?? `Ann Lee <${STACK_USER}>`)}`, `Subject: ${o.subject}`, `Message-ID: ${id}`, `Date: ${rfcDate(o.date)}`, "MIME-Version: 1.0"];
  if (o.replyTo) head.push(`In-Reply-To: ${o.replyTo}`);
  if (o.refs?.length) head.push(`References: ${o.refs.join(" ")}`);
  if (!o.attachment) return [...head, "Content-Type: text/plain; charset=utf-8", "", o.text].join("\r\n");
  return [...head, 'Content-Type: multipart/mixed; boundary="b"', "", "--b", "Content-Type: text/plain; charset=utf-8", "", o.text, "--b", `Content-Type: ${o.attachment.type}; name="${o.attachment.name}"`, `Content-Disposition: attachment; filename="${o.attachment.name}"`, "Content-Transfer-Encoding: base64", "", Buffer.from(o.attachment.content).toString("base64"), "--b--", ""].join("\r\n");
}

/** Postfach wie nach ein paar Wochen Alltag: `count` Mails, darunter Unterhaltungen, Ungelesenes und Anhänge. */
function seed(count: number, now: number) {
  const people = ["Lena Hoffmann <lena@northwind.test>", "Jonas Weber <jonas.weber@atelier.test>", "Mara Lindqvist <mara@northwind.test>", "Tomás Ortega <tomas@northwind.test>", "Priya Raman <priya@studio.test>", "Dr. Felix Brandt <brandt@praxis.test>", "Ines Kowalski <ines@verein.test>", "Northwind Billing <billing@northwind.test>"];
  const subjects = ["Lunch on Friday?", "Invoice 2026-118", "Notes from the client call", "Your appointment on Monday", "Photos from the weekend", "Budget review moved", "Welcome to the team calendar", "Question about the proposal", "Train tickets for January", "Minutes of the board meeting"];
  const messages: { raw: string; flags: string[]; internaldate: string }[] = [];
  const add = (m: Parameters<typeof raw>[0], flags: string[] = ["\\Seen"]) => messages.push({ raw: raw(m), flags, internaldate: imapDate(m.date) });
  // Eine Unterhaltung mit vier Nachrichten (References), die letzte ungelesen.
  add({ from: people[2]!, subject: "Offsite planning", text: "Hi all,\n\nI booked the house by the lake for the offsite, 14-16 January. Please tell me by Friday whether you can make it.\n\nMara", date: now - 50 * HOUR, id: "<offsite-1@northwind.test>" });
  add({ from: people[3]!, subject: "Re: Offsite planning", text: "I'm in. I can drive and take three people.\n\n> I booked the house by the lake for the offsite, 14-16 January.", date: now - 47 * HOUR, id: "<offsite-2@northwind.test>", replyTo: "<offsite-1@northwind.test>", refs: ["<offsite-1@northwind.test>"] });
  add({ from: people[0]!, subject: "Re: Offsite planning", text: "Same here. Is there a kitchen? Then I would plan the dinner for the first evening.", date: now - 30 * HOUR, id: "<offsite-3@northwind.test>", replyTo: "<offsite-2@northwind.test>", refs: ["<offsite-1@northwind.test>", "<offsite-2@northwind.test>"] });
  add({ from: people[3]!, subject: "Re: Offsite planning", text: "Great. One more thing: who brings the whiteboard markers this time?", date: now - 5 * HOUR, id: "<offsite-4@northwind.test>", replyTo: "<offsite-3@northwind.test>", refs: ["<offsite-1@northwind.test>", "<offsite-2@northwind.test>", "<offsite-3@northwind.test>"] }, []);
  add({ from: people[0]!, subject: "Quarterly numbers are in", text: "Hi Ann,\n\nthe Q4 numbers are attached. Revenue is up 12 % on last quarter. Could you look at page 3 before Thursday?\n\nThanks,\nLena", date: now - 0.4 * HOUR, attachment: { name: "Q4-report.pdf", type: "application/pdf", content: "%PDF-1.4 q4" } }, []);
  add({ from: people[1]!, subject: "Contract draft v3", text: "Dear Ann,\n\nplease find my comments on the third draft below. Clause 7 still needs a second look from your side.\n\nBest regards\nJonas", date: now - 3 * HOUR }, ["\\Seen", "\\Flagged"]);
  for (let i = 0; messages.length < count; i++) {
    const from = people[i % people.length]!;
    const topic = subjects[i % subjects.length]!;
    add({ from, subject: topic + (i >= subjects.length ? ` (${Math.floor(i / subjects.length) + 1})` : ""), text: `Hello Ann,\n\njust a short note about "${topic}". Let me know what you think.\n\n${from.split(" ")[0]}`, date: now - (8 + i * 3) * HOUR }, i % 7 === 0 ? [] : ["\\Seen"]);
  }
  return messages;
}

// MARK: CalDAV (klein, aber über echtes HTTP: Suche der Kalender, REPORT, GET, PUT mit ETag, DELETE)

interface DavFile { ics: string; etag: number }
function caldavServer(user: string, password: () => string) {
  const files = new Map<string, DavFile>();
  let down = false;
  const ms = (b: string) => `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">${b}</d:multistatus>`;
  const ok = (href: string, prop: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const calendars: [string, string, string, boolean][] = [["/cal/ann/work/", "Work", "#3B82F6", false], ["/cal/ann/private/", "Private", "#10B981", false], ["/cal/ann/holidays/", "Holidays", "#F59E0B", true]];
  const handle = (req: IncomingMessage, res: ServerResponse, body: string) => {
    const send = (status: number, text = "", headers: Record<string, string> = {}) => { res.writeHead(status, { "Content-Type": status === 207 ? "application/xml; charset=utf-8" : "text/plain", ...headers }); res.end(text); };
    if (down) { req.socket.destroy(); return; }
    if (req.headers.authorization !== `Basic ${Buffer.from(`${user}:${password()}`).toString("base64")}`) return send(401, "", { "WWW-Authenticate": 'Basic realm="dav"' });
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const method = req.method ?? "GET";
    if (method === "PROPFIND" && (path === "/" || path === "/.well-known/caldav")) return send(207, ms(ok(path, "<d:current-user-principal><d:href>/principals/ann/</d:href></d:current-user-principal>")));
    if (method === "PROPFIND" && path === "/principals/ann/") return send(207, ms(ok(path, "<c:calendar-home-set><d:href>/cal/ann/</d:href></c:calendar-home-set>")));
    if (method === "PROPFIND" && path === "/cal/ann/") {
      return send(207, ms(ok(path, "<d:resourcetype><d:collection/></d:resourcetype>") + calendars.map(([href, name, color, readOnly]) => ok(href, `<d:displayname>${name}</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set><a:calendar-color>${color}</a:calendar-color><d:current-user-privilege-set><d:privilege><d:read/></d:privilege>${readOnly ? "" : "<d:privilege><d:write/></d:privilege>"}</d:current-user-privilege-set>`)).join("")));
    }
    const cal = calendars.find(([href]) => path.startsWith(href));
    if (!cal) return send(404);
    if (method === "REPORT" && path === cal[0]) {
      const own = [...files].filter(([p]) => p.startsWith(cal[0]));
      return send(207, ms(own.map(([p, f]) => ok(p, `<d:getetag>"${f.etag}"</d:getetag><c:calendar-data>${xml(f.ics)}</c:calendar-data>`)).join("")));
    }
    const file = files.get(path);
    if (method === "GET") return file ? send(200, file.ics, { ETag: `"${file.etag}"`, "Content-Type": "text/calendar; charset=utf-8" }) : send(404);
    if (method === "PUT") {
      if (cal[3]) return send(403);
      if (req.headers["if-none-match"] === "*" && file) return send(412);
      const match = req.headers["if-match"];
      if (match && (!file || match !== `"${file.etag}"`)) return send(412);
      const etag = (file?.etag ?? 0) + 1;
      files.set(path, { ics: body, etag });
      return send(file ? 204 : 201, "", { ETag: `"${etag}"` });
    }
    if (method === "DELETE") {
      if (!file) return send(404);
      const match = req.headers["if-match"];
      if (match && match !== `"${file.etag}"`) return send(412);
      files.delete(path);
      return send(204);
    }
    return send(405);
  };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => handle(req, res, Buffer.concat(chunks).toString("utf8")));
  });
  return { server, files, setDown: (v: boolean) => { down = v; } };
}

const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const vcal = (lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Example Provider//EN", ...lines, "END:VCALENDAR", ""].join("\r\n");

async function main() {
  const now = Date.now();
  const web = arg("web", "http://localhost:4173");
  // `--dir`: Daten des Based-Servers behalten (Neustart von Hand); sonst ein Ordner, der mit dem Prozess verschwindet.
  const keep = arg("dir", "");
  const dir = keep || mkdtempSync(join(tmpdir(), "based-real-stack-"));
  if (keep) mkdirSync(keep, { recursive: true });
  let pass = STACK_PASSWORD;

  // IMAP: TLS von Anfang an, wie bei den meisten Anbietern (993).
  const storage = { INBOX: { messages: seed(Number(arg("mails", "200")), now) }, "": { folders: { Sent: { "special-use": "\\Sent" }, Drafts: { "special-use": "\\Drafts" }, Trash: { "special-use": "\\Trash" }, Archive: { "special-use": "\\Archive" }, Junk: { "special-use": "\\Junk" }, Receipts: {} } } };
  const imapOptions = { secureConnection: true, credentials, plugins: ["IDLE", "UIDPLUS", "MOVE", "SPECIAL-USE", "LITERALPLUS", "ID", "ENABLE", "QUOTA"], users: { [STACK_USER]: { password: pass } }, storage };
  let imap = hoodiecrow(imapOptions);
  await new Promise<void>((r) => imap.listen(port("imap"), "127.0.0.1", r));
  const imapPort = imap.address().port;
  let imapUp = true;

  // SMTP: nimmt an, stellt Mail an die eigene Adresse in den Posteingang zu; `full@…` ist ein volles Postfach.
  const received: { from: string; to: string[]; subject: string; raw: string }[] = [];
  let smtpMode: "ok" | "reject" = "ok";
  const smtp = new SMTPServer({
    secure: true, ...credentials, authMethods: ["PLAIN", "LOGIN"], disabledCommands: [], logger: false,
    onAuth: (auth, _session, cb) => (auth.username === STACK_USER && auth.password === pass ? cb(null, { user: STACK_USER }) : cb(Object.assign(new Error("Invalid login"), { responseCode: 535 }))),
    onRcptTo: (address, _session, cb) => (/^full@/i.test(address.address) ? cb(Object.assign(new Error("5.2.2 Mailbox full: the recipient's mailbox is over quota"), { responseCode: 552 })) : cb()),
    onData: (stream, session, cb) => {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => {
        if (smtpMode === "reject") return cb(Object.assign(new Error("4.3.2 Service not available, try again later"), { responseCode: 451 }));
        const text = Buffer.concat(chunks).toString("utf8");
        const to = session.envelope.rcptTo.map((r) => r.address);
        received.push({ from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "", to, subject: /^Subject: (.*)$/m.exec(text)?.[1] ?? "", raw: text });
        if (to.includes(STACK_USER)) imap.appendMessage("INBOX", [], undefined, text);
        cb();
      });
    },
  });
  smtp.on("error", () => undefined);
  await new Promise<void>((r) => smtp.listen(port("smtp"), "127.0.0.1", r));
  const smtpPort = (smtp.server.address() as { port: number }).port;

  // CalDAV mit drei Kalendern (einer nur lesbar) und ein paar Terminen eines „anderen Programms“.
  const dav = caldavServer(STACK_USER, () => pass);
  await new Promise<void>((r) => dav.server.listen(port("caldav"), "127.0.0.1", r));
  const davPort = (dav.server.address() as { port: number }).port;
  const day = (offset: number, hour: number, minute = 0) => { const d = new Date(now); d.setDate(d.getDate() + offset); d.setHours(hour, minute, 0, 0); return d.getTime(); };
  const stamp = `DTSTAMP:${utc(now)}`;
  dav.files.set("/cal/ann/work/standup.ics", { etag: 1, ics: vcal(["BEGIN:VEVENT", "UID:standup@provider.test", stamp, `DTSTART:${utc(day(-14, 9, 30))}`, `DTEND:${utc(day(-14, 9, 45))}`, "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR", "SUMMARY:Team standup", "END:VEVENT"]) });
  dav.files.set("/cal/ann/work/review.ics", { etag: 1, ics: vcal(["BEGIN:VEVENT", "UID:review@provider.test", stamp, `DTSTART:${utc(day(1, 14))}`, `DTEND:${utc(day(1, 15))}`, "SUMMARY:Budget review", "LOCATION:Room 4", "END:VEVENT"]) });
  dav.files.set("/cal/ann/work/client.ics", { etag: 1, ics: vcal(["BEGIN:VEVENT", "UID:client@provider.test", stamp, `DTSTART:${utc(day(2, 11))}`, `DTEND:${utc(day(2, 12))}`, "SUMMARY:Client call", "ORGANIZER:mailto:ann@northwind.test", "ATTENDEE;PARTSTAT=ACCEPTED:mailto:jonas.weber@atelier.test", "END:VEVENT"]) });
  const d0 = new Date(now); const ymd = (o: number) => { const d = new Date(d0); d.setDate(d.getDate() + o); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
  dav.files.set("/cal/ann/private/trip.ics", { etag: 1, ics: vcal(["BEGIN:VEVENT", "UID:trip@provider.test", stamp, `DTSTART;VALUE=DATE:${ymd(3)}`, `DTEND;VALUE=DATE:${ymd(5)}`, "SUMMARY:Trip to Vienna", "END:VEVENT"]) });
  dav.files.set("/cal/ann/private/dentist.ics", { etag: 1, ics: vcal(["BEGIN:VEVENT", "UID:dentist@provider.test", stamp, `DTSTART;TZID=America/New_York:${ymd(1)}T080000`, `DTEND;TZID=America/New_York:${ymd(1)}T083000`, "SUMMARY:Call with New York office", "END:VEVENT"]) });
  dav.files.set("/cal/ann/holidays/newyear.ics", { etag: 1, ics: vcal(["BEGIN:VEVENT", "UID:newyear@provider.test", stamp, "DTSTART;VALUE=DATE:20270101", "DTEND;VALUE=DATE:20270102", "SUMMARY:New Year's Day", "END:VEVENT"]) });

  // Freigabe-Tor hinter HTTPS: erst der TLS-Abschluss (seine Adresse ist `shareURL`), dann der Server, dann das Tor dahinter.
  let gatePort = 0;
  const tls = process.argv.includes("--share") ? createTLSServer(credentials, (req, res) => {
    const up = httpRequest({ host: "127.0.0.1", port: gatePort, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    up.on("error", () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  }) : undefined;
  if (tls) await new Promise<void>((r) => tls.listen(port("share-port"), "127.0.0.1", r));
  const shareURL = tls ? `https://127.0.0.1:${(tls.address() as { port: number }).port}` : undefined;

  // Die Uhr der Mail lässt sich vorstellen (`/mail-clock`): ein Test wartet die Sekunden zum Zurückholen nicht ab.
  let mailAhead = 0;

  // Der echte Based-Server. Nur hier im Test: dem selbstsignierten Zertifikat trauen und http für CalDAV erlauben.
  const app = createApp({
    ...(shareURL ? { shareURL } : {}),
    token: STACK_TOKEN, log: silentLogger, db: join(dir, "based.sqlite"), allowedOrigin: web, compactEvery: false, scheduleEvery: 1000,
    mail: { transport: createImapSmtpTransport({ tls: { rejectUnauthorized: false }, connectTimeoutMs: 4000 }), pollMs: 2000, retryMs: 300, now: () => Date.now() + mailAhead, ...(arg("inbox-limit", "") ? { inboxLimit: Number(arg("inbox-limit", "")) } : {}) },
    caldav: { allowHttp: true },
  });
  const addr = await app.listen(port("port"), "127.0.0.1");
  if (tls) gatePort = (await app.listenPublic(0, "127.0.0.1")).port;

  // MARK: Steuerung
  const control = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      void (async () => {
        const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
        const path = new URL(req.url ?? "/", "http://x").pathname;
        const reply = (data: unknown) => { res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }); res.end(JSON.stringify(data)); };
        if (path === "/deliver") {
          imap.appendMessage("INBOX", [], undefined, raw({ from: String(body.from ?? "Lena Hoffmann <lena@northwind.test>"), subject: String(body.subject ?? "Just arrived"), text: String(body.text ?? "This one came in while you were looking."), date: Date.now(), ...(typeof body.replyTo === "string" ? { replyTo: body.replyTo, refs: [body.replyTo] } : {}) }));
          return reply({ ok: true });
        }
        if (path === "/imap") {
          // „Server weg“ und wieder da (derselbe Port, der Inhalt beginnt neu).
          if (body.up === false && imapUp) { imapUp = false; await new Promise<void>((r) => { imap.close(() => r()); setTimeout(r, 500); }); }
          else if (body.up === true && !imapUp) { imapUp = true; imap = hoodiecrow({ ...imapOptions, users: { [STACK_USER]: { password: pass } } }); await new Promise<void>((r) => imap.listen(imapPort, "127.0.0.1", r)); }
          return reply({ ok: true });
        }
        if (path === "/mail-clock") { mailAhead += Number(body.advanceMs ?? 0); void app.mail.delivery.flush(); return reply({ ok: true }); }
        if (path === "/password") { pass = String(body.password ?? STACK_PASSWORD); imap.users[STACK_USER] = { password: pass }; return reply({ ok: true }); }
        if (path === "/smtp") { smtpMode = body.mode === "reject" ? "reject" : "ok"; return reply({ ok: true }); }
        if (path === "/caldav") { dav.setDown(body.up === false); return reply({ ok: true }); }
        if (path === "/caldav/edit") {
          // Jemand ändert den Termin in einem anderen Programm: neuer Inhalt, neues ETag.
          const hit = [...dav.files].find(([, f]) => f.ics.includes(`SUMMARY:${String(body.title)}`));
          if (!hit) return reply({ ok: false });
          dav.files.set(hit[0], { etag: hit[1].etag + 1, ics: hit[1].ics.replace(/^SUMMARY:.*$/m, `SUMMARY:${String(body.to ?? body.title)}`) });
          return reply({ ok: true, path: hit[0] });
        }
        // Ein anderes Programm (Telefon) legt einen Termin an, verschiebt oder löscht ihn. Zeiten in ms.
        if (path === "/caldav/add") {
          const cal = String(body.calendar ?? "work");
          const uid = String(body.uid ?? `added-${Date.now()}`);
          // `lines`: eigene DTSTART/DTEND-Zeilen (Zeitzone des Anbieters, ganztägig); sonst Zeiten in ms als UTC.
          const lines = Array.isArray(body.lines) ? body.lines.map(String)
            : [`DTSTART:${utc(Number(body.startMs))}`, `DTEND:${utc(Number(body.endMs))}`];
          dav.files.set(`/cal/ann/${cal}/${uid}.ics`, { etag: 1, ics: vcal(["BEGIN:VEVENT", `UID:${uid}@provider.test`, `DTSTAMP:${utc(Date.now())}`, ...lines, `SUMMARY:${String(body.title)}`, ...(body.free === true ? ["TRANSP:TRANSPARENT"] : []), "END:VEVENT"]) });
          return reply({ ok: true });
        }
        // Leere Kalender: ein Ablauf, der die freien Zeiten genau nachrechnet, will die Beispieltermine nicht.
        if (path === "/caldav/clear") { dav.files.clear(); return reply({ ok: true }); }
        if (path === "/caldav/move" || path === "/caldav/remove") {
          const hit = [...dav.files].find(([, f]) => f.ics.includes(`SUMMARY:${String(body.title)}`));
          if (!hit) return reply({ ok: false });
          if (path === "/caldav/remove") dav.files.delete(hit[0]);
          else dav.files.set(hit[0], { etag: hit[1].etag + 1, ics: hit[1].ics.replace(/^DTSTART.*$/m, `DTSTART:${utc(Number(body.startMs))}`).replace(/^DTEND.*$/m, `DTEND:${utc(Number(body.endMs))}`) });
          return reply({ ok: true });
        }
        if (path === "/state") return reply({ sent: received.map(({ raw: _raw, ...r }) => r), raw: received.map((r) => r.raw), caldav: [...dav.files].map(([p, f]) => ({ path: p, etag: f.etag, ics: f.ics })) });
        res.writeHead(404); res.end();
      })().catch((e: unknown) => { res.writeHead(500); res.end(String(e)); });
    });
  });
  await new Promise<void>((r) => control.listen(port("control"), "127.0.0.1", r));

  const info: StackInfo = { server: addr.url, token: STACK_TOKEN, imap: imapPort, smtp: smtpPort, caldav: `http://127.0.0.1:${davPort}/`, control: `http://127.0.0.1:${(control.address() as { port: number }).port}`, user: STACK_USER, password: STACK_PASSWORD, ...(shareURL ? { share: shareURL } : {}) };
  if (process.send) process.send(info); else console.log(JSON.stringify(info));

  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    void app.close().catch(() => undefined).finally(() => {
      control.close(); tls?.close(); dav.server.close(); smtp.close(() => undefined); imap.close();
      if (!keep) rmSync(dir, { recursive: true, force: true });
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

void main();
