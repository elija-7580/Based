// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#home");
  await page.locator("[data-testid=based-root][data-ready]").waitFor();
});

test("Namen in der Leiste auch im kleinen Fenster und direkte Sprünge", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("based.layout.v1", JSON.stringify({ railLabels: true })));
  await page.reload();
  const labels = page.getByTestId("rail").locator('[data-nav-id]:not([data-nav-id="search"], [data-nav-id="create"]) .rail-label');
  await expect(page.getByTestId("sync-card")).toHaveAttribute("aria-label", /Stored/);
  await page.setViewportSize({ width: 900, height: 820 });
  for (const toggle of [false, true]) {
    if (toggle) await page.keyboard.press("ControlOrMeta+Backslash");
    // die neun Bereiche; „More“ (ohne Spalte des Bereichs) zählt nicht dazu. Eingeklappt stehen die Namen unter den Symbolen
    await expect(labels).toHaveCount(9);
    await expect.poll(() => labels.evaluateAll(els => els.every(e => e.scrollWidth <= e.clientWidth &&
      parseFloat(getComputedStyle(e).fontSize) >= 14 && e.getBoundingClientRect().bottom < innerHeight))).toBe(true);
  }
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.locator(".qf-jump, .qf-key, .qf-foot")).toHaveCount(0);
  await expect(page.getByTestId("qf-command").filter({ hasText: "Agents" })).toHaveCount(1);
  const field = page.getByLabel("Search pages");
  await field.press("Alt+5");
  await expect(field).toBeFocused();
  await field.fill("");
  await page.keyboard.type("agents");
  await expect(page.getByTestId("qf-command").first()).toContainText("Agents");
  await expect(page.locator(".qf-foot")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#team/);
});

test("Die neunte Seite per Taste, die aktive Aktion bleibt im Bild", async ({ page }) => {
  await page.evaluate("globalThis.__based.client.command({op:'seed',count:20,prefix:'Zebra'})");
  await page.keyboard.press("ControlOrMeta+k");
  const field = page.getByLabel("Search pages");
  await field.pressSequentially("Zebra");
  const options = page.locator(".qf-list:not([hidden]) .qf-item");
  await expect(options).toHaveCount(20);
  await expect(options.locator(".qf-key")).toHaveCount(0);
  await expect(options.first()).toBeInViewport({ ratio: 1 });
  await expect(options.nth(8)).not.toBeInViewport();
  const modifier = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent) ? "Meta" : "Control");
  await page.keyboard.down(modifier);
  await expect(options.locator(".qf-key")).toHaveCount(9);
  await expect(options.nth(8).locator(".qf-key")).toContainText("9");
  await page.keyboard.up(modifier);
  await expect(options.locator(".qf-key")).toHaveCount(0);
  await expect(page.locator(".qf")).toHaveCSS("background-color", await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--bg)";
    document.body.append(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return value;
  }));
  const more = page.getByRole("button", { name: "Show actions" });
  const row = (await options.first().boundingBox())!;
  const icon = (await more.boundingBox())!;
  expect(Math.abs((row.y + row.height / 2) - (icon.y + icon.height / 2))).toBeLessThan(2);
  await more.click();
  await expect(page.getByTestId("qf-actions")).toBeVisible();
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(field).toBeFocused();
  const name = await options.nth(8).locator("strong").innerText();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("qf-actions")).toBeVisible();
  const actionField = page.getByRole("combobox", { name: /^Filter actions for Zebra/ });
  await expect(actionField).toBeFocused();
  const controlled = await actionField.getAttribute("aria-controls");
  await expect(page.locator('[id="' + controlled + '"]')).toHaveCount(1);
  await expect(page.getByTestId("qf-actions")).toHaveAttribute("id", controlled!);
  for (let n = 0; n < await options.count(); n++) await page.keyboard.press("ArrowDown");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await expect(options.last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+Shift+9");
  await expect(page.getByLabel("Page title")).toHaveValue(name);
});

test("Neue Person trotz vorheriger Suche sofort als Kontakt öffnen", async ({ page }) => {
  const field = page.getByLabel("Search pages");
  await page.keyboard.press("ControlOrMeta+k");
  await field.pressSequentially("Quentin");
  await expect(page.getByTestId("qf-none")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByRole("option", { name: "New person" }).click();
  const dialog = page.getByTestId("customers-new-contact");
  await dialog.getByLabel("Name").fill("Quentin Quickfind");
  await dialog.getByLabel("Email").fill("quentin@example.com");
  await dialog.getByRole("button", { name: "Create person" }).click();
  await expect(page).toHaveURL(/#customer-/);
  await page.goto("/#library");
  await expect(page.getByTestId("library")).toBeVisible();
  await page.evaluate(`{
    const c = globalThis.__based.client, request = c.customers.bind(c);
    c.customers = async (...args) => { await new Promise(r => setTimeout(r, 450)); return request(...args); };
  }`);
  await page.keyboard.press("ControlOrMeta+k");
  await field.pressSequentially("Quentin");
  await field.press("Enter");
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#customer-/);
  await expect(page.getByRole("heading", { name: "Quentin Quickfind" }).first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await field.pressSequentially("Quentin");
  await expect(page.getByTestId("qf-object")).toContainText("Person");
  await expect(page.locator(".qf-item")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#customer-/);
});

test("Sofortiges Enter wartet auf diese Eingabe, kein Klick auf veraltete Treffer", async ({ page }) => {
  await page.evaluate("globalThis.__based.client.command({op:'seedDatabase',count:20})");
  await page.keyboard.press("ControlOrMeta+k");
  const field = page.getByLabel("Search pages");
  await field.fill("Row 20");
  await expect(page.locator(".qf-item").first()).toContainText("Row 20");
  await page.evaluate(`{
    const client = globalThis.__based.client, search = client.search.bind(client);
    client.search = async (...args) => { await new Promise(r => setTimeout(r, 350)); return search(...args); };
  }`);
  await field.fill("Row 17");
  await expect(page.locator(".qf-item").filter({ hasText: "Row 20" })).toHaveCount(0);
  await field.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Row 17");
});

test("Dateiname und Betreff öffnen Datei und Unterhaltung direkt", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 2 } as const);
  await page.goto("/#drive");
  await page.reload();
  await page.getByTestId("drive-file-input").setInputFiles([{ name: "Juniper.txt", mimeType: "text/plain", buffer: Buffer.from("Juniper notes") }]);
  await expect(page.getByText("Juniper.txt", { exact: true }).first()).toBeVisible();
  const field = page.getByLabel("Search pages");
  await page.keyboard.press("ControlOrMeta+k");
  await field.pressSequentially("Juniper");
  await page.getByTestId("qf-object").filter({ hasText: "Juniper.txt" }).click();
  await expect(page.getByTestId("drive-file")).toContainText("Juniper notes");
  await page.keyboard.press("ControlOrMeta+k");
  await field.pressSequentially("Quarterly");
  await expect(page.getByTestId("qf-object").first()).toContainText("Quarterly numbers");
  await field.press("Enter");
  await expect(page.getByTestId("mail-reader")).toContainText("Quarterly numbers");
});

test("Auch der Wert einer Textspalte führt zur Zeilenseite", async ({ page }) => {
  const id = await page.evaluate("globalThis.__based.client.command({op:'seedDatabase',count:2})");
  await page.goto("/#page-" + id);
  const grid = page.getByRole("grid");
  await grid.focus();
  await page.keyboard.press("Alt+c");
  await page.getByTestId("type-text").click();
  await page.keyboard.press("Enter"); // der Name steht zum Tippen bereit, Enter übernimmt ihn
  await expect(grid).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Rosenquarz");
  await page.keyboard.press("Enter");
  await expect(grid).toContainText("Rosenquarz");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").pressSequentially("Rosenquarz");
  await expect(page.locator(".qf-item").first()).toContainText("Row 1");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Row 1");
});

test("Ideenablage lädt das Sprachmodell nur nach Bestätigung", async ({ page }) => {
  const writes: unknown[] = [];
  let finish!: () => void;
  const download = new Promise<void>(resolve => { finish = resolve; });
  // Auch der Meeting-Host fragt den Status ab. Erst der Klick auf „Check again“
  // beendet den Ausfall, unabhängig von Reihenfolge und Zahl der Hintergrundanfragen.
  let reachable = false;
  await page.context().route("https://studio.example/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/transcribe") && route.request().method() === "GET" && !reachable) return route.abort();
    if (path.endsWith("/transcribe/model") && route.request().method() === "POST") { writes.push(route.request().postDataJSON()); await download; }
    const json = path.endsWith("/capture-ideas") ? { enabled: false }
      : path.endsWith("/transcribe") ? { engineInstalled: true, ready: writes.length > 0, models: [{ id: "whisper-base" }] }
      : path.endsWith("/accounts") ? { accounts: [] } : path.endsWith("/providers") ? { providers: [] }
      : path.endsWith("/pull") ? { records: [], deletions: [], next: 0, more: false }
      : path.endsWith("/push") ? { newer: [], deleted: [], seq: 0 } : { seq: 0, oldestSeq: 0 };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  // Verbinden wie im Client. Kein Rennen mit der Migration des alten localStorage-Eintrags.
  await page.goto("/#prefs-sync");
  await page.getByLabel("Server URL").fill("https://studio.example");
  await page.getByLabel("Token", { exact: true }).fill("token-for-test");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-settings-status")).toContainText(/synced/i);
  await page.goto("/#prefs-agents");
  await page.getByRole("button", { name: "Set up filing" }).click();
  const dialog = page.getByTestId("idea-filing");
  await expect(dialog.getByRole("button", { name: "Turn on rule" })).toBeDisabled();
  await expect(dialog).toContainText("Couldn't check the voice model.");
  reachable = true;
  await dialog.getByRole("button", { name: "Check again" }).click();
  await dialog.getByRole("button", { name: "Download whisper-base…" }).click();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  expect(writes).toEqual([]);
  await dialog.getByRole("button", { name: "Confirm download" }).click();
  const search = dialog.getByPlaceholder("Filter pages");
  await search.fill("Test");
  finish();
  await expect(dialog).toContainText("Ready for WAV");
  await expect(search).toBeFocused();
  expect(writes).toEqual([{ action: "download", id: "whisper-base" }]);
});

test("Beim Verkleinern bleibt das Menü zum Anpinnen im Fenster, Escape gibt den Fokus zurück", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  const trash = page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: /^Trash/ });
  await trash.focus();
  await trash.press("Shift+F10");
  const menu = page.getByTestId("nav-menu");
  await expect(menu.getByRole("menuitem", { name: "Pin to top" })).toBeFocused();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(trash).toBeFocused();
  await trash.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Pin to top" }).click();
  // Oben angepinnt: in der offenen Leiste als Zeile, eingeklappt als Symbol
  await expect(page.getByTestId("rail").locator(':scope > [data-nav-id="trash"]')).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(page.getByTestId("rail").locator(':scope > [data-nav-id="trash"]')).toBeVisible();
});

test("Lange Seitennamen behalten ihre Endung", async ({ page }) => {
  await page.evaluate("globalThis.__based.client.command({op:'seed',count:20,prefix:'Long'+'F'.repeat(200)})");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").pressSequentially("Long");
  const end = page.locator(".qf-long").first().locator("span").last();
  await expect(end).toHaveText(/\d+$/);
  await expect(end).toBeInViewport({ ratio: 1 });
  const suffix = (await end.innerText()).match(/\d+$/)![0];
  await page.getByLabel("Search pages").fill("Long " + suffix);
  await expect(end.locator("mark").last()).toHaveText(suffix);
});
