// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Wegwerf-Messung: wie weit rollt WebKit in der Drive-Liste? Geht vor dem Merge wieder heraus.
import { test } from "@playwright/test";
const CASES: [string, number, string][] = [
  ["ganz-100", 100, ""], ["fenster-400", 400, ""],
  ["ohne-anker", 400, "*{overflow-anchor:none!important}"],
  ["contain", 400, "[data-testid=drive-rows]{contain:strict!important}"],
  ["ohne-hover", 400, "[data-testid=drive-rows] *{pointer-events:none!important;transition:none!important}"],
];
for (const [name, n, css] of CASES) test(`Probe ${name}`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#drive");
  await page.waitForSelector('[data-testid="based-root"][data-ready]');
  await page.evaluate(async ([n, css]) => {
    const s = document.createElement("style"); s.textContent = css as string; document.head.append(s);
    const c = (globalThis as any).__based.client;
    await Promise.all(Array.from({ length: n as number }, (_, i) => c.drive({ op: "addFile", asset: { id: (i + 1).toString(16).padStart(64, "0"), name: `Scan ${String(i).padStart(3, "0")}.zip`, size: 1000 + i, mime: "application/zip" } })));
    await c.settled();
  }, [n, css] as const);
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const l = document.querySelector("[data-testid=drive-rows]")!; let s: Element = l;
    while (s.parentElement && !(/auto|scroll/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight + 2)) s = s.parentElement;
    const w = window as any; w.__s = s; w.__l = l; w.__t = [];
    addEventListener("scroll", () => w.__t.push([Math.round(performance.now()), Math.round(s.scrollTop), Math.round(l.getBoundingClientRect().top)]), true);
    addEventListener("wheel", (e) => w.__t.push(["w", Math.round(performance.now()), e.deltaY, e.defaultPrevented]), true);
  });
  const read = () => page.evaluate(() => { const w = window as any, t = w.__t; w.__t = []; const r = document.querySelector("[data-row-at]")!.getBoundingClientRect(); return JSON.stringify({ top: w.__s.scrollTop, sh: w.__s.scrollHeight, ch: w.__s.clientHeight, liste: w.__l.getBoundingClientRect().top, lh: w.__l.getBoundingClientRect().height, zeile: r.height, t }); });
  console.log(name, "START", await page.evaluate(() => CSS.supports("overflow-anchor", "none") + " " + navigator.userAgent.slice(-40)), await read());
  await page.mouse.move(700, 500);
  for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 1300); await page.waitForTimeout(1500); console.log(name, i, (await read()).slice(0, 900)); }
  await page.evaluate(() => { (window as any).__s.scrollTop = 2000; }); await page.waitForTimeout(400); console.log(name, "JS 2000", await read());
});
