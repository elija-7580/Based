// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Einfügen aus Google Docs, Word und Notion: das HTML, wie es diese Programme in die Zwischenablage legen.
import { describe, expect, it } from "vitest";
import { ClipboardHTMLImporter, type ImportedBlock } from "../src/index.js";

const shape = (b: ImportedBlock): unknown => [b.type, b.text.map((r) => r.t).join(""), ...(b.children.length ? [b.children.map(shape)] : [])];
const parse = (html: string) => new ClipboardHTMLImporter().parse(html);

describe("Einfügen aus anderen Programmen", () => {
  it("Google Docs: die Hülle <b font-weight:normal> macht nicht alles zu einem fetten Absatz", () => {
    const got = parse('<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h1 dir="ltr"><span style="font-weight:400;">Title</span></h1>'
      + '<p dir="ltr"><span style="font-weight:400;">Text </span><span style="font-weight:700;">bold</span></p><br />'
      + '<ul><li dir="ltr"><p><span>One</span></p></li><ul><li><p><span>Nested</span></p></li></ul><li><p><span>Two</span></p></li></ul>'
      + '<table><tbody><tr><td><p><span>A</span></p></td><td><p>B</p></td></tr></tbody></table>'
      + '<p><span><img src="https://lh7.example/x" width="200" /></span></p></b>');
    expect(got.map(shape)).toEqual([["heading1", "Title"], ["text", "Text bold"], ["bulletedList", "One", [["bulletedList", "Nested"]]], ["bulletedList", "Two"], ["table", "", [["tableRow", ""]]], ["image", ""]]);
    expect(got[1]!.text.map((r) => [r.t, r.m.b])).toEqual([["Text ", undefined], ["bold", true]]);
  });

  it("Google Docs: Checkliste mit Zustand", () => {
    const got = parse('<b style="font-weight:normal"><ul><li role="checkbox" aria-checked="false"><p>Open</p></li><li role="checkbox" aria-checked="true"><p>Done</p></li></ul></b>');
    expect(got.map((b) => [b.type, b.props.checked])).toEqual([["todo", false], ["todo", true]]);
  });

  it("Notion: „[ ] …“ in einer Liste sind Aufgaben", () => {
    const got = parse('<ul><li>[ ] Open</li><li>[x] <strong>Done</strong></li><li>[1] Source</li></ul>');
    expect(got.map((b) => [...(shape(b) as string[]), b.props.checked])).toEqual([["todo", "Open", false], ["todo", "Done", true], ["bulletedList", "[1] Source", undefined]]);
  });

  it("Emoji-Bilder bleiben im Text", () => {
    expect(parse('<p>Hi <img src="https://x.y/e.png" alt="😀"> there</p>').map(shape)).toEqual([["text", "Hi 😀 there"]]);
  });
});
