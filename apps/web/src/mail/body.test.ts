// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import type { MailMessage } from "@based/brain/mail";
import { printDocument } from "./print.js";
import { FRAME_MESSAGE, INLINE_CHARS, frameNonce, imageDataUrl, isTracker, remoteImageUrls, dateGroup, fileSize, fullTime, groupByDate, hasOwnColors, linkParts, listTime, mailDocument, prefersHtml, recipientLine, senderLine, splitQuoted } from "./body.js";

const frame = { images: false, ink: "black", muted: "gray", bg: "white", line: "silver", font: "system-ui", dark: false };

describe("Mail anzeigen", () => {
  it("trennt das Zitat am Ende ab, samt „On … wrote:“", () => {
    const text = "I'm in.\n\nOn Tue, 8 Dec 2026 at 09:12, Mara <mara@x.example> wrote:\n> Hi all,\n>\n> I booked the house.\n";
    expect(splitQuoted(text)).toEqual({ body: "I'm in.", quoted: "On Tue, 8 Dec 2026 at 09:12, Mara <mara@x.example> wrote:\n> Hi all,\n>\n> I booked the house." });
    // Gmail bricht die Zeile vor „wrote:“ um
    expect(splitQuoted("Yes.\n\nOn Tue, 8 Dec 2026 at 09:12, Mara Lindqvist\n<mara@x.example> wrote:\n> Hi").body).toBe("Yes.");
    expect(splitQuoted("Sure.\n\n-----Original Message-----\nFrom: A\nSubject: B\n\nOld text")).toEqual({ body: "Sure.", quoted: "-----Original Message-----\nFrom: A\nSubject: B\n\nOld text" });
  });

  it("lässt Zitate mitten im Text und Mails ohne eigenen Text ganz", () => {
    const inline = "> Shall we meet at ten?\nTen works.\n> And bring the slides?\nWill do.";
    expect(splitQuoted(inline)).toEqual({ body: inline, quoted: "" });
    expect(splitQuoted("> only a quote\n> nothing else")).toEqual({ body: "> only a quote\n> nothing else", quoted: "" });
    expect(splitQuoted("Plain text.\n")).toEqual({ body: "Plain text.", quoted: "" });
  });

  it("findet Links und Adressen, ohne das Satzzeichen dahinter", () => {
    expect(linkParts("See https://x.example/a?b=1, or write to ann@x.example.")).toEqual([
      { text: "See " }, { text: "https://x.example/a?b=1", href: "https://x.example/a?b=1" }, { text: ", or write to " }, { text: "ann@x.example", href: "mailto:ann@x.example" }, { text: "." },
    ]);
    expect(linkParts("(https://en.wikipedia.org/wiki/Mail_(armour))")[1]).toEqual({ text: "https://en.wikipedia.org/wiki/Mail_(armour)", href: "https://en.wikipedia.org/wiki/Mail_(armour)" });
    expect(linkParts("javascript:alert(1) ftp://x.example")).toEqual([{ text: "javascript:alert(1) ftp://x.example" }]);
  });

  it("zeigt die Original-Formatierung nur zuerst, wenn der Text die Mail schlecht wiedergibt", () => {
    expect(prefersHtml({ text: "Hello Ann, a normal mail with enough words to read.", html: "<p>Hello <b>Ann</b>, a normal mail with enough words to read.</p>" })).toBe(false);
    expect(prefersHtml({ text: "Hello Ann, no HTML at all." })).toBe(false);
    expect(prefersHtml({ text: "", html: "<img src=\"data:image/png;base64,AA\">" })).toBe(true);
    expect(prefersHtml({ text: "View https://n.example/1?u=1\nMore https://n.example/2?u=1\nUnsubscribe https://n.example/3", html: "<p>…</p>" })).toBe(true);
    expect(prefersHtml({ text: "A newsletter with words that read fine as plain text, honestly.", html: "<table><tr><td><table><tr><td><img src=a><img src=b></td></tr></table></td></tr></table>" })).toBe(true);
    expect(prefersHtml({ text: "<div style=\"x\">left over markup</div> in what should be plain text", html: "<div>x</div>" })).toBe(true);
  });

  it("baut das Dokument für den Rahmen: strenge CSP, Bilder erst nach Erlaubnis, Links in neuem Fenster", () => {
    const html = "<p>Hi</p><img alt=\"Logo\" src=\"https://t.example/p.gif\"><img src='data:image/png;base64,AA'>";
    const closed = mailDocument(html, frame);
    expect(closed).toContain("<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\">");
    expect(closed).toContain("<base target=\"_blank\">");
    expect(closed).not.toContain(" src=\"https://t.example/p.gif\"");
    expect(closed).toContain("data-blocked-src=\"https://t.example/p.gif\"");
    expect(closed).toContain("src='data:image/png;base64,AA'");
    expect(closed.indexOf("Content-Security-Policy")).toBeLessThan(closed.indexOf("<p>Hi</p>"));
    const open = mailDocument(html, { ...frame, images: true });
    expect(open).toContain("img-src data: https:;");
    expect(open).toContain(" src=\"https://t.example/p.gif\"");
    expect(open).not.toContain("script-src");
  });

  it("Bilder über den Server: nur https, Zählpixel werden nie geholt, geholte stehen als data: im Dokument", () => {
    const html = "<img src=\"https://n.example/a.png?x=1&amp;y=2\" width=\"560\"><img src='https://n.example/open.gif' width=1 height=1>"
      + "<img src=\"https://n.example/t.gif\" style=\"display:none\"><img src=\"https://n.example/s.gif\" style=\"width:1px;height:1px\">"
      + "<img src=\"http://n.example/plain.png\"><img src=\"https://n.example/b.png\" srcset=\"https://n.example/b2.png 2x\"><img src=\"https://n.example/a.png?x=1&amp;y=2\">";
    expect(remoteImageUrls(html)).toEqual(["https://n.example/a.png?x=1&y=2", "https://n.example/b.png"]);
    expect(isTracker("<img width=\"120\" height=\"1\">")).toBe(true);
    expect(isTracker("<img width=\"120\" style=\"max-width:100%\">")).toBe(false);
    const data = imageDataUrl("image/png", "AAAA")!;
    expect(data).toBe("data:image/png;base64,AAAA");
    expect(imageDataUrl("text/html", "AAAA")).toBeUndefined();
    expect(imageDataUrl("image/png", "AA\" onerror=\"x")).toBeUndefined();
    const doc = mailDocument(html, { ...frame, inline: { "https://n.example/a.png?x=1&y=2": data, "https://n.example/open.gif": data, "https://n.example/b.png": "javascript:alert(1)" } });
    // Die CSP bleibt bei data:, der Rahmen fragt nichts im Netz an
    expect(doc).toContain("img-src data:;");
    expect(doc.split(` src="${data}"`)).toHaveLength(3);
    expect(doc).not.toMatch(/\ssrc=["']?https?:/);
    expect(doc).toContain("data-blocked-src='https://n.example/open.gif'");
    expect(doc).toContain("data-blocked-src=\"https://n.example/b.png\"");
    expect(doc).not.toContain("javascript:");
    // Dasselbe große Bild hundertmal: das Dokument wächst nicht über die Grenze
    const big = "data:image/png;base64," + "A".repeat(Math.floor(INLINE_CHARS / 2.5));
    const many = mailDocument("<img src=\"https://n.example/big.png\">".repeat(100), { ...frame, inline: { "https://n.example/big.png": big } });
    expect(many.split(big)).toHaveLength(3);
    expect(many.length).toBeLessThan(INLINE_CHARS + 100_000);
  });

  it("mit Zufallswert läuft nur das eine Skript der App; Skripte der Mail bleiben gesperrt, ein falscher Wert lässt keines zu", () => {
    const nonce = frameNonce();
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(frameNonce()).not.toBe(nonce);
    const doc = mailDocument("<p>Hi</p><script>alert(1)</script>", { ...frame, nonce });
    expect(doc).toContain(`script-src 'nonce-${nonce}'`);
    expect(doc).not.toContain("unsafe-inline'; script-src 'unsafe");
    // genau ein Skript trägt den Wert, und es steht vor dem Inhalt der Mail
    expect(doc.split(`nonce="${nonce}"`)).toHaveLength(2);
    expect(doc.indexOf(`nonce="${nonce}"`)).toBeLessThan(doc.indexOf("<p>Hi</p>"));
    expect(doc).toContain(FRAME_MESSAGE);
    expect(mailDocument("<p>Hi</p>", { ...frame, nonce: "x' 'unsafe-inline" })).not.toContain("script-src");
  });

  it("Mails mit eigenen Farben stehen auf hellem Papier, schlichte in den Farben der App", () => {
    expect(hasOwnColors("<p style=\"color: #222\">x</p>")).toBe(true);
    expect(hasOwnColors("<table bgcolor=\"#fff\">")).toBe(true);
    expect(hasOwnColors("<p>The colour of the sky</p>")).toBe(false);
    expect(mailDocument("<p style=\"color:#222\">x</p>", { ...frame, dark: true, bg: "black", ink: "white" })).toContain("color-scheme:light}body{background:Canvas;color:CanvasText}");
    const themed = mailDocument("<p>x</p>", { ...frame, dark: true, bg: "black", ink: "white; } body { display:none" });
    expect(themed).toContain("color-scheme:dark}body{background:black;color:white  body  display:none}");
  });

  it("Druckblatt: Köpfe maskiert, Bilder aus dem Netz nur mit Erlaubnis, keine Skripte", () => {
    const m = { id: "m1", from: { name: "A <b>", address: "a@x.example" }, to: [{ address: "me@x.example" }], cc: [], bcc: [], date: 0, text: "hi", html: "<table><tr><td>Hi <img alt=\"Logo\" src=\"https://x.example/t.gif\"></td></tr></table>",
      attachments: [{ id: "p1", filename: "Plan.pdf", contentType: "application/pdf", size: 512, inline: false }] } as unknown as MailMessage;
    const sheet = printDocument("1 < 2", [m, { ...m, html: undefined, text: "<script>x</script>" }], false);
    expect(sheet).toContain("<title>1 &lt; 2</title>");
    expect(sheet).toContain("&quot;A &lt;b&gt;&quot; &lt;a@x.example&gt;");
    expect(sheet).toContain("Plan.pdf (512 B)");
    expect(sheet).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(sheet).toContain("default-src 'none'; img-src data:; style-src");
    expect(sheet).not.toMatch(/\ssrc=/);
    expect(printDocument("x", [m], true)).toContain("img-src data: https:;");
  });

  it("schreibt Monate wie die Sprache, aber ohne einen Formatierer je Zeile (2 000 Unterhaltungen)", () => {
    const now = new Date(2026, 11, 11, 15, 0);
    const months = Array.from({ length: 12 }, (_, m) => new Date(2025, m, 7, 9, 5));
    const locale = vi.spyOn(Date.prototype, "toLocaleDateString");
    const got = months.map((d) => [listTime(d.getTime(), now), dateGroup(d.getTime(), now), fullTime(d.getTime())]);
    expect(locale).not.toHaveBeenCalled();
    locale.mockRestore();
    const short = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    expect(got).toEqual(months.map((d) => [short(d), `${d.toLocaleDateString("en-US", { month: "long" })} 2025`, `${short(d)}, 09:05`]));
  });

  it("Zeit, Absender, Empfänger und Größe in Kurzform", () => {
    const now = new Date(2026, 11, 11, 15, 0);
    expect(listTime(new Date(2026, 11, 11, 9, 5).getTime(), now)).toBe("09:05");
    expect(listTime(new Date(2026, 11, 3, 9, 5).getTime(), now)).toBe("Dec 3");
    expect(listTime(new Date(2025, 1, 12, 9, 5).getTime(), now)).toBe("Feb 12, 2025");
    // Kurz nach Neujahr: gestern braucht kein Jahr
    expect(listTime(new Date(2026, 11, 31, 9, 5).getTime(), new Date(2027, 0, 1, 12))).toBe("Dec 31");
    // Eine Mail ohne lesbares Datum darf die Liste nicht anhalten
    expect([listTime(Number.NaN, now), fullTime(Number.NaN)]).toEqual(["", ""]);
    const self = new Set(["ann@x.example"]);
    const a = (name: string) => ({ name, address: `${name.toLowerCase()}@x.example` });
    expect(senderLine([a("Mara"), a("Ann"), a("Tom")], self)).toBe("Mara, me, Tom");
    expect(senderLine([a("Mara"), a("Tom"), a("Lena"), a("Ann"), a("Priya")], self)).toBe("Mara … me, Priya");
    expect(senderLine([], self)).toBe("(no sender)");
    expect(recipientLine([a("Ann")], [], self)).toBe("to me");
    expect(recipientLine([a("Ann"), a("Tom")], [a("Lena"), a("Mara")], self)).toBe("to me, Tom and 2 more");
    expect([fileSize(512), fileSize(482_113), fileSize(1_932_004), fileSize(25_000_000)]).toEqual(["512 B", "482 KB", "1.9 MB", "25 MB"]);
  });
  it("Datumsgruppen: heute, gestern, diese und letzte Woche (Montag zuerst), dann Monate", () => {
    // Freitag, 11. Dezember 2026
    const now = new Date(2026, 11, 11, 15, 0);
    const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).getTime();
    expect(dateGroup(at(2026, 11, 11, 0), now)).toBe("Today");
    expect(dateGroup(at(2026, 11, 11, 23), now)).toBe("Today");
    expect(dateGroup(at(2026, 11, 12), now)).toBe("Today"); // Uhr des Absenders geht vor
    expect(dateGroup(at(2026, 11, 10, 23), now)).toBe("Yesterday");
    expect(dateGroup(at(2026, 11, 9), now)).toBe("This week");
    expect(dateGroup(at(2026, 11, 7, 0), now)).toBe("This week"); // Montag
    expect(dateGroup(at(2026, 11, 6, 23), now)).toBe("Last week"); // Sonntag davor
    expect(dateGroup(at(2026, 10, 30, 0), now)).toBe("Last week"); // Montag der Vorwoche, schon im November
    expect(dateGroup(at(2026, 10, 29), now)).toBe("November");
    expect(dateGroup(at(2026, 0, 2), now)).toBe("January");
    expect(dateGroup(at(2025, 11, 30), now)).toBe("December 2025");
    // Montag: „This week“ gibt es nicht, gestern ist Sonntag
    const monday = new Date(2026, 11, 7, 9, 0);
    expect(dateGroup(at(2026, 11, 6), monday)).toBe("Yesterday");
    expect(dateGroup(at(2026, 11, 5), monday)).toBe("Last week");
    expect(dateGroup(at(2026, 10, 30), monday)).toBe("Last week");
    expect(dateGroup(at(2026, 10, 29), monday)).toBe("November");
    // Zeitumstellung (29. März 2026, 23-Stunden-Tag in Europa): der Tag davor bleibt „Yesterday“
    expect(dateGroup(at(2026, 2, 28, 23), new Date(2026, 2, 29, 12))).toBe("Yesterday");
  });

  it("Liste mit Überschriften: eine je Gruppe, in der Reihenfolge der Liste", () => {
    const now = new Date(2026, 11, 11, 15, 0);
    const t = (id: string, d: Date) => ({ id, date: d.getTime() });
    const list = [t("a", new Date(2026, 11, 11, 9)), t("b", new Date(2026, 11, 11, 8)), t("c", new Date(2026, 11, 10, 8)), t("d", new Date(2026, 10, 3)), t("e", new Date(2026, 10, 1))];
    expect(groupByDate(list, now).map((i) => (i.kind === "group" ? `# ${i.label}` : i.thread.id))).toEqual(["# Today", "a", "b", "# Yesterday", "c", "# November", "d", "e"]);
    expect(groupByDate([], now)).toEqual([]);
  });
});
