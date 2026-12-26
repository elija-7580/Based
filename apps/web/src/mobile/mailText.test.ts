// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { splitDraftText, withSignature } from "@based/brain/mail";
import { describe, expect, it } from "vitest";
import { hasFormatting, reopenRich, RICH_COLORS, richToText, sanitizeRich, textToRich } from "../mail/richText.js";
import { linkFrom, mailHtml, mailLines, plainLines, plainText, styled, tidyLines, type MailLine, type MailRun } from "./mailText.js";

const red = RICH_COLORS.find((c) => c.label === "Red")!.value;
const line = (kind: MailLine["kind"], ...runs: MailRun[]): MailLine => ({ kind, runs });
/** Was man im Browser sieht: jede Zeile mit dem Aussehen jedes Zeichens, ohne Rücksicht auf die Verschachtelung. */
const seen = (lines: readonly MailLine[]) => lines.map((l) => [l.kind, !!l.start, l.runs.flatMap(({ t, ...look }) => [...t].map((c) => c.replace("\u00a0", " ") + JSON.stringify([look.m ?? "", look.link ?? "", look.size ?? "", look.color ?? ""])))]);

/** HTML, wie es das Schreibfeld im Browser hinterlässt (Chromium und WebKit, `sanitizeRich`). */
const BROWSER: [name: string, html: string, lines: MailLine[]][] = [
  ["erste Zeile ohne <div>", "Hello<div>Ann</div>", [line("text", { t: "Hello" }), line("text", { t: "Ann" })]],
  ["leere Zeilen", "<div>a</div><div><br></div><div>b</div>", [line("text", { t: "a" }), line("text"), line("text", { t: "b" })]],
  ["Marken, auch ineinander", "<div>a <b>b<i>c</i></b><u>d</u><s>e</s></div>", [line("text", { t: "a " }, { t: "b", m: "b" }, { t: "c", m: "bi" }, { t: "d", m: "u" }, { t: "e", m: "s" })]],
  ["strong und em", "<div><strong>x</strong><em>y</em></div>", [line("text", { t: "x", m: "b" }, { t: "y", m: "i" })]],
  ["Listen", "<ul><li>a</li><li><b>b</b></li></ul><ol><li>c</li><li><br></li></ol>", [line("bullet", { t: "a" }), line("bullet", { t: "b", m: "b" }), line("number", { t: "c" }), line("number")]],
  ["zwei Listen hintereinander zählen neu", "<ol><li>a</li></ol><ol><li>b</li></ol>", [line("number", { t: "a" }), { kind: "number", start: true, runs: [{ t: "b" }] }]],
  ["Liste in einem <div>", "<div>a<ul><li>b</li></ul></div>", [line("text", { t: "a" }), line("bullet", { t: "b" })]],
  ["Zitat, einzeln und mehrere", "<blockquote>a</blockquote><blockquote><div>b</div><div><br></div></blockquote>", [line("quote", { t: "a" }), { kind: "quote", start: true, runs: [{ t: "b" }] }, line("quote")]],
  ["Umbruch in einer Zeile", "<div>a<br>b<br></div>", [line("text", { t: "a" }), line("text", { t: "b" })]],
  ["Umbruch in einer Marke", "<div><b>a<br>b</b></div>", [line("text", { t: "a", m: "b" }), line("text", { t: "b", m: "b" })]],
  ["Link mit Formatierung", `<div>See <a href="https://example.org/?a=1&amp;b=2">the <b>page</b></a>.</div>`, [line("text", { t: "See " }, { t: "the ", link: "https://example.org/?a=1&b=2" }, { t: "page", m: "b", link: "https://example.org/?a=1&b=2" }, { t: "." })]],
  ["Größe und Farbe", `<div><font color="${red}" size="4">x</font><font size="2">y</font></div>`, [line("text", { t: "x", size: "4", color: "red" }, { t: "y", size: "2" })]],
  ["feste Leerzeichen", "<div>&nbsp;a &nbsp;b&nbsp;</div><div>10&nbsp;kg</div>", [line("text", { t: " a  b " }), line("text", { t: "10\u00a0kg" })]],
  ["Zeichen mit Bedeutung", "<div>a &lt; b &amp; c \"d\"</div>", [line("text", { t: "a < b & c \"d\"" })]],
];

describe("Mail schreiben: Zeilen und HTML", () => {
  it.each(BROWSER)("liest das HTML des Browsers: %s", (_, html, lines) => {
    expect(sanitizeRich(html)).toBe(html);
    expect(mailLines(html)).toEqual(lines);
    const again = mailHtml(lines);
    expect(richToText(again)).toBe(richToText(html));
    expect(seen(mailLines(again)!)).toEqual(seen(lines));
  });

  it("schreibt dasselbe HTML, das der Browser schriebe", () => {
    for (const html of ["<div>a <b>b</b></div><div><br></div>", "<ul><li>a</li><li>b</li></ul>", "<ol><li>a</li></ol><ol><li>b</li></ol>", "<blockquote>a</blockquote>", `<div><a href="mailto:ann@example.org">Ann</a></div>`, "<div><u>x</u><s>y</s></div>", `<div><font color="${red}" size="6">x</font></div>`])
      expect(mailHtml(mailLines(html)!)).toBe(html);
    for (const text of ["Hello", "Hello\nAnn", "One\n\nTwo\n\n\nThree", "a < b & c > \"d\""]) expect(mailHtml(plainLines(text))).toBe(sanitizeRich(textToRich(text)));
  });

  it("überlässt dem Web, was sich nicht ohne Verlust schreiben lässt", () => {
    const png = "data:image/png;base64,AAAA";
    for (const html of [
      `<div>See <img src="${png}" alt="plan" width="300"></div>`, `<img src="${png}">`, "<p>a</p>", "<ul><li>a<ul><li>b</li></ul></li></ul>", "<ul><ul><li>a</li></ul></ul>", "<ul><li>a<br>b</li></ul>", "<ul><li></li></ul>",
      "<blockquote>a<blockquote>b</blockquote></blockquote>", "<blockquote><ul><li>a</li></ul></blockquote>", "<b><div>a</div></b>", "<table><tr><td>a</td></tr></table>", `<div style="color:red">a</div>`, `<div class="signature">a</div>`,
      "<div>a</div>\n<div>b</div>", `<a href="javascript:x">a</a>`, `<a href="https://example.org" target="_blank">a</a>`, `<font color="#123456">a</font>`, `<font size="5">a</font>`, "<h1>a</h1>", "<span>a</span>",
      `<a href="https://example.org">a</a><a href="https://example.org">b</a>`,
    ]) expect(mailLines(html), html).toBeUndefined();
  });

  it("Farbe um einen Link gilt nicht im Link", () => {
    expect(mailLines(`<font color="${red}">a<a href="https://example.org">b</a></font>`)).toEqual([line("text", { t: "a", color: "red" }, { t: "b", link: "https://example.org" })]);
  });

  it("reiner Text bleibt Zeichen für Zeichen, was er ist", () => {
    for (const text of ["", "Hello", "  two  spaces ", "a\n\n", "\ttab", "- no list\n1. no number\n> no quote", "[Plan](based://page/1) for you", "👩‍👩‍👧 é e\u0301 \u200b"]) {
      expect(plainText(plainLines(text))).toBe(text);
      expect(plainText(tidyLines(JSON.parse(JSON.stringify(plainLines(text)))))).toBe(text);
      expect(styled(plainLines(text))).toBe(false);
    }
    expect(styled([line("quote")])).toBe(true);
    expect(styled([line("text", { t: "x", size: "4" })])).toBe(true);
  });

  it("bringt Eingaben der Hülle in Form, ohne Text zu verlieren", () => {
    expect(tidyLines([{ kind: "bullet", start: true, runs: [{ t: "a\u2028b", m: "sb", link: "javascript:x", size: "9", color: "#123" }] }, { kind: "what", runs: [{ t: "c\u0000\ufffc" }, { t: "" }, { t: "d" }] }, { kind: "number" }]))
      .toEqual([line("bullet", { t: "a", m: "bs" }), line("bullet", { t: "b", m: "bs" }), line("text", { t: "cd" }), line("number")]);
    expect(tidyLines(undefined)).toEqual([]);
    expect(tidyLines([{ kind: "text", start: true, runs: [] }])).toEqual([line("text")]);
  });

  it("Adresse eines Links wie im Browser", () => {
    expect(linkFrom(" example.org ")).toBe("https://example.org");
    expect(linkFrom("ann@example.org")).toBe("mailto:ann@example.org");
    expect(linkFrom("http://example.org/a@b")).toBe("http://example.org/a@b");
    expect(linkFrom("two words")).toBeUndefined();
    expect(linkFrom("")).toBeUndefined();
  });

  it("jede Mischung geht hin und zurück und kommt durch die Prüfung des Browsers unverändert", () => {
    // Fester Zufall: Ein Fehler lässt sich wiederholen.
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    const pick = <T,>(from: readonly T[]) => from[next(from.length)]!;
    const TEXT = ["a", " ", "  ", "word", "two words", " x", "y ", "<b>", "&amp;", "\"q\"", "\u00a0", "\t", "ü", "👩‍👧", "- ", "1. ", "> ", "(https://x.example)", "-- "];
    for (let round = 0; round < 400; round++) {
      const given = Array.from({ length: 1 + next(6) }, () => ({
        kind: pick(["text", "text", "bullet", "number", "quote"]), ...(next(4) ? {} : { start: true }),
        runs: Array.from({ length: next(5) }, () => ({ t: pick(TEXT) + (next(3) ? "" : pick(TEXT)), ...(next(2) ? { m: pick(["b", "i", "u", "s", "bi", "bius"]) } : {}), ...(next(4) ? {} : { link: pick(["https://x.example/?a=1&b=\"2\"", "mailto:a@b.example"]) }), ...(next(5) ? {} : { size: pick(["2", "4", "6"]) }), ...(next(5) ? {} : { color: pick(["red", "blue"]) }) })),
      }));
      const lines = tidyLines(given), html = mailHtml(lines), back = mailLines(html);
      const why = JSON.stringify({ round, lines, html });
      expect(back, why).toBeDefined();
      const spaces = lines.map((l) => ({ ...l, runs: l.runs.map((r) => ({ ...r, t: r.t.replace(/\t/g, "    ") })) }));
      expect(seen(back!), why).toEqual(seen(spaces));
      // Ein festes Leerzeichen neben einem gewöhnlichen darf den Platz tauschen, danach bleibt alles, wie es ist.
      const again = mailHtml(back!);
      expect(seen(mailLines(again)!), why).toEqual(seen(spaces));
      expect(mailHtml(mailLines(again)!), why).toBe(again);
      expect(seen(mailLines(sanitizeRich(html))!), why).toEqual(seen(spaces));
      expect(hasFormatting(html), why).toBe(styled(lines));
      // Kein Wort fehlt in der Textfassung.
      const words = richToText(html);
      for (const r of lines.flatMap((l) => l.runs)) for (const w of r.t.split(/[\s\u00a0]+/)) expect(words, why).toContain(w);
    }
  }, 30_000);

  it("gespeichert und wieder geöffnet ist es derselbe Entwurf, mit und ohne Zitat", () => {
    const lines = [line("text", { t: "Hi " }, { t: "Ann", m: "b" }), line("text"), line("number", { t: "one" }), line("number", { t: "two", m: "i" }), line("quote", { t: "said" }), line("text", { t: "Bye " })];
    for (const quoted of ["", "On Mon, Dec 21, 2026, Ann <ann@example.org> wrote:\n> one\n> two"]) {
      const html = mailHtml(lines), text = richToText(html), saved = withSignature({ text, quoted, html }, undefined);
      expect(splitDraftText(saved.text)).toEqual({ text, quoted });
      const again = reopenRich(saved.html, saved.text)!;
      expect(mailLines(again.html)).toEqual(lines);
    }
  });
});
