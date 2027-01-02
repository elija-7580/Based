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

test("behält Text, den ein unsichtbar wirkender Kasten doch zeigt", async ({ page }) => {
  await page.setContent(`<body>
    <div style="display:contents;opacity:0"><p>Opacity without a box</p></div>
    <div style="height:0;overflow:hidden"><p style="position:absolute;top:100px">Escapes the flat box</p></div>
    <div style="position:relative;height:0;overflow:hidden"><p style="position:absolute;top:0">SECRET</p></div>
    <p style="opacity:0;transition:opacity 1s">Fades in on scrolling</p></body>`);
  const { markdown } = await read(page);
  for (const text of ["Opacity without a box", "Escapes the flat box", "Fades in on scrolling"]) expect(markdown).toContain(text);
  expect(markdown).not.toContain("SECRET");
});

// Der Clip hängt nie davon ab, wohin gerade gerollt ist. `scroll` rollt an den Anteil 0, 0.5 oder 1.
const PARAGRAPHS = Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}.`);
const text = PARAGRAPHS.map((t) => `<p>${t}</p>`).join(""), columns = PARAGRAPHS.map((t) => `<p style="flex:none;width:400px">${t}</p>`).join("");
const OFF = `<p style="position:absolute;left:-9999px;top:0">SECRET</p>`;
const LAYOUTS: Record<string, string> = {
  "Fenster": `<body>${OFF}${text}</body>`,
  "Fenster waagerecht": `<body>${OFF}<div style="display:flex;width:max-content">${columns}</div></body>`,
  "body, nur overflow-x": `<style>html,body{height:100%;overflow-x:hidden}</style><body>${OFF}${text}</body>`,
  "body, overflow auto": `<style>html,body{height:100%;margin:0;overflow:auto}</style><body>${OFF}${text}</body>`,
  "body, html steht fest": `<style>html{height:100%;overflow:hidden}body{height:100%;margin:0;overflow:auto}</style><body>${OFF}${text}</body>`,
  "verschachtelt": `<body>${OFF}<div style="height:300px;overflow:auto"><div style="height:1500px;overflow:auto">${text}</div><div style="height:900px"></div></div></body>`,
  "fester Kasten mit Scroller": `<body><div style="position:fixed;inset:0;overflow:auto">${text}</div></body>`,
  "Karussell": `<body><div style="display:flex;width:500px;overflow-x:auto;scroll-snap-type:x mandatory">${columns}</div></body>`,
  "Karussell, absolut gesetzt": `<body><div style="position:relative;width:500px;height:60px;overflow-x:auto">${PARAGRAPHS.map((t, i) => `<p style="position:absolute;margin:0;width:400px;left:${i * 400}px">${t}</p>`).join("")}</div></body>`,
  "RTL": `<html dir="rtl"><body>${text}</body></html>`,
  "RTL waagerecht": `<html dir="rtl"><body><div style="display:flex;width:max-content">${columns}</div></body></html>`,
  "RTL-Karussell": `<body><div dir="rtl" style="display:flex;width:500px;overflow-x:auto">${columns}</div></body>`,
  "RTL-Karussell, absolut gesetzt": `<body><div dir="rtl" style="position:relative;width:500px;height:60px;overflow-x:auto">${PARAGRAPHS.map((t, i) => `<p dir="ltr" style="position:absolute;margin:0;width:400px;right:${i * 400}px">${t}</p>`).join("")}</div></body>`,
  "content-visibility auto": `<body>${PARAGRAPHS.map((t) => `<section style="content-visibility:auto;contain-intrinsic-size:auto 400px"><p>${t}</p></section>`).join("")}</body>`,
};
for (const [name, html] of Object.entries(LAYOUTS)) {
  test(`unabhängig von der Scrollposition: ${name}`, async ({ page }) => {
    await page.setContent(`<!doctype html>${html}`);
    for (const part of [0, 0.5, 1]) {
      const moved = await page.evaluate((to) => {
        let far = 0;
        for (const e of [document.documentElement, ...document.body.querySelectorAll("*"), document.body]) {
          const sign = getComputedStyle(e).direction === "rtl" ? -1 : 1;
          e.scrollTo({ top: (e.scrollHeight - e.clientHeight) * to, left: sign * (e.scrollWidth - e.clientWidth) * to, behavior: "instant" });
          far = Math.max(far, Math.abs(e.scrollTop), Math.abs(e.scrollLeft));
        }
        return far;
      }, part);
      if (part > 0) expect(moved, "es wurde wirklich gerollt").toBeGreaterThan(300);
      expect((await read(page)).markdown.split(/\s*\n\s*/), `bei ${part}`).toEqual(PARAGRAPHS);
    }
  });
}

// Scroll-Sperre hinter einem Dialog: die Seite steht fest und ist um den Scrollweg nach oben geschoben.
for (const [name, css] of Object.entries({
  "body": "body{position:fixed;width:100%;margin:0;top:-TOPpx}", "body in Fensterhöhe": "html{height:100%}body{position:fixed;width:100%;height:100%;margin:0;top:-TOPpx}",
  "Hülle": "#app{position:fixed;width:100%;top:-TOPpx}", "Hülle in Fensterhöhe": "#app{position:absolute;width:100%;height:600px;top:-TOPpx}",
})) {
  test(`unabhängig von der Scrollposition: Scroll-Sperre auf ${name}`, async ({ page }) => {
    for (const top of [0, 1500, 9000]) {
      await page.setContent(`<!doctype html><style>p{height:180px;margin:0}${css.replace("TOP", String(top))}</style><body><div id="app">${text}</div></body>`);
      expect((await read(page)).markdown.split("\n\n"), `${top} px`).toEqual(PARAGRAPHS);
    }
  });
}
