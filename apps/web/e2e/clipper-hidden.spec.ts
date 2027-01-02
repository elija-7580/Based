// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error – die Erweiterung ist reines JavaScript ohne Typen
import { extractPage } from "../../clipper/src/extract.js";

// #563: was auf der Seite nicht zu sehen ist, kommt nicht in den Clip, und nichts Sichtbares fehlt. Braucht echtes Layout,
// deshalb hier und nicht in apps/server/test/clipper.test.ts. Die Funktion läuft wie in der Erweiterung in der Seite.
const read = (page: Page, kind?: string) => page.evaluate(extractPage as (o: object) => { markdown: string; kind: string; kinds: string[] }, kind ? { kind } : {});

/** Was nach CSS sicher nicht zu sehen ist; jede Form enthält SECRET. */
const HIDDEN: Record<string, string> = {
  "display none": `<p style="display:none">SECRET</p>`,
  "visibility hidden": `<p style="visibility:hidden">SECRET</p>`,
  "nur für Vorleser (1 px)": `<span style="position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap">SECRET</span>`,
  "nur für Vorleser (clip)": `<p style="position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0)">SECRET</p>`,
  "zugeklappt": `<details><summary>More</summary><p>SECRET</p>SECRET</details>`,
  "in Code": `<p>Run <code>npm test<span style="display:none">SECRET</span></code></p>`,
  "in einem Codeblock": `<pre>npm test<span style="display:none">SECRET</span></pre>`,
  "Tabellenzeile": `<table><tr><td>A</td></tr><tr style="visibility:collapse"><td>SECRET</td></tr></table>`,
};
for (const [name, html] of Object.entries(HIDDEN)) {
  test(`lässt Verstecktes weg: ${name}`, async ({ page }) => {
    await page.setContent(`<body><p id="a">Before</p><section>${html}</section><p id="b">After</p></body>`);
    const whole = (await read(page)).markdown;
    expect(whole).not.toContain("SECRET");
    expect(whole).toMatch(/^Before[^]*After$/);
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

// Im Zweifel bleibt Text stehen. Alles hier ist zu sehen (oder wird es gleich) und enthält SEEN; keine dieser Seiten darf
// gegenüber der ersten Fassung des Clippers etwas verlieren.
const CENTRED = "left:-9999px;right:-9999px;margin:0 auto;width:600px", MIDDLE = "top:-9999px;bottom:-9999px;margin:auto 0;height:60px";
const SEEN: Record<string, string> = {
  "waagerecht zentriert, absolute": `<div style="position:absolute;${CENTRED}"><p>SEEN</p></div>`,
  "waagerecht zentriert, fixed": `<div style="position:fixed;${CENTRED}"><p>SEEN</p></div>`,
  "senkrecht zentriert, absolute": `<div style="position:absolute;${MIDDLE}"><p>SEEN</p></div>`,
  "senkrecht zentriert, fixed": `<div style="position:fixed;${MIDDLE}"><p>SEEN</p></div>`,
  "durch Transform ausgeglichen": `<div style="position:absolute;left:-9999px;transform:translateX(9999px)"><p>SEEN</p></div>`,
  "durch Transform der Hülle ausgeglichen": `<div style="transform:translateY(9000px)"><div style="position:absolute;top:-9000px"><p>SEEN</p></div></div>`,
  "fixed in weggeschobener Hülle": `<div style="position:absolute;left:-9999px;width:100px"><p style="position:fixed;left:20px;top:20px">SEEN</p></div>`,
  "fixed in einem 1-px-Kasten": `<div style="position:absolute;width:1px;height:1px;overflow:hidden"><p style="position:fixed;left:20px;top:20px">SEEN</p></div>`,
  "absolute in flachem Kasten": `<div style="height:0;overflow:hidden"><p style="position:absolute;top:100px">SEEN</p></div>`,
  "flacher Kasten ohne Abschneiden": `<div style="position:absolute;width:1px;height:1px"><p>SEEN</p></div>`,
  "text-indent, ausgeglichen": `<div style="text-indent:-9000px;padding-left:9000px"><p>SEEN</p></div>`,
  "opacity 0 auf display:contents": `<div style="display:contents;opacity:0"><p>SEEN</p></div>`,
  "opacity 0 bis zum Rollen": `<div style="opacity:0"><p>SEEN</p></div>`,
  "sichtbar in unsichtbar": `<div style="visibility:hidden"><p style="visibility:visible">SEEN</p></div>`,
  "aria-hidden": `<p aria-hidden="true">SEEN</p>`,
  "zugeklappt, aber per CSS offen": `<style>.open::details-content{content-visibility:visible}</style><details class="open"><summary>More</summary><p>SEEN</p></details>`,
  "Schaltfläche in Code": `<pre>npm <button>SEEN</button></pre>`,
};
for (const [name, html] of Object.entries(SEEN)) {
  test(`behält Sichtbares: ${name}`, async ({ page }) => {
    await page.setContent(`<!doctype html><body><p id="a">Before</p><section id="s">${html}</section><p id="b">After</p></body>`);
    expect((await read(page)).markdown).toMatch(/^Before[^]*SEEN[^]*After$/);
    await page.evaluate(() => { const r = document.createRange(); r.setStartBefore(document.querySelector("#a")!); r.setEndAfter(document.querySelector("#b")!); getSelection()!.addRange(r); });
    const part = await read(page);
    expect(part.kind).toBe("selection");
    expect(part.markdown).toMatch(/^Before[^]*SEEN[^]*After$/);
  });
}

// Der Clip hängt nie davon ab, wohin gerade gerollt ist. `scroll` rollt an den Anteil 0, 0.5 oder 1.
const PARAGRAPHS = Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}.`);
const text = PARAGRAPHS.map((t) => `<p>${t}</p>`).join(""), columns = PARAGRAPHS.map((t) => `<p style="flex:none;width:400px">${t}</p>`).join("");
const LAYOUTS: Record<string, string> = {
  "Fenster": `<body>${text}</body>`,
  "Fenster waagerecht": `<body><div style="display:flex;width:max-content">${columns}</div></body>`,
  "body, nur overflow-x": `<style>html,body{height:100%;overflow-x:hidden}</style><body>${text}</body>`,
  "body, overflow auto": `<style>html,body{height:100%;margin:0;overflow:auto}</style><body>${text}</body>`,
  "body, html steht fest": `<style>html{height:100%;overflow:hidden}body{height:100%;margin:0;overflow:auto}</style><body>${text}</body>`,
  "verschachtelt": `<body><div style="height:300px;overflow:auto"><div style="height:1500px;overflow:auto">${text}</div><div style="height:900px"></div></div></body>`,
  "fester Kasten mit Scroller": `<body><div style="position:fixed;inset:0;overflow:auto">${text}</div></body>`,
  "Karussell": `<body><div style="display:flex;width:500px;overflow-x:auto;scroll-snap-type:x mandatory">${columns}</div></body>`,
  "Karussell, absolut gesetzt": `<body><div style="position:relative;width:500px;height:60px;overflow-x:auto">${PARAGRAPHS.map((t, i) => `<p style="position:absolute;margin:0;width:400px;left:${i * 400}px">${t}</p>`).join("")}</div></body>`,
  "RTL": `<html dir="rtl"><body>${text}</body></html>`,
  "RTL waagerecht": `<html dir="rtl"><body><div style="display:flex;width:max-content">${columns}</div></body></html>`,
  "RTL-Karussell": `<body><div dir="rtl" style="display:flex;width:500px;overflow-x:auto">${columns}</div></body>`,
  "RTL-Karussell, absolut gesetzt": `<body><div dir="rtl" style="position:relative;width:500px;height:60px;overflow-x:auto">${PARAGRAPHS.map((t, i) => `<p dir="ltr" style="position:absolute;margin:0;width:400px;right:${i * 400}px">${t}</p>`).join("")}</div></body>`,
  "Chat, column-reverse": `<body><div style="display:flex;flex-direction:column-reverse;height:300px;overflow:auto"><div>${text}</div></div></body>`,
  "Chat, column-reverse am flachen Anker": `<body><div style="display:flex;flex-direction:column-reverse;height:300px;overflow:auto"><div style="position:relative;height:0">${PARAGRAPHS.map((t, i) => `<p style="position:absolute;margin:0;top:${(i - 60) * 200}px">${t}</p>`).join("")}</div></div></body>`,
  "vertical-rl": `<html style="writing-mode:vertical-rl"><body>${text}</body></html>`,
  "vertical-rl, absolut gesetzt": `<body><div style="writing-mode:vertical-rl;position:relative;width:500px;height:300px;overflow:auto">${PARAGRAPHS.map((t, i) => `<p style="position:absolute;margin:0;right:${i * 200}px">${t}</p>`).join("")}</div></body>`,
  "content-visibility auto": `<body>${PARAGRAPHS.map((t) => `<section style="content-visibility:auto;contain-intrinsic-size:auto 400px"><p>${t}</p></section>`).join("")}</body>`,
};
for (const [name, html] of Object.entries(LAYOUTS)) {
  test(`unabhängig von der Scrollposition: ${name}`, async ({ page, browserName }) => {
    await page.setContent(`<!doctype html>${html}`);
    for (const part of [0, 0.5, 1]) {
      const moved = await page.evaluate((to) => {
        let far = 0;
        for (const e of [document.documentElement, ...document.body.querySelectorAll("*"), document.body]) {
          // Manche Scroller beginnen rechts oder unten und zählen von dort ins Negative.
          e.scrollTo({ top: 1, left: 1, behavior: "instant" });
          const down = e.scrollTop > 0 ? 1 : -1, right = e.scrollLeft > 0 ? 1 : -1;
          e.scrollTo({ top: down * (e.scrollHeight - e.clientHeight) * to, left: right * (e.scrollWidth - e.clientWidth) * to, behavior: "instant" });
          far = Math.max(far, Math.abs(e.scrollTop), Math.abs(e.scrollLeft));
        }
        return far;
      }, part);
      // WebKit lässt den Chat am flachen Anker nicht rollen; der Text muss trotzdem ganz da sein.
      if (part > 0 && !(browserName === "webkit" && name.endsWith("flachen Anker"))) expect(moved, "es wurde wirklich gerollt").toBeGreaterThan(300);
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

test("behält Text, den ein Skript erst beim Rollen einblendet", async ({ page }) => {
  await page.setContent(`<!doctype html><body>${PARAGRAPHS.map((t) => `<p style="opacity:0;height:200px">${t}</p>`).join("")}</body>`);
  await page.evaluate(() => {
    const seen = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) (e.target as HTMLElement).style.opacity = "1"; });
    document.querySelectorAll("p").forEach((p) => seen.observe(p));
  });
  expect((await read(page)).markdown.split("\n\n")).toEqual(PARAGRAPHS);
});
