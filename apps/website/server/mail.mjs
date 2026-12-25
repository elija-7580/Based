// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The one mail of the waitlist: it confirms a sign-up and carries a link that takes the address off again.
// Sent over SMTP submission (WAITLIST_SMTP_*, for hello@basednotes.app that is iCloud Mail), in the background and with
// retries. Each address gets it once. Without the variables nothing is sent and sign-ups work as before; those of the
// last MAIL_FRESH_DAYS get their confirmation once the variables are set. Sign-ups from before this existed get none.
// No dependencies (this folder is mounted into node:22-alpine).
import { readFileSync } from "node:fs";
import { connect as tcp } from "node:net";
import { connect as tls } from "node:tls";
import { createHash, randomBytes } from "node:crypto";
import { domainToASCII } from "node:url";

export const MAIL_MAX_ATTEMPTS = 10;
export const MAIL_FRESH_DAYS = 7;
const DAY_MS = 86400_000;
const HOST = "basednotes.app";
const str = (v) => (v === undefined || v === null ? "" : String(v));

/** WAITLIST_SMTP_HOST, _PORT (587 with STARTTLS or 465 with TLS), _USER, _PASS and WAITLIST_MAIL_FROM. Incomplete: undefined. */
export function mailConfig(env = process.env) {
  const v = (k) => str(env[k]).trim();
  const host = v("WAITLIST_SMTP_HOST"), user = v("WAITLIST_SMTP_USER"), pass = v("WAITLIST_SMTP_PASS");
  if (!host || !user || !pass) return undefined;
  const port = Number(v("WAITLIST_SMTP_PORT")) || 587;
  return { host, port, direct: port === 465, user, pass, from: v("WAITLIST_MAIL_FROM") || "hello@basednotes.app", ca: v("WAITLIST_SMTP_CA") ? readFileSync(v("WAITLIST_SMTP_CA")) : undefined };
}

// ---- The message ----------------------------------------------------------------------------
export const SUBJECT = "You're on the list for Based Notes";
const LINES = [
  "This confirms your place on the waitlist for Based Notes.",
  "There is nothing to download yet. I will write again when the beta opens for you, and that mail will have everything you need to start.",
];

export const mailText = (leave) => `You're on the list.

${LINES.join("\n\n")}

Elija

If you didn't sign up, someone typed in your address. This link takes it off the list and deletes it. It also works if you change your mind later:
${leave}

Elija Friedrich-Ulrich, Gföhl, Austria
https://${HOST}/imprint/
https://${HOST}/privacy/
`;

export const mailHtml = (leave, image = "cid:list@basednotes.app") => {
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;";
  const p = `margin:0 0 16px;font-size:17px;line-height:26px;`, small = `margin:0 0 8px;font-size:14px;line-height:21px;opacity:.72;`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${SUBJECT}</title></head>
<body style="margin:0;padding:0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:24px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;${font}"><tr><td style="padding:0 0 28px;">
<img src="${image}" width="560" height="200" alt="Based Notes" style="display:block;width:100%;max-width:560px;height:auto;border:0;border-radius:12px;">
</td></tr><tr><td style="padding:0 4px;">
<h1 style="margin:0 0 16px;font-size:26px;line-height:32px;font-weight:700;">You're on the list.</h1>
${LINES.map((l) => `<p style="${p}">${l}</p>`).join("\n")}
<p style="${p}">Elija</p>
</td></tr><tr><td style="padding:20px 4px 0;border-top:1px solid #8E8E9355;">
<p style="${small}">If you didn't sign up, someone typed in your address. <a href="${leave}" style="color:inherit;">Take it off the list</a> and it is deleted. The link also works if you change your mind later.</p>
<p style="${small}">Elija Friedrich-Ulrich, Gföhl, Austria. <a href="https://${HOST}/imprint/" style="color:inherit;">Imprint</a>, <a href="https://${HOST}/privacy/" style="color:inherit;">Privacy</a></p>
</td></tr></table>
</td></tr></table>
</body></html>
`;
};

/** Quoted-printable (RFC 2045): ASCII stays readable, lines stay under 76 characters. */
export function quoted(text) {
  return text.split("\n").map((line) => {
    const units = [];
    for (const b of Buffer.from(line, "utf8")) units.push(b === 61 || b > 126 || (b < 32 && b !== 9) ? `=${b.toString(16).toUpperCase().padStart(2, "0")}` : String.fromCharCode(b));
    if (/[ \t]$/.test(units.at(-1) ?? "")) units[units.length - 1] = units.at(-1) === " " ? "=20" : "=09";
    const out = [""];
    for (const u of units) { if (out.at(-1).length + u.length > 75) { out[out.length - 1] += "="; out.push(""); } out[out.length - 1] += u; }
    return out.join("\r\n");
  }).join("\r\n");
}

/** The whole message: text, HTML and the picture (attached, so nothing is loaded when the mail is opened). */
export function buildMail({ to, from, leave, id, picture, date = new Date() }) {
  const mark = createHash("sha256").update(id).digest("hex").slice(0, 24), rel = `rel-${mark}`, alt = `alt-${mark}`;
  return [
    `From: Based Notes <${from}>`,
    `To: <${to}>`,
    `Subject: ${SUBJECT}`,
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <waitlist-${mark}@${HOST}>`, // the same on a retry, so a mail that did arrive isn't shown twice
    `List-Unsubscribe: <${leave}>`,
    "List-Unsubscribe-Post: List-Unsubscribe=One-Click",
    "Auto-Submitted: auto-generated",
    "MIME-Version: 1.0",
    `Content-Type: multipart/related; type="multipart/alternative"; boundary="${rel}"`,
    "", `--${rel}`, `Content-Type: multipart/alternative; boundary="${alt}"`,
    "", `--${alt}`, "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable", "", quoted(mailText(leave)),
    `--${alt}`, "Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: quoted-printable", "", quoted(mailHtml(leave)),
    `--${alt}--`, "", `--${rel}`, 'Content-Type: image/png; name="based-notes.png"', "Content-Transfer-Encoding: base64",
    "Content-ID: <list@basednotes.app>", 'Content-Disposition: inline; filename="based-notes.png"', "",
    picture.toString("base64").replace(/.{76}/g, "$&\r\n"), `--${rel}--`, "",
  ].join("\r\n");
}

// ---- SMTP -----------------------------------------------------------------------------------
/** `refused`: the server doesn't want this recipient (5xx at RCPT), trying again won't help. */
export class SmtpError extends Error {
  constructor(message, { refused = false } = {}) { super(message); this.refused = refused; }
}

/** user@bücher.example → user@xn--…; undefined where the part before the @ isn't ASCII (needs SMTPUTF8). */
export function asciiAddress(email) {
  const at = email.lastIndexOf("@"), local = email.slice(0, at), domain = domainToASCII(email.slice(at + 1));
  return /^[\x21-\x7e]+$/.test(local) && domain ? `${local}@${domain}` : undefined;
}

/** Sends one finished message. Always encrypted: TLS from the start (`direct`, port 465) or STARTTLS before the login. */
export async function sendMail(cfg, to, raw, { timeoutMs = 20_000 } = {}) {
  let sock, text = "", waiting, broken;
  const fail = (e) => { broken ??= e; waiting?.reject(broken); waiting = undefined; };
  const feed = () => {
    const m = /^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\r?\n/.exec(text);
    if (!m || !waiting) return;
    text = text.slice(m[0].length);
    const w = waiting; waiting = undefined; w.resolve({ code: Number(m[1]), text: m[0].trim() });
  };
  const use = (s) => {
    sock = s; s.setEncoding("utf8"); s.setTimeout(timeoutMs);
    s.on("data", (d) => { text += d; if (text.length > 64_000) s.destroy(new SmtpError("answer too long")); else feed(); });
    s.on("timeout", () => s.destroy(new SmtpError("timeout")));
    s.on("error", fail);
    s.on("close", () => fail(new SmtpError("connection closed")));
  };
  const opened = (s, event) => new Promise((resolve, reject) => { s.once(event, resolve); s.once("error", reject); s.once("close", () => reject(new SmtpError("connection closed"))); });
  const read = () => new Promise((resolve, reject) => { if (broken) return reject(broken); waiting = { resolve, reject }; feed(); });
  /** `secret`: the step's name for the error message, so a login never ends up in a log. */
  const say = async (line, ok, secret) => {
    if (line !== undefined) sock.write(`${line}\r\n`);
    const r = await read();
    if (!ok.includes(r.code)) throw new SmtpError(`${secret ?? line?.split(":")[0] ?? "greeting"}: ${r.text.slice(0, 200)}`, { refused: Boolean(line?.startsWith("RCPT")) && r.code >= 500 });
    return r;
  };
  const secure = { host: cfg.host, servername: cfg.host, ca: cfg.ca, minVersion: "TLSv1.2" };
  try {
    if (cfg.direct) { use(tls({ ...secure, port: cfg.port })); await opened(sock, "secureConnect"); }
    else { use(tcp({ host: cfg.host, port: cfg.port })); await opened(sock, "connect"); }
    await say(undefined, [220]);
    await say(`EHLO ${HOST}`, [250]);
    if (!cfg.direct) {
      await say("STARTTLS", [220]);
      const plain = sock;
      for (const e of ["data", "timeout", "error", "close"]) plain.removeAllListeners(e);
      plain.on("error", () => {}); plain.setTimeout(0); text = "";
      use(tls({ ...secure, socket: plain })); await opened(sock, "secureConnect");
      await say(`EHLO ${HOST}`, [250]);
    }
    await say(`AUTH PLAIN ${Buffer.from(`\0${cfg.user}\0${cfg.pass}`).toString("base64")}`, [235], "login");
    await say(`MAIL FROM:<${cfg.from}>`, [250]);
    await say(`RCPT TO:<${to}>`, [250, 251]);
    await say("DATA", [354]);
    await say(`${raw.replace(/^\./gm, "..")}\r\n.`, [250], "message");
    sock.write("QUIT\r\n");
  } finally { sock?.end(); sock?.once("error", () => {}); setTimeout(() => sock?.destroy(), 2000).unref(); }
}

// ---- Who still gets one ---------------------------------------------------------------------
/** Queue on top of the table `waitlist`. `env`: see mailConfig, plus WAITLIST_MAIL_MAX_PER_DAY, _RETRY_MS, _BACKOFF_MS. */
export function createMails({ db, site, env = process.env, log = console, send = sendMail }) {
  const has = new Set(db.prepare("PRAGMA table_info(waitlist)").all().map((c) => c.name));
  for (const [name, type] of [["leave_token", "TEXT"], ["mail_due_at", "TEXT"], ["mail_sent_at", "TEXT"], ["mail_attempts", "INTEGER NOT NULL DEFAULT 0"], ["mail_error", "TEXT"]]) {
    if (!has.has(name)) db.exec(`ALTER TABLE waitlist ADD COLUMN ${name} ${type}`);
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS waitlist_leave ON waitlist (leave_token)");
  const cfg = mailConfig(env), configured = Boolean(cfg);
  const perDay = Number(env.WAITLIST_MAIL_MAX_PER_DAY) || 300; // iCloud Mail stops at 1000 a day; the rest waits for tomorrow
  const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
  const leaveLink = (token) => `${site}/api/waitlist/leave?t=${token}`;
  let picture;
  const message = (to, token) => buildMail({ to, from: cfg.from, leave: leaveLink(token), id: token, picture: picture ??= readFileSync(new URL("./mail.png", import.meta.url)) });

  // An address that signs up again keeps its state: one confirmation, however often somebody types it in.
  const want = db.prepare("UPDATE waitlist SET leave_token = coalesce(leave_token, ?), mail_due_at = ? WHERE email = ? AND mail_due_at IS NULL AND mail_sent_at IS NULL");
  const due = db.prepare("SELECT email, leave_token, mail_attempts FROM waitlist WHERE mail_sent_at IS NULL AND mail_due_at <= ? AND mail_attempts < ? AND updated_at > ? ORDER BY mail_due_at LIMIT 20");
  const sentSince = db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE mail_sent_at > ?");
  const sent = db.prepare("UPDATE waitlist SET mail_sent_at = ?, mail_error = NULL WHERE email = ?");
  const failed = db.prepare("UPDATE waitlist SET mail_attempts = ?, mail_due_at = ?, mail_error = ? WHERE email = ?");
  const byToken = db.prepare("SELECT email FROM waitlist WHERE leave_token = ?");

  const queue = (email) => { want.run(randomBytes(24).toString("base64url"), iso(), email); };

  let busy;
  /** Sends what is due, one after the other. A failure that isn't about the address stops the round: the next one would fail too. */
  function pump() {
    if (!configured) return Promise.resolve();
    return busy ??= (async () => {
      for (const row of due.all(iso(), MAIL_MAX_ATTEMPTS, iso(-MAIL_FRESH_DAYS * DAY_MS))) {
        if (Number(sentSince.get(iso(-DAY_MS)).n) >= perDay) { log.error("confirmation mails: daily limit reached, the rest waits"); break; }
        try {
          const to = asciiAddress(row.email);
          if (!to) throw new SmtpError("address with special characters before the @", { refused: true });
          await send(cfg, to, message(to, row.leave_token));
          sent.run(iso(), row.email);
        } catch (e) {
          const wait = Number(env.WAITLIST_MAIL_BACKOFF_MS) || Math.min(2 * 60_000 * 2 ** row.mail_attempts, 6 * 3600_000);
          failed.run(e.refused ? MAIL_MAX_ATTEMPTS : row.mail_attempts + 1, iso(wait), str(e?.message || e).slice(0, 300), row.email);
          log.error(`confirmation mail failed${e.refused ? " for good" : ", retry later"}: ${str(e?.message || e).replaceAll(row.email, "(address)").slice(0, 200)}`);
          if (!e.refused) break;
        }
      }
    })().finally(() => { busy = undefined; });
  }

  function stats() {
    const r = db.prepare("SELECT SUM(mail_sent_at IS NOT NULL) AS sent, SUM(mail_sent_at IS NULL AND mail_due_at IS NOT NULL AND mail_attempts < ?) AS waiting, SUM(mail_sent_at IS NULL AND mail_attempts >= ?) AS failed FROM waitlist").get(MAIL_MAX_ATTEMPTS, MAIL_MAX_ATTEMPTS);
    return { configured, sent: Number(r.sent) || 0, waiting: Number(r.waiting) || 0, failed: Number(r.failed) || 0 };
  }
  const list = () => db.prepare("SELECT email, created_at, mail_sent_at, mail_attempts, mail_error FROM waitlist ORDER BY created_at").all();
  const retry = () => db.prepare("UPDATE waitlist SET mail_attempts = 0, mail_due_at = ?, updated_at = ? WHERE mail_sent_at IS NULL AND mail_due_at IS NOT NULL").run(iso(), iso()).changes;
  /** A sample to one address, for the setup. Its link belongs to nobody. */
  const sample = (to) => {
    if (!configured) throw new Error("mail is not configured (WAITLIST_SMTP_HOST, WAITLIST_SMTP_USER, WAITLIST_SMTP_PASS)");
    return send(cfg, asciiAddress(to), message(asciiAddress(to), randomBytes(24).toString("base64url")));
  };

  /** Background timer for the running service (unref'd: it never keeps the process alive). */
  function start() {
    if (!configured) return;
    setInterval(() => { void pump(); }, Number(env.WAITLIST_MAIL_RETRY_MS) || 60_000).unref();
    void pump();
  }
  return { queue, pump, stats, list, retry, sample, start, configured, emailOf: (token) => byToken.get(token)?.email };
}
