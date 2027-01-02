// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";
import { test as stored } from "./replay/fixture.js";
import { classicHome } from "./classic-home.js";

// Mit sichtbaren Rollbalken, wie am Mac mit „immer einblenden“
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

// Astras Befunde zur Mac-App (26. 12. 2026): Freigaben bleiben, bis man sie beantwortet, Getipptes geht nicht still
// verloren, Verborgenes wird nicht ungesehen gelöscht. Die Nummern sind die der Liste.
async function open(page: Page, hash: string) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await ready(page);
  await fillWorkspace(page);
  await page.evaluate((h) => { location.hash = h; }, hash);
}

test("2, 47: eine offene Freigabe lässt sich im Eingang nicht wegräumen", async ({ page }) => {
  await open(page, "notifications");
  await page.getByTestId("notifications-views").getByRole("radio", { name: /Needs you/ }).click();
  const list = page.getByTestId("notifications-list"), rows = list.getByRole("option").filter({ hasText: "to the Trash" });
  const count = await rows.count();
  expect(count).toBeGreaterThan(1);
  await rows.first().click();
  await expect(rows.first().getByRole("button", { name: "Mark done" })).toHaveCount(0);
  await page.keyboard.press("e");
  await expect(page.getByTestId("notifications-toast")).toContainText("Still waiting for your answer. Allow or deny it first.");
  await expect(rows).toHaveCount(count);
  // Rechtsklick bietet es nicht an, mehrere auf einmal lassen sie stehen
  await rows.first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Open" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /^Mark done/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await list.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.getByTestId("notifications-picked").getByRole("button", { name: /^Mark done/ }).click();
  await expect(rows).toHaveCount(count);
});

test("8: Escape fragt nach, bevor ein angefangenes Formular verschwindet", async ({ page }) => {
  await open(page, "team-routines");
  const form = page.getByTestId("team-routine-form");
  await page.getByRole("button", { name: "New routine" }).first().click();
  // Ohne Eingabe schließt Escape gleich
  await expect(form).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await page.getByRole("button", { name: "New routine" }).first().click();
  const name = form.getByRole("textbox").first();
  await name.fill("Water the lemon tree");
  await page.keyboard.press("Escape");
  await expect(form.getByRole("status").filter({ hasText: "Not saved yet. Press Esc again to discard." })).toBeVisible();
  await expect(name).toHaveValue("Water the lemon tree");
  // Weiterschreiben nimmt die Rückfrage zurück
  await name.pressSequentially("s");
  await expect(form.getByText("Not saved yet.")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("12: was Suche oder Filter verbergen, wandert nicht ungesehen in den Papierkorb", async ({ page }) => {
  await open(page, "library");
  const row = (name: string) => page.locator(".lib-row", { hasText: name });
  await row("Bake bread").getByRole("checkbox").check();
  await row("Buy lamp oil").first().getByRole("checkbox").check();
  await page.getByRole("searchbox", { name: "Search the library" }).fill("Bake bread");
  await expect(page.getByTestId("library-selected")).toContainText("hidden by filter");
  await page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "Move to Trash" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Move 2 items to Trash?");
  await expect(ask).toContainText("1 of them is hidden by your search or filter right now.");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("library-selected")).toContainText("2 selected");
});

test("44: schmaler Kalender zeigt drei lesbare Tage, breit die Woche; die eigene Wahl bleibt", async ({ page }) => {
  await open(page, "calendar");
  await expect(page.locator(".cal-day")).toHaveCount(7);
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.locator(".cal-day")).toHaveCount(3);
  await page.setViewportSize({ width: 1728, height: 1000 });
  await expect(page.locator(".cal-day")).toHaveCount(7);
});

test("4, 11: „Assign task“ im Kopf meint den gewählten Agenten, ein Entwurf bleibt bei seinem Empfänger", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await ready(page);
  await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<unknown> } } }).__based.client;
    for (const name of ["Researcher", "Writer"]) await c.agents({ op: "createAgent", input: { name, role: "helps" } });
  });
  await page.evaluate(() => { location.hash = "team"; });
  const form = page.getByTestId("team-assignment"), head = page.getByRole("button", { name: /^Assign task/ }).first();
  const choose = (name: string) => page.getByRole("option", { name: new RegExp("^" + name) }).or(page.getByTestId("team-agents").getByRole("button", { name: new RegExp("^" + name) })).first().click();
  await choose("Researcher");
  await head.click();
  await expect(form).toContainText("Researcher");
  await form.getByRole("textbox").first().fill("Compare three tents");
  await form.getByRole("button", { name: "Cancel" }).click();
  await choose("Writer");
  await head.click();
  await expect(form).toContainText("Writer");
  await expect(form.getByRole("textbox").first()).toHaveValue("");
  await form.getByRole("button", { name: "Cancel" }).click();
  await choose("Researcher");
  await head.click();
  await expect(form.getByRole("textbox").first()).toHaveValue("Compare three tents");
});

test("3: Zurück fragt bei einem angefangenen Termin nach", async ({ page }) => {
  await open(page, "calendar");
  await page.getByRole("button", { name: /^New event/ }).first().click();
  const form = page.getByTestId("event-dialog").or(page.getByRole("form")).first();
  await form.getByRole("textbox", { name: "Title" }).fill("Dinner with the neighbours");
  await page.getByRole("group", { name: "History" }).getByRole("button", { name: "Back" }).click();
  const ask = page.getByRole("alertdialog").or(page.getByRole("dialog")).first();
  await expect(ask).toContainText("Dinner with the neighbours");
  await expect(form.getByRole("textbox", { name: "Title" })).toHaveValue("Dinner with the neighbours");
});

// Elijás Bild vom 26. 12. 2026: Reiter neben „Agenda“ abgeschnitten, ihr Rollbalken über den Wochentagen, Tageslinien durch den Satz.
for (const [w, h] of [[900, 600], [1280, 820], [1512, 940], [1728, 1000]] as const) {
  // Mit dauerhaftem Profil: WebKit behält die gefüllten Freigaben sonst nicht über das Neuladen.
  stored(`Agenda: nichts abgeschnitten, nichts rollt seitlich, „Needs you“ endet bei „Projects“ (${w}×${h})`, async ({ page }) => {
    await classicHome(page);
    await open(page, "home");
    await page.reload();
    await page.setViewportSize({ width: w, height: h });
    const agenda = page.getByTestId("home-agenda");
    const fits = () => agenda.evaluate((el) => [el, ...el.querySelectorAll<HTMLElement>("header, nav, button, ol")].every((x) => {
      const r = x.getBoundingClientRect(), a = el.getBoundingClientRect();
      return x.scrollWidth <= x.clientWidth + 1 && r.right <= a.right + 1 && !["auto", "scroll"].includes(getComputedStyle(x).overflowX);
    }));
    await expect(agenda.getByRole("button", { name: "Meetings" })).toBeVisible();
    expect(await fits()).toBe(true);
    // Ein gewählter Tag tauscht die Knöpfe, statt einen dritten daneben zu stellen
    await agenda.getByRole("listitem").nth(2).getByRole("button").click();
    await expect(agenda.getByRole("button", { name: "All days", exact: true })).toBeVisible();
    await expect(agenda.getByRole("button", { name: "Meetings" })).toHaveCount(0);
    expect(await fits()).toBe(true);
    await agenda.getByRole("button", { name: "All days", exact: true }).click();
    await expect(agenda.getByRole("button", { name: "Meetings" })).toBeVisible();
    const right = (sel: string) => page.locator(sel).first().evaluate((el) => Math.round(el.getBoundingClientRect().right));
    expect(Math.abs(await right(".home-needs") - await right("[data-testid=home-flow]"))).toBeLessThanOrEqual(1);
  });
}
