// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { hasFormatting, richToText, safeHref, sanitizeRich, textToRich } from "./richText.js";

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

  it("Textfassung: Listen, Zitat, Link und Umbrüche bleiben lesbar", () => {
    const html = `<div>Hi <b>Ann</b>,</div><div><br></div><ul><li>first</li><li>second<br>line</li></ul><ol><li>one</li><li>two</li></ol>`
      + `<blockquote><div>quoted</div><div>more</div></blockquote><div>See <a href="https://example.org">the page</a> or <a href="https://example.org">https://example.org</a>.</div>`;
    expect(richToText(html)).toBe(["Hi Ann,", "", "- first", "- second", "  line", "1. one", "2. two", "> quoted", "> more", "See the page (https://example.org) or https://example.org."].join("\n"));
    expect(hasFormatting(html)).toBe(true);
  });
});
