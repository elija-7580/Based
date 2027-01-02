// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error – die Erweiterung ist reines JavaScript ohne Typen
import { extractPage } from "../../clipper/src/extract.js";

// #563: was auf der Seite nicht zu sehen ist, kommt nicht in den Clip, und nichts Sichtbares fehlt. Braucht echtes Layout,
// deshalb hier und nicht in apps/server/test/clipper.test.ts. Die Funktion läuft wie in der Erweiterung in der Seite.
const read = (page: Page, kind?: string) => page.evaluate(extractPage as (o: object) => { markdown: string; kind: string; kinds: string[] }, kind ? { kind } : {});

/** Jede Art, Text zu verstecken; jede enthält SECRET. */
const HIDDEN: Record<string, string> = {
  "display none": `<p style="display:none">SECRET</p>`,
  "visibility hidden": `<p style="visibility:hidden">SECRET</p>`,
  "opacity 0": `<div style="opacity:0"><p>SECRET</p></div>`,
  "font size 0": `<p style="font-size:0">SECRET</p>`,
  "nur für Vorleser (1 px)": `<span style="position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap">SECRET</span>`,
  "clip": `<p style="position:absolute;clip:rect(0,0,0,0)">SECRET</p>`,
  "clip-path": `<p style="clip-path:inset(50%)">SECRET</p>`,
  "links aus der Seite": `<p style="position:absolute;left:-9999px">SECRET</p>`,
  "oben aus der Seite": `<p style="position:absolute;top:-9999px">SECRET</p>`,
  "text-indent": `<p style="text-indent:-9999px;white-space:nowrap">SECRET</p>`,
  "Höhe 0": `<div style="height:0;overflow:hidden"><p>SECRET</p></div>`,
  "scale 0": `<p style="transform:scale(0)">SECRET</p>`,
  "content-visibility": `<div style="content-visibility:hidden"><p>SECRET</p></div>`,
  "zugeklappt": `<details><summary>More</summary><p>SECRET</p>SECRET</details>`,
  "in Code": `<p>Run <code>npm test<span style="display:none">SECRET</span></code></p>`,
  "in einem Codeblock": `<pre>npm test<span style="display:none">SECRET</span></pre>`,
  "Tabellenzeile": `<table><tr><td>A</td></tr><tr style="visibility:collapse"><td>SECRET</td></tr></table>`,
  "Listenpunkt": `<ul><li>A</li><li style="position:absolute;left:-9999px">SECRET</li></ul>`,
};
for (const [name, html] of Object.entries(HIDDEN)) {
  test(`lässt Verstecktes weg: ${name}`, async ({ page }) => {
    await page.setContent(`<body><p id="a">Before</p><section>${html}</section><p id="b">After</p></body>`);
    const whole = (await read(page)).markdown;
    expect(whole).not.toContain("SECRET");
    expect(whole).toMatch(/^Before[^]*After$/);
    expect(whole, "keine leeren Listenpunkte").not.toMatch(/^- ?$/m);
    await page.evaluate(() => { const r = document.createRange(); r.setStart(document.querySelector("#a")!.firstChild!, 2); r.setEnd(document.querySelector("#b")!.firstChild!, 2); getSelection()!.addRange(r); });
    const part = await read(page);
    expect(part.kind).toBe("selection");
    expect(part.markdown).not.toContain("SECRET");
    expect(part.markdown).toMatch(/^fore[^]*Af$/);
  });
}

test("nimmt keinen versteckten Artikel", async ({ page }) => {
  const text = "word ".repeat(60);
  await page.setContent(`<body><div style="display:none"><article>SECRET ${text}</article></div><main>Visible ${text}</main></body>`);
  const clip = await read(page);
  expect(clip).toMatchObject({ kind: "article", kinds: ["article", "page"] });
  expect(clip.markdown).toMatch(/^Visible/);
});

test("verliert nichts Sichtbares", async ({ page }) => {
  await page.setContent(`<body>
    <div style="visibility:hidden">SECRET<p style="visibility:visible">Child of a hidden box</p></div>
    <p><span aria-hidden="true">Seen but not read aloud</span></p>
    <details open><summary>More</summary><p>Opened</p></details>
    <div style="opacity:.4"><p>Faded</p></div>
    <div style="display:contents;overflow:hidden"><p>No box of its own</p></div>
    <div id="scroller" style="height:60px;overflow:auto"><p>Scrolled past</p><div style="height:400px"></div><p>Further down</p></div>
    <div style="height:3000px"></div><p>Bottom</p></body>`);
  await page.evaluate(() => { document.querySelector("#scroller")!.scrollTop = 300; scrollTo(0, 2500); });
  const { markdown } = await read(page);
  for (const text of ["Child of a hidden box", "Seen but not read aloud", "More", "Opened", "Faded", "No box of its own", "Scrolled past", "Further down", "Bottom"]) expect(markdown).toContain(text);
  expect(markdown).not.toContain("SECRET");
});
