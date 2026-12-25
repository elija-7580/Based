// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { withSignature } from "@based/brain/mail";
import { hasFormatting, reopenRich, RICH_IMAGE_CHARS, richToText, safeHref, sanitizeRich, textToRich } from "./richText.js";

describe("Mail: formatierter Text", () => {
  it("Text ohne Formatierung geht unverändert hin und zurück", () => {
    for (const text of ["Hello", "Hello\nAnn", "One\n\nTwo\n\n\nThree", "a < b & c > \"d\"", "  indented"]) {
      const html = textToRich(text);
      expect(richToText(html)).toBe(text);
      expect(hasFormatting(html)).toBe(false);
    }
  });

  it("lässt nur die erlaubten Elemente durch; Skripte, Stile, Ereignisse und fremde Links fallen weg", () => {
    const dirty = `<div style="color:red" onclick="x()">Hi <b class="x">there</b><script>alert(1)</script><img src=x onerror=alert(1)>`
      + `<a href="javascript:alert(1)">bad</a> <a href="https://example.org/a?b=1" target="_blank" onclick="x()">good</a><span><i>it</i></span><style>p{}</style></div>`;
    const clean = sanitizeRich(dirty);
    expect(clean).toBe(`<div>Hi <b>there</b>bad <a href="https://example.org/a?b=1">good</a><i>it</i></div>`);
    expect(sanitizeRich(clean)).toBe(clean);
    expect(safeHref(" mailto:ann@example.org")).toBe("mailto:ann@example.org");
    expect(safeHref("data:text/html,x")).toBeUndefined();
  });

  it("Größe und Farbe nur aus der Auswahl, Bilder nur als kleine Rasterbilder ohne Netz", () => {
    expect(sanitizeRich(`<font color="#D44C47" size="4" face="Arial">big</font><font color="#000000">plain</font><font size="3">n</font><font size="7">x</font>`))
      .toBe(`<font color="#d44c47" size="4">big</font>plainnx`);
    const png = "data:image/png;base64,AAAA";
    expect(sanitizeRich(`<img src="${png}" alt="a &quot;b&quot;" width="300" onerror="x()"><img src="https://t.example/p.gif"><img src="data:image/svg+xml;base64,AAAA">`))
      .toBe(`<img src="${png}" alt="a &quot;b&quot;" width="300">`);
    const big = (n: number) => `<img src="data:image/png;base64,${"A".repeat(n)}">`;
    expect(sanitizeRich(big(RICH_IMAGE_CHARS + 100))).toBe("");
    expect(sanitizeRich(big(RICH_IMAGE_CHARS - 100).repeat(6)).match(/<img/g)).toHaveLength(4);
    expect(richToText(`<div>See <img src="${png}" alt="plan.png"></div>`)).toBe("See [plan.png]");
    expect(hasFormatting(`<img src="${png}">`)).toBe(true);
  });

  it("öffnet einen gespeicherten Entwurf formatiert, das Zitat steht nur im Text", () => {
    const own = `<div>Hi <b>Ann</b>,</div><div><font color="#d44c47">red</font></div>`;
    for (const quoted of ["", "On Mon, Dec 21, 2026, Ann <ann@example.org> wrote:\n> one\n> two", "---------- Forwarded message ----------\nFrom: Ann\n\nHello"]) {
      const saved = withSignature({ text: richToText(own), quoted, html: own }, undefined);
      expect(reopenRich(saved.html, saved.text)).toEqual({ html: own, text: `Hi Ann,\nred${quoted ? `\n\n${quoted}` : ""}` });
    }
    expect(reopenRich("<div>only text</div>", "only text")).toBeUndefined();
    // Zitat im HTML nicht zu finden: lieber beim Textfeld bleiben als es doppelt senden
    expect(reopenRich("<b>x</b>", "x\n\nOn Mon, Ann wrote:\n> one")).toBeUndefined();
  });

  it("Textfassung: Listen, Zitat, Link und Umbrüche bleiben lesbar", () => {
    const html = `<div>Hi <b>Ann</b>,</div><div><br></div><ul><li>first</li><li>second<br>line</li></ul><ol><li>one</li><li>two</li></ol>`
      + `<blockquote><div>quoted</div><div>more</div></blockquote><div>See <a href="https://example.org">the page</a> or <a href="https://example.org">https://example.org</a>.</div>`;
    expect(richToText(html)).toBe(["Hi Ann,", "", "- first", "- second", "  line", "1. one", "2. two", "> quoted", "> more", "See the page (https://example.org) or https://example.org."].join("\n"));
    expect(hasFormatting(html)).toBe(true);
  });
});
