// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail ohne Netz und ohne Dienst: HTML bereinigen, Ordnerrollen, Unterhaltungen, Nachricht lesen/schreiben,
// Fehlermeldungen, Passwort-Tresor.
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyError, decodePreview, inspectStructure } from "../src/mail/imap-transport.js";
import { composeMail, parseMail, safeFilename, threadIdFor, threadKey } from "../src/mail/message.js";
import { assignRoles, folderRole, providerStoresSent } from "../src/mail/roles.js";
import { contentDisposition } from "../src/mail/routes.js";
import { sanitizeMailHtml, scrubCss } from "../src/mail/sanitize.js";
import { describeFailure } from "../src/mail/service.js";
import { htmlToText } from "@based/brain/mail";
import { openNodeDatabase } from "@based/sync/node";
import { MailStore, MailVault, messageIdFor, type MessageRow } from "../src/mail/store.js";
import { definitelyNotSent, MailTransportError, type RemoteFolder } from "../src/mail/transport.js";

describe("Mail: HTML bereinigen", () => {
  it("Skripte, Formulare, Rahmen, Ereignis-Attribute und javascript:-Adressen fallen weg", () => {
    const r = sanitizeMailHtml(`<html><head><title>T</title><script>alert(1)</script></head><body onload="x()">
      <p onclick="steal()" style="color:red">Hi <b>there</b></p>
      <a href="javascript:alert(1)">bad</a> <a href="JaVaScRiPt:alert(1)">bad2</a> <a href="data:text/html,<script>1</script>">bad3</a>
      <form action="https://evil.example/x"><input name="pw"><button>go</button></form>
      <iframe src="https://evil.example"></iframe><object data="x.swf"></object><embed src="x"><svg onload="x()"><script>1</script></svg>
      <img src="x" onerror="alert(1)"><link rel="stylesheet" href="https://evil.example/a.css"><meta http-equiv="refresh" content="0;url=https://evil.example">
      <base href="https://evil.example/"></body></html>`);
    expect(r.html).toContain("<b>there</b>");
    expect(r.html).toContain('style="color:red"');
    for (const bad of ["<script", "alert(", "onclick", "onload", "onerror", "javascript:", "<form", "<input", "<iframe", "<object", "<embed", "<svg", "<link", "<meta", "<base", "evil.example", "data:text/html"]) expect(r.html.toLowerCase()).not.toContain(bad.toLowerCase());
    expect(r.remoteImages).toBe(false);
  });

  it("Links öffnen neu und ohne Rückbezug; mailto bleibt", () => {
    const r = sanitizeMailHtml(`<a href="https://example.org/a?b=1&c=2" target="_self" rel="opener">x</a> <a href="mailto:ann@example.org">m</a> <a name="top">anchor</a>`);
    expect(r.html).toContain('<a href="https://example.org/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">x</a>');
    expect(r.html).toContain('<a href="mailto:ann@example.org" target="_blank" rel="noopener noreferrer">m</a>');
    expect(r.html).toContain('<a name="top">anchor</a>');
  });

  it("cid:-Bilder werden data:-Adressen (bis zur Grenze), Netz-Bilder bleiben und sind gemeldet", () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const r = sanitizeMailHtml(`<img src="cid:logo@x" alt="Logo"><img src="CID:big@x"><img src="cid:missing@x"><img src="https://track.example/p.gif" width="1"><img src="//cdn.example/x.png"><img src="data:image/svg+xml;base64,PHN2Zz4="><img src="data:image/png;base64,iVBORw==">`, {
      inline: [{ contentId: "<logo@x>", contentType: "image/png", bytes: png }, { contentId: "big@x", contentType: "image/png", bytes: new Uint8Array(2000) }, { contentId: "svg@x", contentType: "image/svg+xml", bytes: png }],
      maxInlineBytes: 1000,
    });
    expect(r.html).toContain(`<img src="data:image/png;base64,${Buffer.from(png).toString("base64")}" alt="Logo" />`);
    expect(r.inlined).toEqual(["logo@x"]);
    expect(r.html).toContain('src="https://track.example/p.gif"');
    expect(r.html).toContain('src="data:image/png;base64,iVBORw=="');
    expect(r.html).not.toContain("cid:");
    expect(r.html).not.toContain("svg+xml");
    expect(r.html).not.toContain("cdn.example");
    expect(r.remoteImages).toBe(true);
    expect(sanitizeMailHtml(`<p>plain</p><img src="cid:logo@x">`, { inline: [{ contentId: "logo@x", contentType: "image/png", bytes: png }] }).remoteImages).toBe(false);
  });

  it("CSS: kein @import, kein expression, url() nur für http(s) und data:-Bilder", () => {
    const r = sanitizeMailHtml(`<style>@import url(https://evil.example/a.css); td > a { color: red } .x { background: url(https://img.example/bg.png); width: expression(alert(1)) } .y{background:url(javascript:alert(2))} .z{position:fixed}</style><p style="background:url('https://img.example/p.png');behavior:url(x.htc)">a</p><div style="background-image:u\\72l(javascript:alert(3))">b</div>`);
    expect(r.html).toContain("td > a { color: red }");
    expect(r.html).toContain('url("https://img.example/bg.png")');
    for (const bad of ["@import", "evil.example", "expression(", "javascript:", "behavior", "position:fixed", ".htc"]) expect(r.html).not.toContain(bad);
    expect(r.remoteImages).toBe(true);
    expect(scrubCss("a{b:url( 'data:image/png;base64,AAAA' )}").css).toContain('url("data:image/png;base64,AAAA")');
    expect(scrubCss("a{}</style><script>alert(1)</script>").css).not.toContain("<");
  });

  it("Stil-Elemente mit und ohne Attribute gehen durch denselben Filter", () => {
    const r = sanitizeMailHtml(`<style type="text/css" id="s">@import "https://cdn.example/a.css"; .a{position:fixed;color:red}</style>`);
    expect(r.html).toBe("<style> .a{position: static;color:red}</style>");
    for (const css of [`.a{background:image-set("https://cdn.example/a.png" 1x)}`, `.a{background:-webkit-image-set('https://cdn.example/a.png' 1x)}`, `@imp<ort "https://cdn.example/a.css";`, `@imp@import x;ort "https://cdn.example/a.css";`]) {
      const out = scrubCss(css).css;
      expect(out, css).not.toMatch(/image-set\(|@import/i);
    }
    expect(scrubCss("@imp".repeat(50) + "ort x;".repeat(50)).css).toBe("");
  });

  it("nur https: gilt auch für Hintergründe in Stilen und Attributen", () => {
    const html = `<table background="http://img.example/t.png"><tr><td style="background:url(http://img.example/c.png)">x</td></tr></table><style>.a{background:url(http://img.example/s.png)}</style>`;
    expect(sanitizeMailHtml(html, { httpsImagesOnly: true })).toMatchObject({ remoteImages: false, html: expect.not.stringContaining("http://") as string });
    expect(sanitizeMailHtml(html).html.match(/http:\/\//g)).toHaveLength(3);
    expect(sanitizeMailHtml(html.replaceAll("http:", "https:"), { httpsImagesOnly: true }).html.match(/https:\/\//g)).toHaveLength(3);
  });

  it("dasselbe eingebettete Bild zählt bei jedem Vorkommen", () => {
    const r = sanitizeMailHtml(`<img src="cid:a@x">`.repeat(50), { inline: [{ contentId: "a@x", contentType: "image/png", bytes: new Uint8Array(1000) }], maxInlineTotal: 5000 });
    expect(r.html.match(/<img/g)).toHaveLength(5);
    expect(r.inlined).toEqual(["a@x"]);
  });

  it("ein gewöhnlicher Newsletter behält Aufbau, Stile und Bilder", () => {
    const r = sanitizeMailHtml(`<html><head><style type="text/css"><!--
      .btn { background: #2563eb; border-radius: 6px } @media only screen and (max-width: 600px) { .col { width: 100% !important } }
      --></style></head><body bgcolor="#f4f4f5"><!--[if mso]><table><tr><td><![endif]-->
      <table width="600" cellpadding="0" cellspacing="0" align="center" style="background-color:#ffffff;font-family:Arial,sans-serif"><tr><td class="col" background="https://img.example/head.png" style="padding:24px;background:url('https://img.example/head.png') no-repeat center / cover">
      <img src="https://img.example/logo.png" width="120" height="40" alt="Shop" style="display:block"><h1 style="font-size:24px">Winter sale</h1><a class="btn" href="https://shop.example/?u=1&amp;v=2" style="color:#fff">Shop now</a></td></tr></table></body></html>`);
    for (const kept of [".btn { background: #2563eb; border-radius: 6px }", "@media only screen and (max-width: 600px) { .col { width: 100% !important } }", 'width="600"', "background-color:#ffffff;font-family:Arial,sans-serif", 'background="https://img.example/head.png"', "url(&quot;https://img.example/head.png&quot;) no-repeat center / cover", 'src="https://img.example/logo.png"', "display:block", ">Shop now</a>"]) expect(r.html).toContain(kept);
    expect(r.html).not.toContain("!--");
    expect(r.remoteImages).toBe(true);
  });

  it("kaputtes HTML braucht nicht quadratisch lange", () => {
    const start = performance.now();
    for (const unit of ["<b>", "<table><tr><td>", "<a href=x>", "<b", "<title>"]) { const html = unit.repeat(Math.floor(300_000 / unit.length)); sanitizeMailHtml(html); htmlToText(html); }
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("Mail: Ordnerrollen", () => {
  const f = (path: string, specialUse?: string, flags: string[] = []): RemoteFolder => ({ path, name: path.split(/[/.]/).pop()!, specialUse, flags });
  it("Special-Use, englische und deutsche Namen, Gmail", () => {
    expect(folderRole(f("INBOX"))).toBe("inbox");
    expect(folderRole(f("inbox"))).toBe("inbox");
    expect(folderRole(f("[Gmail]/Sent Mail", "\\Sent"))).toBe("sent");
    expect(folderRole(f("[Gmail]/All Mail", "\\All"))).toBe("archive");
    expect(folderRole(f("[Gmail]/Papierkorb", "\\Trash"))).toBe("trash");
    expect(folderRole(f("[Gmail]/Spam", "\\Junk"))).toBe("junk");
    expect(folderRole(f("Gesendet"))).toBe("sent");
    expect(folderRole(f("Gesendete Elemente"))).toBe("sent");
    expect(folderRole(f("Entwürfe"))).toBe("drafts");
    expect(folderRole(f("Papierkorb"))).toBe("trash");
    expect(folderRole(f("Deleted Messages"))).toBe("trash");
    expect(folderRole(f("Junk-E-Mail"))).toBe("junk");
    expect(folderRole(f("Archiv"))).toBe("archive");
    expect(folderRole(f("INBOX.Sent"))).toBe("sent");
    expect(folderRole(f("Projects/Client"))).toBe("other");
  });

  it("jede Rolle einmal: der Hinweis des Servers schlägt den Namen, \\Archive schlägt \\All, \\Noselect zählt nicht", () => {
    const roles = assignRoles([f("INBOX"), f("Sent"), f("Sent Messages", "\\Sent"), f("Archive", "\\Archive"), f("[Gmail]/All Mail", "\\All"), f("Projects/Archive"), f("[Gmail]", undefined, ["\\Noselect"]), f("Trash"), f("Old/Trash")]);
    expect(roles.get("INBOX")).toBe("inbox");
    expect(roles.get("Sent Messages")).toBe("sent");
    expect(roles.get("Sent")).toBe("other");
    expect(roles.get("Archive")).toBe("archive");
    expect(roles.get("[Gmail]/All Mail")).toBe("other");
    expect(roles.get("Projects/Archive")).toBe("other");
    expect(roles.get("[Gmail]")).toBe("other");
    expect(roles.get("Trash")).toBe("trash");
    expect(roles.get("Old/Trash")).toBe("other");
    expect(assignRoles([f("INBOX"), f("[Gmail]/Alle Nachrichten", "\\All")]).get("[Gmail]/Alle Nachrichten")).toBe("archive");
  });

  it("Gmail legt Gesendetes selbst ab", () => {
    expect(providerStoresSent("imap.gmail.com", "smtp.gmail.com", [])).toBe(true);
    expect(providerStoresSent("mail.example.org", "mail.example.org", ["INBOX", "[Gmail]/Sent Mail"])).toBe(true);
    expect(providerStoresSent("imap.mail.me.com", "smtp.mail.me.com", ["INBOX", "Sent Messages"])).toBe(false);
  });
});

describe("Mail: Unterhaltungen", () => {
  it("die Wurzel der Kette bestimmt die Unterhaltung; Gmail-Kennung geht vor", () => {
    const root = threadKey({ messageId: "<a@x>", references: [] }, "u1");
    expect(threadKey({ messageId: "<b@x>", references: ["<a@x>"], inReplyTo: "<a@x>" }, "u2")).toBe(root);
    expect(threadKey({ messageId: "<c@x>", references: ["<A@x>", "<b@x>"], inReplyTo: "<b@x>" }, "u3")).toBe(root);
    expect(threadKey({ messageId: "<d@x>", inReplyTo: "<a@x>" }, "u4")).toBe(root);
    expect(threadKey({ messageId: "<e@x>" }, "u5")).not.toBe(root);
    expect(threadKey({}, "u6")).toBe("one:u6");
    expect(threadKey({ messageId: "<b@x>", references: ["<a@x>"], serverThreadId: "17" }, "u2")).toBe("srv:17");
    expect(threadIdFor("acc1", root)).toMatch(/^t[0-9a-f]{24}$/);
    expect(threadIdFor("acc1", root)).not.toBe(threadIdFor("acc2", root));
  });
});

describe("Mail: Nachricht lesen und schreiben", () => {
  it("composeMail: Kopfzeilen, Antwortbezug, Bcc nur in der Kopie", async () => {
    const input = {
      from: { name: "Elija Müller", address: "me@example.org" }, to: [{ name: "Ann", address: "ann@example.org" }], cc: [{ address: "cc@example.org" }], bcc: [{ address: "hidden@example.org" }],
      subject: "Re: Grüße", text: "Hallo Ann,\n\nbis morgen.", messageId: "<new@example.org>", date: new Date(Date.UTC(2026, 11, 11, 10, 0, 0)), inReplyTo: "<a@x>", references: ["<root@x>", "<a@x>"],
    };
    const raw = (await composeMail(input)).toString("utf8");
    expect(raw).toMatch(/^Message-ID: <new@example\.org>$/m);
    expect(raw).toMatch(/^In-Reply-To: <a@x>$/m);
    expect(raw).toMatch(/^References: <root@x> <a@x>$/m);
    expect(raw).toMatch(/^To: Ann <ann@example\.org>$/m);
    expect(raw).not.toMatch(/hidden@example\.org/);
    expect(raw).not.toMatch(/^X-Mailer/im);
    expect((await composeMail(input, { keepBcc: true })).toString("utf8")).toMatch(/^Bcc: hidden@example\.org$/m);
    const back = await parseMail(await composeMail(input, { keepBcc: true }));
    expect(back.text.trim()).toBe("Hallo Ann,\n\nbis morgen.");
    expect(back.bcc).toEqual([{ address: "hidden@example.org" }]);
    expect(back.html).toBeUndefined();
  });

  it("parseMail: HTML bereinigt, eingebettetes Bild eingesetzt, Anhang mit sicherem Namen, Text aus dem HTML", async () => {
    const png = Buffer.from([137, 80, 78, 71]).toString("base64");
    const raw = [
      "From: Ann <ann@example.org>", "To: me@example.org", "Subject: Report", "Message-ID: <r1@example.org>", "Date: Fri, 11 Dec 2026 10:00:00 +0000", "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="mix"', "", "--mix", 'Content-Type: multipart/related; boundary="rel"', "",
      "--rel", "Content-Type: text/html; charset=utf-8", "", '<p>Hello <b>you</b><script>alert(1)</script></p><img src="cid:logo@x"><img src="https://t.example/p.gif">',
      "--rel", "Content-Type: image/png", "Content-ID: <logo@x>", "Content-Disposition: inline; filename=logo.png", "Content-Transfer-Encoding: base64", "", png, "--rel--",
      "--mix", 'Content-Type: application/pdf; name="../../etc/Bericht Q4.pdf"', 'Content-Disposition: attachment; filename="../../etc/Bericht Q4.pdf"', "Content-Transfer-Encoding: base64", "", Buffer.from("%PDF-1.4 test").toString("base64"), "--mix--", "",
    ].join("\r\n");
    const m = await parseMail(Buffer.from(raw));
    expect(m.html).toContain("<p>Hello <b>you</b></p>");
    expect(m.html).toContain(`src="data:image/png;base64,${png}"`);
    expect(m.html).not.toContain("script");
    expect(m.remoteImages).toBe(true);
    expect(m.text).toContain("Hello you");
    expect(m.attachments.map((a) => ({ id: a.id, filename: a.filename, contentType: a.contentType, inline: a.inline, size: a.size }))).toEqual([
      { id: "1", filename: "logo.png", contentType: "image/png", inline: true, size: 4 },
      { id: "2", filename: "Bericht Q4.pdf", contentType: "application/pdf", inline: false, size: 13 },
    ]);
    expect(Buffer.from(m.attachments[1]!.bytes).toString()).toBe("%PDF-1.4 test");
  });

  it("Dateinamen und Content-Disposition", () => {
    expect(safeFilename("../../secret.txt")).toBe("secret.txt");
    expect(safeFilename("C:\\Users\\x\\a.doc")).toBe("a.doc");
    expect(safeFilename("\u0000\n", "image")).toBe("image");
    expect(safeFilename(null)).toBe("attachment");
    expect(contentDisposition('Größe "A".pdf')).toBe(`attachment; filename="Gr__e _A_.pdf"; filename*=UTF-8''Gr%C3%B6%C3%9Fe%20%22A%22.pdf`);
    expect(contentDisposition("a\r\nSet-Cookie: x.pdf")).not.toMatch(/[\r\n]/);
    // Gekürzt wird an ganzen Zeichen; auch ein halbes Zeichen lässt den Kopf nicht scheitern.
    expect(safeFilename("a".repeat(199) + "😀😀")).toBe("a".repeat(199) + "😀");
    expect(contentDisposition("a\ud83d.pdf")).toBe(`attachment; filename="a_.pdf"; filename*=UTF-8''a_.pdf`);
  });

  it("ein unlesbarer Kalender-Anhang verhindert das Lesen der Mail nicht", async () => {
    const ics = ["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:far@x", "DTSTART:99990101T100000Z", "DTEND:99990101T110000Z", "RRULE:FREQ=WEEKLY;INTERVAL=999;COUNT=19000", "SUMMARY:Far", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
    const m = await parseMail(Buffer.from(["From: a@example.org", "Subject: S", 'Content-Type: multipart/mixed; boundary="m"', "", "--m", "Content-Type: text/plain", "", "Hello", "--m", "Content-Type: text/calendar; method=REQUEST", "", ics, "--m--", ""].join("\r\n")));
    expect(m.text).toContain("Hello");
    expect(m.attachments).toHaveLength(1);
  });

  it("aus übergroßem HTML liest der Server nur den Anfang als Text", async () => {
    const m = await parseMail(Buffer.from("From: a@example.org\r\nContent-Type: text/html\r\n\r\n<p>Start</p>" + "<i></i>\r\n".repeat(150_000) + "<p>End</p>"));
    expect([m.text.includes("Start"), m.text.includes("End"), m.html]).toEqual([true, false, undefined]);
  });

  it("Vorschau aus einem abgeschnittenen Textteil; Aufbau mit Anhang", () => {
    expect(decodePreview(Buffer.from("Gr=C3=BC=C3=9Fe aus K=C3=B6ln, wir sehen uns =\r\nmorgen=C3"), "quoted-printable", "utf-8")).toBe("Grüße aus Köln, wir sehen uns morgen");
    expect(decodePreview(Buffer.from(Buffer.from("Hallo Welt, schön!").toString("base64").slice(0, 21)), "base64", "utf-8")).toBe("Hallo Welt, sch");
    expect(decodePreview(Buffer.from([0x47, 0x72, 0xfc, 0xdf, 0x65]), "8bit", "iso-8859-1")).toBe("Grüße");
    expect(decodePreview(Buffer.from("x"), "7bit", "no-such-charset")).toBe("x");
    const s = inspectStructure({ type: "multipart/mixed", childNodes: [
      { type: "multipart/alternative", childNodes: [{ part: "1.1", type: "text/plain", encoding: "quoted-printable", parameters: { charset: "UTF-8" } }, { part: "1.2", type: "text/html" }] },
      { part: "2", type: "application/pdf", disposition: "attachment", dispositionParameters: { filename: "a.pdf" } },
    ] });
    expect(s).toEqual({ hasAttachments: true, text: { part: "1.1", html: false, encoding: "quoted-printable", charset: "utf-8" } });
    expect(inspectStructure({ part: "1", type: "text/html" })).toEqual({ hasAttachments: false, text: { part: "1", html: true, encoding: "7bit", charset: "utf-8" } });
    expect(inspectStructure({ type: "multipart/related", childNodes: [{ part: "1", type: "text/html" }, { part: "2", type: "image/png", id: "<x>", disposition: "inline", dispositionParameters: { filename: "x.png" } }] }).hasAttachments).toBe(false);
  });
});

describe("Mail: Fehlermeldungen", () => {
  const ctx = (host: string, email = "me@example.org") => ({ email, imap: { host, port: 993 }, smtp: { host: host.replace("imap", "smtp"), port: 465 } });
  it("Passwort abgelehnt: bei Gmail und iCloud der Hinweis auf das App-Passwort", () => {
    const gmail = describeFailure(new MailTransportError("auth", "imap"), ctx("imap.gmail.com", "me@gmail.com"));
    expect(gmail.status).toBe(422);
    expect(gmail.field).toBe("password");
    expect(gmail.message).toMatch(/app password/i);
    expect(describeFailure(new MailTransportError("auth", "smtp"), ctx("imap.mail.me.com", "me@icloud.com")).message).toMatch(/app-specific password/i);
    expect(describeFailure(new MailTransportError("auth", "imap"), ctx("imap.example.org", "someone@me.com")).message).toMatch(/app-specific password/i);
    // 25. 12. 2026: bei Infomaniak nennt die Meldung den nächsten Schritt, auch für Adressen auf eigener Domain.
    expect(describeFailure(new MailTransportError("auth", "imap"), ctx("mail.infomaniak.com")).message).toMatch(/password was rejected\. Infomaniak needs a device password.*Devices → Add a device/);
    const other = describeFailure(new MailTransportError("auth", "imap"), ctx("imap.example.org"));
    expect(other.message).toMatch(/password was rejected/);
    expect(other.message).not.toMatch(/app/i);
  });
  it("Server nicht gefunden, abgelehnt, TLS, Zeit: Feld und Klartext", () => {
    const host = describeFailure(new MailTransportError("host", "imap"), ctx("imap.exmaple.org"));
    expect([host.field, host.status]).toEqual(["imap", 422]);
    expect(host.message).toContain("imap.exmaple.org");
    expect(describeFailure(new MailTransportError("tls", "smtp"), ctx("imap.example.org")).field).toBe("smtp");
    expect(describeFailure(new MailTransportError("tls", "smtp"), ctx("imap.example.org")).message).toMatch(/secure connection .*smtp\.example\.org:465/);
    expect(describeFailure(new MailTransportError("timeout", "imap"), ctx("imap.example.org")).message).toMatch(/did not answer in time/);
    expect(describeFailure(new MailTransportError("refused", "imap"), ctx("imap.example.org")).message).toMatch(/refused the connection/);
    expect(describeFailure(new Error("boom with secret"), ctx("imap.example.org")).message).not.toContain("secret");
  });
  it("classifyError ordnet Fehler der Bibliotheken ein und übernimmt keine Meldung", () => {
    expect(classifyError(Object.assign(new Error("x"), { authenticationFailed: true }), "imap").kind).toBe("auth");
    expect(classifyError(Object.assign(new Error("Invalid login: 535 user@example.org"), { code: "EAUTH" }), "smtp").kind).toBe("auth");
    expect(classifyError(Object.assign(new Error("Invalid login: 535 user@example.org"), { code: "EAUTH" }), "smtp").message).not.toContain("user@");
    expect(classifyError(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }), "imap").kind).toBe("host");
    expect(classifyError(Object.assign(new Error("x"), { code: "EDNS" }), "smtp").kind).toBe("host");
    expect(classifyError(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ESOCKET" }), "smtp").kind).toBe("refused");
    expect(classifyError(Object.assign(new Error("x"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" }), "imap").kind).toBe("tls");
    expect(classifyError(Object.assign(new Error("x"), { code: "ERR_SSL_WRONG_VERSION_NUMBER" }), "imap").kind).toBe("tls");
    expect(classifyError(Object.assign(new Error("x"), { code: "CONNECT_TIMEOUT" }), "imap").kind).toBe("timeout");
    expect(classifyError(Object.assign(new Error("x"), { code: "NoConnection" }), "imap").kind).toBe("network");
    expect(classifyError(Object.assign(new Error("x"), { code: "EENVELOPE", responseCode: 550 }), "smtp").kind).toBe("rejected");
    expect(classifyError(new Error("?"), "imap").kind).toBe("other");
  });
  // Abnahme D1/D2: „Postfach voll“, „Adresse unbekannt“, „gerade nicht“ und „zu groß“ stehen als solche da.
  it("nennt bei einer Ablehnung den Grund und was zu tun ist, ohne den Wortlaut des Servers", () => {
    const c = ctx("imap.example.org");
    const smtp = (responseCode: number, response: string, extra: object = {}) => classifyError(Object.assign(new Error(`Can't send mail - all recipients were rejected: ${response}`), { code: "EENVELOPE", responseCode, response, ...extra }), "smtp");
    const full = smtp(552, "552 5.2.2 Mailbox full for secret-internal-id", { rejected: ["kim@x.example"] });
    expect(full).toMatchObject({ kind: "rejected", reason: "mailbox-full", recipients: ["kim@x.example"] });
    expect(describeFailure(full, c).message).toBe("The mailbox of kim@x.example is full, so the message was not accepted. Nothing was sent. Reach them another way or try again later.");
    expect(describeFailure(full, c).message).not.toContain("secret");
    expect(describeFailure(smtp(550, "550 5.1.1 User unknown", { rejected: ["kmi@x.example"] }), c).message).toBe("The mail server does not know kmi@x.example. Nothing was sent. Check the address.");
    expect(describeFailure(smtp(451, "451 4.3.0 Try again later"), c).message).toBe("The mail server (smtp.example.org) is not accepting messages right now. Nothing was sent. Try again in a few minutes.");
    expect(describeFailure(classifyError(Object.assign(new Error("Message failed: 552 5.3.4 Message size exceeds fixed limit"), { code: "EMESSAGE", responseCode: 552, response: "552 5.3.4 Message size exceeds fixed limit" }), "smtp"), c).message).toMatch(/too large .* Remove or shrink attachments/);
    // Ohne erkennbaren Grund bleibt die allgemeine Meldung.
    expect(describeFailure(classifyError(Object.assign(new Error("x"), { code: "EMESSAGE" }), "smtp"), c).message).toBe("The mail server did not accept the message. Check the recipients and try again.");
    // Das eigene Postfach ist voll (IMAP APPEND/COPY): sagen, wo Platz zu schaffen ist.
    const quota = classifyError(Object.assign(new Error("Command failed"), { serverResponseCode: "OVERQUOTA", responseText: "Quota exceeded" }), "imap");
    expect(quota.reason).toBe("own-quota");
    expect(describeFailure(quota, c).message).toBe("Your mailbox on imap.example.org is full. Delete or move mail there to make room, then try again.");
    expect(definitelyNotSent(full)).toBe(true);
    expect(definitelyNotSent(classifyError(Object.assign(new Error("x"), { code: "ECONNRESET" }), "smtp"))).toBe(false);
    expect(definitelyNotSent(quota)).toBe(false);
  });
});

describe("Mail: Passwort-Tresor", () => {
  it("verschlüsselt, an das Konto gebunden, Schlüsseldatei mit 0600; ohne passenden Schlüssel nicht lesbar", () => {
    const dir = mkdtempSync(join(tmpdir(), "based-mail-vault-"));
    try {
      const file = join(dir, "x.mail.key");
      const vault = new MailVault(file);
      expect(readFileSync(file).length).toBe(32);
      if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
      const sealed = vault.seal("acc1", "correct horse");
      expect(Buffer.from(sealed).includes(Buffer.from("correct horse"))).toBe(false);
      expect(Buffer.from(vault.seal("acc1", "correct horse")).equals(Buffer.from(sealed))).toBe(false);
      expect(vault.open("acc1", sealed)).toBe("correct horse");
      expect(vault.open("acc2", sealed)).toBeUndefined();
      expect(new MailVault(file).open("acc1", sealed)).toBe("correct horse");
      expect(new MailVault().open("acc1", sealed)).toBeUndefined();
      const broken = Buffer.from(sealed); broken[broken.length - 1]! ^= 1;
      expect(vault.open("acc1", broken)).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Mail: Zwischenspeicher", () => {
  const row = (_store: MailStore, uid: number, date: number): MessageRow => ({
    id: messageIdFor("acc", "INBOX", "1", uid), accountId: "acc", folder: "INBOX", uid, threadId: `t${uid}`, references: [], from: { address: "a@example.org" }, to: [], cc: [],
    subject: `S${uid}`, snippet: "", date, unread: true, flagged: false, answered: false, hasAttachments: false,
  });
  it("hält nur die Inhalte der neuesten Nachrichten und nur die neuesten Köpfe je Ordner", () => {
    const store = new MailStore(openNodeDatabase(":memory:"));
    for (let uid = 1; uid <= 10; uid++) {
      const m = row(store, uid, uid * 1000);
      store.upsertMessage(m);
      store.saveBody(m, { text: `body ${uid}`, remoteImages: false, bcc: [], replyTo: [], attachments: [] }, `body ${uid}`);
    }
    expect(store.trimBodies("acc", 20)).toBe(0);
    expect(store.trimBodies("acc", 4)).toBe(6);
    const cached = Array.from({ length: 10 }, (_, i) => store.getMessage(messageIdFor("acc", "INBOX", "1", i + 1))!).filter((m) => m.body).map((m) => m.uid);
    expect(cached).toEqual([7, 8, 9, 10]);
    // Köpfe und Vorschau bleiben, auch ohne Inhalt.
    expect(store.getMessage(messageIdFor("acc", "INBOX", "1", 1))).toMatchObject({ subject: "S1", snippet: "body 1" });
    expect(store.trimFolder("acc", "INBOX", 3)).toBe(7);
    expect([...store.folderIndex("acc", "INBOX").keys()].sort((a, b) => a - b)).toEqual([8, 9, 10]);
    expect(store.trimFolder("acc", "INBOX", 3)).toBe(0);
    store.db.close();
  });
  it("Migration: eine Datei ohne die Spalte `signature` behält ihre Konten und kann danach Signaturen speichern", () => {
    const db = openNodeDatabase(":memory:");
    // Stand vor den Signaturen.
    db.exec(`CREATE TABLE mail_accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, sender_name TEXT, email TEXT NOT NULL, user TEXT NOT NULL, password BLOB NOT NULL,
      imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL, imap_secure INTEGER NOT NULL,
      smtp_host TEXT NOT NULL, smtp_port INTEGER NOT NULL, smtp_secure INTEGER NOT NULL,
      paused INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'connecting', state_text TEXT, synced_at REAL,
      first_sync_done INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL)`);
    db.run("INSERT INTO mail_accounts(id, name, sender_name, email, user, password, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, first_sync_done, created) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)",
      ["a1", "Work", "Me", "me@example.org", "me@example.org", new Uint8Array([1, 2, 3]), "imap.example.org", 993, 1, "smtp.example.org", 465, 1]);
    const store = new MailStore(db);
    const old = store.getAccount("a1")!;
    expect([old.name, old.senderName, old.email, old.firstSyncDone, old.signature]).toEqual(["Work", "Me", "me@example.org", true, undefined]);
    expect([...store.sealedPassword("a1")!]).toEqual([1, 2, 3]);
    store.saveAccount({ ...old, signature: { text: "Me", html: "<b>Me</b>" } });
    // Ein zweites Öffnen ändert nichts mehr.
    const again = new MailStore(db);
    expect(again.getAccount("a1")!.signature).toEqual({ text: "Me", html: "<b>Me</b>" });
    again.saveAccount({ ...old });
    expect(again.getAccount("a1")!.signature).toBeUndefined();
  });

  it("Kennungen sind fest für (Konto, Ordner, UIDVALIDITY, UID)", () => {
    expect(messageIdFor("a", "INBOX", "1", 7)).toBe(messageIdFor("a", "INBOX", "1", 7));
    expect(messageIdFor("a", "INBOX", "1", 7)).toMatch(/^m[0-9a-f]{24}$/);
    expect(new Set([messageIdFor("a", "INBOX", "1", 7), messageIdFor("a", "INBOX", "2", 7), messageIdFor("a", "Sent", "1", 7), messageIdFor("b", "INBOX", "1", 7), messageIdFor("a", "INBOX", "1", 8)]).size).toBe(5);
  });
});
