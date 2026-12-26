// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

// Chat für den Release (24.12.2026): angelegte Seite öffnen, ein Ergebnis als Bild, genau ein Weg nach einem Fehler,
// zwei Chats nebeneinander, Bezug an der Nachricht, eine Bildlaufleiste, Rechte im schmalen Panel lesbar.

const mod = process.platform === "darwin" ? "Meta" : "Control";
const panel = (page: Page) => page.getByTestId("chat-panel");
const answers = (page: Page) => panel(page).getByTestId("assistant-message");

async function open(page: Page, theme = "light", hash = "#mail/t-numbers") {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await page.goto("/");
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); }, theme);
  await page.goto("/" + hash);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.keyboard.press(`${mod}+j`);
  await expect(panel(page)).toBeVisible();
}

async function script(page: Page, turns: unknown, delay = 0) {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(([s, d]) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript(s, d as number), [turns, delay] as const);
}

async function ask(page: Page, text: string, done = true) {
  const n = await answers(page).count();
  await panel(page).getByLabel("Ask Based").fill(text);
  await panel(page).getByLabel("Ask Based").press("Enter");
  if (done) await expect(answers(page).nth(n)).toHaveAttribute("data-done", "");
}


for (const v of ["wie es ist", "ohne Vorladen"]) test(`Probe Chat: ${v}`, async ({ page }) => {
  if (v !== "wie es ist") await page.addInitScript(() => { const st = window.setTimeout; (window as unknown as { setTimeout: unknown }).setTimeout = (f: () => void, ms?: number, ...a: unknown[]) => ms === 2000 ? 0 : (st as unknown as (...x: unknown[]) => number)(f, ms, ...a); });
  await page.addInitScript(() => { const w = window as unknown as { __g: string[] }; w.__g = []; let last = performance.now(); const f = () => { const n = performance.now(); if (n - last > 40) w.__g.push(Math.round(last) + "+" + Math.round(n - last)); last = n; requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await open(page);
  await script(page, [[{ text: "First chat is still going, word by word, until it is done." }], [{ text: "Second." }]], 250);
  await page.evaluate(() => { const w = window as unknown as { __l: string[]; __t: number }; w.__l = []; w.__t = performance.now(); let was = ""; setInterval(() => { const p = document.querySelector("[data-testid=chat-panel]") as HTMLElement | null; const now = (p?.innerText ?? "weg").replace(/\s+/g, " ").slice(0, 160); if (now !== was) { was = now; w.__l.push(Math.round(performance.now() - w.__t) + " " + now); } }, 15); for (const e of ["click", "keydown"]) addEventListener(e, (x) => w.__l.push(Math.round(performance.now() - w.__t) + " ## " + e + " " + ((x.target as HTMLElement).getAttribute?.("aria-label") ?? (x.target as HTMLElement).tagName)), true); });
  const at: string[] = [], t0 = Date.now(), mark = (x: string) => at.push(x + " " + (Date.now() - t0));
  await ask(page, "first question", false); mark("ask");
  await expect(answers(page).first()).toContainText("First"); mark("First");
  await panel(page).getByRole("button", { name: "New chat" }).click(); mark("New chat");
  await expect(answers(page)).toHaveCount(0); mark("leer");
  await panel(page).getByRole("button", { name: /history|Chats/i }).first().click(); mark("Verlauf");
  const ok = await expect(panel(page).getByText("Working…")).toBeVisible().then(() => true, () => false); mark("Working " + ok);
  console.log(`PROBE chat ${v}: ${ok} ${at.join(" | ")} || ` + await page.evaluate(() => { const w = window as unknown as { __g: string[]; __t: number }; return "Beginn bei " + Math.round(w.__t) + "; Lücken " + w.__g.join(" ") + "; CSS " + performance.getEntriesByType("resource").filter((r) => /\.css/.test(r.name)).map((r) => Math.round(r.startTime) + "-" + Math.round((r as PerformanceResourceTiming).responseEnd)).join(" "); }));
});
