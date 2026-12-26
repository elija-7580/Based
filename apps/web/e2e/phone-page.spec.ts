// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Seiten mit Text zeichnet in der iPhone-App iOS (Elijá, 25.12.2026: „Die gesamte iPhone App gehört in Swift ui gebaut“).
// Hier: was das Web beschreibt und was eine Eingabe dort bewirkt. Die Regeln beim Tippen selbst prüft
// src/mobile/pageText.test.ts, wie es aussieht apps/mobile/ios/UITests.
import { expect, test, type Page } from "@playwright/test";
import { act, bars, edit, openShell, part, text, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(({ page }) => openShell(page));

const make = (page: Page, title: string) => page.evaluate(async (t) => {
  const { client } = (window as unknown as Shell).__based;
  const id = await client.command({ op: "createPage" });
  await client.command({ op: "rename", id, title: t });
  return id;
}, title);
const go = (page: Page, id: string) => page.evaluate((x) => { location.hash = "page-" + x; }, id);
const lines = async (page: Page) => ((await text(page))?.lines ?? []).map((l) => `${l.kind}:${l.runs?.map((r) => r.t).join("") ?? l.thing!.title}`);
const open = async (page: Page, title: string) => {
  const id = await make(page, title);
  await go(page, id);
  await expect.poll(async () => (await part(page, "page"))?.["page"]).toBe(id);
  await expect.poll(async () => (await text(page))?.page).toBe(id);
  return id;
};
const write = async (page: Page, words: string) => { for (const c of words) { const at = (await text(page))!.caret?.from ?? 0; await edit(page, { op: "text", from: at, to: at, insert: c }); } };

// Mit dauerhaftem Profil: Ohne eins hat WebKit keinen Speicher, der ein Neuladen übersteht (BSD-416, persist-reload.spec.ts).
test("Eine Seite beschreibt sich, und was iOS schreibt, bleibt nach dem Neuladen", async ({ playwright, browserName, baseURL }, info) => {
  const context = await playwright[browserName].launchPersistentContext(info.outputPath("profile"), { baseURL: baseURL!, viewport: { width: 402, height: 874 }, hasTouch: true });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await openShell(page);
    const id = await open(page, "Trip to Graz");
    expect(await part(page, "page")).toMatchObject({ title: "Trip to Graz", links: [] });
    await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
    // Nichts doppelt: Den Text zeichnet nur iOS.
    await expect(page.getByTestId("block-editor")).toHaveCount(0);
    await edit(page, { op: "end" });
    await write(page, "- Tickets\nHotel\n\n## Plan");
    expect(await lines(page)).toEqual(["bullet:Tickets", "bullet:Hotel", "h2:Plan"]);
    await act(page, "page", "title", "Trip to Linz");
    await expect.poll(async () => (await part(page, "page"))?.title).toBe("Trip to Linz");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __based: { client: { getState(): { status: { state: string } } } } }).__based.client.getState().status.state)).toBe("local");
    await page.waitForTimeout(500);
    await page.reload();
    await expect.poll(() => lines(page), { timeout: 30000 }).toEqual(["bullet:Tickets", "bullet:Hotel", "h2:Plan"]);
    expect((await part(page, "page"))?.title).toBe("Trip to Linz");
  } finally {
    await context.close();
  }
});

test("„@“ verlinkt eine Seite, ein Tipp öffnet sie, dort steht der Backlink", async ({ page }) => {
  const target = await make(page, "Packing list");
  const id = await open(page, "Weekend");
  await edit(page, { op: "end" });
  await write(page, "See @Packing");
  await expect.poll(async () => (await text(page))!.suggest.map((s) => s.title)).toContain("Packing list");
  await edit(page, { op: "pick", id: (await text(page))!.suggest.find((s) => s.title === "Packing list")!.id });
  const link = (await text(page))!.lines[0]!.runs!.find((r) => r.atom)!;
  expect(link).toMatchObject({ t: "Packing list", link: "based://page/" + target });
  await act(page, "page", "open", link.link);
  await expect.poll(async () => (await part(page, "page"))?.["page"]).toBe(target);
  await expect.poll(async () => ((await part(page, "page"))?.["links"] as { title: string }[]).map((l) => l.title), { timeout: 10000 }).toEqual(["Weekend"]);
  await act(page, "page", "tap", id);
  await expect.poll(async () => (await part(page, "page"))?.["page"]).toBe(id);
});

test("„/“ bietet die Blöcke an; eine Besprechung beginnt gleich in ihrer ersten Notiz", async ({ page }) => {
  const id = await open(page, "Numbers");
  await edit(page, { op: "end" });
  await write(page, "/meeting");
  const hit = async () => (await text(page))!.suggest.find((s) => s.title === "Meeting notes")!;
  expect(await hit()).toBeTruthy();
  await edit(page, { op: "pick", id: (await hit()).id });
  await write(page, "First point");
  const lines = (await text(page))!.lines;
  expect(lines.map((l) => l.thing?.card?.look ?? l.runs?.map((r) => r.t).join(""))).toEqual(expect.arrayContaining(["meeting", "First point", "meetingFoot"]));
  await expect(page.getByTestId("block-editor")).toHaveCount(0);
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
});

test("Kommentare öffnen sich weiter aus dem Web, über der Seite", async ({ page }) => {
  const id = await open(page, "Notes");
  await expect.poll(async () => (await bars(page))?.actions.map((a) => a.label)).toContain("Page comments");
  await page.evaluate(() => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.actions.find((a) => a.label === "Page comments")!.id); });
  await expect(page.getByRole("complementary", { name: "Page comments" })).toBeVisible();
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
  expect(await page.evaluate(() => location.hash)).toContain(id);
});
