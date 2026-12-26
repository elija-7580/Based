// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Übernommene Webseiten: benannte HTML-Zeichen (&uuml;, &raquo;) kommen im Text, in Links und im Seitentitel als Zeichen an.
import { describe, expect, it } from "vitest";
import { decodeEntities, ImportFiles, prepareImport, preparedImportToWire, type Block } from "../src/index.js";
import { plainText } from "../src/richtext.js";

const importPage = (html: string) => {
  const tree = new ImportFiles();
  tree.add("Site/Page.html", new TextEncoder().encode(html));
  return (preparedImportToWire(prepareImport([{ files: tree, path: "Site" }], { userID: null })).builder?.blocks ?? []) as Block[];
};

describe("HTML-Zeichen beim Übernehmen", () => {
  it("alle benannten Zeichen aus HTML 4, Zahlen, Windows-1252; Unbekanntes bleibt stehen", () => {
    expect(decodeEntities("Gr&uuml;&szlig;e &raquo; &bdquo;&Auml;&ldquo; &eacute; &yuml; &iexcl; &alpha; &diams; &euro;")).toBe("Grüße » „Ä“ é ÿ ¡ α ♦ €");
    expect(decodeEntities("&#252; &#xFC; &#150; &#8211; &#39;")).toBe("ü ü – – '");
    expect(decodeEntities("&madeup; &amp;uuml; a & b")).toBe("&madeup; &uuml; a & b");
  });

  it("Seitentitel aus <title>, Linktext und Absatz", () => {
    const bs = importPage(`<html><head><title>Garden\n &raquo; B&uuml;cher &amp; more</title></head><body>
      <ul><li><a href="https://example.org/a?x=1&amp;y=2">Unterst&uuml;tzen</a></li></ul><p>Caf&eacute; &ndash; ge&ouml;ffnet</p></body></html>`);
    expect(plainText(bs.find((b) => b.type === "page")!.text)).toBe("Garden » Bücher & more");
    const texts = bs.map((b) => plainText(b.text));
    expect(texts).toContain("Unterstützen");
    expect(texts).toContain("Café – geöffnet");
    expect(JSON.stringify(bs)).toContain("https://example.org/a?x=1&y=2");
  });

  it("Code zeigt, was im Quelltext als &amp;uuml; steht, unverändert als &uuml;", () => {
    const bs = importPage("<html><head><title>T</title></head><body><pre><code>&amp;uuml;</code></pre></body></html>");
    expect(bs.map((b) => plainText(b.text))).toContain("&uuml;");
  });
});
