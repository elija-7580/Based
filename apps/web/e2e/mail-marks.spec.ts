// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";
import { installMailFake, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";

// Mail wie in Apple Mail (22.12.2026): zurückstellen, stumm, VIP, blockieren, abbestellen, Anhänge ansehen, Hinweise.
// Ohne Server (Attrappe mit `marks`); den Server dazu prüft apps/server/test/mail-marks.test.ts. Fotos
// (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-mail-<was>-<theme>-<breite>.png.

type Theme = "light" | "dark";
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;

async function start(page: Page, o: { theme?: Theme; fake?: Partial<MailFakeOptions>; hash?: string } = {}) {
  if (o.theme) await page.addInitScript((t) => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* Rahmen */ } }, o.theme);
  await page.addInitScript(installMailFake, { accounts: 2, marks: true, ...o.fake } satisfies MailFakeOptions);
  await page.route(/weeklybrief\.example/, (r) => r.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64") }));
  await page.goto("/" + (o.hash ?? "#mail"));
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const row = (page: Page, text: string) => page.getByTestId("mail-row").filter({ hasText: text }).first();
const reader = (page: Page) => page.getByTestId("mail-reader");
const calls = (page: Page, method: string) => page.evaluate((m) => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.calls.filter((c) => c.method === m).map((c) => c.args), method);
const due = (page: Page, id: string) => page.evaluate((t) => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.due(t), id);
const receive = (page: Page, subject: string) => page.evaluate((s) => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.receive(s), subject);
const more = async (page: Page, item: string) => { await page.getByTestId("mail-reader-more").click(); await page.getByRole("menuitem", { name: item }).click(); };
const sideRow = (page: Page, id: string) => page.getByTestId("area-sidebar").getByTestId(id);

test("Mail: H stellt eine Unterhaltung zurück, sie kommt zur gewählten Zeit wieder", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await expect(sideRow(page, "mail-view-reminders")).toHaveCount(0);
  await row(page, "Contract draft v3").click();
  await expect(reader(page).getByRole("heading", { name: "Contract draft v3" })).toBeVisible();
  await page.keyboard.press("h");
  await page.getByRole("menuitem", { name: /^Tomorrow/ }).first().click();
  await expect(page.getByTestId("mail-toast")).toContainText(/tomorrow/i);
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  const [ids, change] = (await calls(page, "mark"))[0] as [string[], { remind: { at: number; kind: string } }];
  expect(ids).toEqual(["t-contract"]);
  expect(change.remind.kind).toBe("later");
  expect(change.remind.at).toBeGreaterThan(Date.now());

  // Zurücknehmen, noch einmal, dann in der Ansicht „Reminders“ ansehen
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Contract draft v3")).toBeVisible();
  await row(page, "Contract draft v3").click();
  await page.getByTestId("mail-remind").click();
  await page.getByRole("menuitem", { name: /^Tomorrow/ }).first().click();
  await sideRow(page, "mail-view-reminders").click();
  await expect(page.getByTestId("mail-row")).toHaveCount(1);
  await expect(row(page, "Contract draft v3")).toContainText(/Tomorrow/);
  await row(page, "Contract draft v3").click();
  await expect(page.getByTestId("mail-reminder-note")).toContainText("Comes back tomorrow");

  // Fällig: steht oben im Posteingang, bis man sie abhakt
  await sideRow(page, "mail-view-inbox").click();
  await due(page, "t-contract");
  await expect(page.getByTestId("mail-row").first()).toContainText("Contract draft v3");
  await row(page, "Contract draft v3").click();
  await expect(page.getByTestId("mail-reminder-note")).toHaveAttribute("data-due", "");
  await page.getByTestId("mail-reminder-note").getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("mail-reminder-note")).toHaveCount(0);
});

test("Mail: Anhänge auf der Seite ansehen, blättern und zurück", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await row(page, "Floor plan and room list").click();
  await expect(page.getByTestId("mail-image")).toBeVisible();
  await reader(page).getByRole("button", { name: "Open Rooms.csv, 64 B" }).click();
  const preview = page.getByTestId("mail-preview");
  await expect(preview).toContainText("2 of 3");
  await expect(preview).toContainText("Garden");
  await page.keyboard.press("ArrowRight");
  await expect(preview).toContainText("House contract.pdf");
  await expect(preview.locator("canvas").first()).toBeVisible();
  // Im Anhang archiviert E nichts
  await page.keyboard.press("e");
  await expect(preview).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), preview.getByRole("button", { name: "Download" }).click()]);
  // WebKit ersetzt das Leerzeichen durch „_“
  expect(file.suggestedFilename().replaceAll("_", " ")).toBe("House contract.pdf");
  await preview.getByRole("button", { name: "Save to Drive" }).click();
  await expect(page.getByTestId("mail-toast")).toContainText("Saved “House contract.pdf” to Drive");
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(reader(page).getByRole("button", { name: /^Open House contract\.pdf/ })).toBeFocused();
  const [zip] = await Promise.all([page.waitForEvent("download"), reader(page).getByRole("button", { name: "Save all" }).click()]);
  expect(zip.suggestedFilename()).toMatch(/\.zip$/);
});

test("Mail: Newsletter abbestellen, Absender blockieren und wieder zulassen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await row(page, "five ideas for calmer mornings").click();
  const note = page.getByTestId("mail-list-note");
  await note.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(note).toContainText("weeklybrief.example");
  expect(await calls(page, "unsubscribe")).toHaveLength(0);
  await note.getByRole("button", { name: "Unsubscribe", exact: true }).click();
  await expect(note).toHaveAttribute("data-state", "done");
  expect(await calls(page, "unsubscribe")).toHaveLength(1);
  await expect(note).toContainText("You unsubscribed");

  await more(page, "Block sender");
  await expect(row(page, "five ideas for calmer mornings")).toHaveCount(0);
  await page.getByTestId("area-sidebar").getByRole("button", { name: "Private", exact: true }).click();
  await page.getByTestId("area-sidebar").getByRole("button", { name: /^Junk/ }).click();
  await row(page, "five ideas for calmer mornings").click();
  await page.getByTestId("mail-blocked-note").getByRole("button", { name: "Unblock" }).click();
  await expect(page.getByTestId("mail-blocked-note")).toHaveCount(0);
});

test("Mail: VIP bekommt eine eigene Ansicht, stumme Unterhaltungen ein Zeichen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await row(page, "Contract draft v3").click();
  await more(page, "Add to VIP");
  await sideRow(page, "mail-view-vip").click();
  await expect(row(page, "Contract draft v3")).toBeVisible();
  await expect(row(page, "Quarterly numbers")).toHaveCount(0);
  await row(page, "Contract draft v3").click();
  await page.keyboard.press("m");
  await expect(row(page, "Contract draft v3").locator("[data-glyph=muted]")).toHaveCount(1);
});

test("Mail: meldet neue Mail im Hintergrund und zählt ungelesene in der Leiste", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => {
    const shown: unknown[] = [];
    class FakeNotification { static permission = "granted"; static requestPermission = async () => "granted"; onclick: (() => void) | null = null; close() {} constructor(title: string, o: { body: string }) { shown.push({ title, body: o.body }); (globalThis as Record<string, unknown>).lastNotice = this; } }
    Object.assign(globalThis, { Notification: FakeNotification, shownNotices: shown });
    try { localStorage.setItem("based.inbox.desktopAlerts", "1"); } catch { /* Rahmen */ }
    document.hasFocus = () => false;
  });
  await start(page, { hash: "#tasks" });
  await expect(page.getByRole("button", { name: /^Mail, \d+ unread$/ }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await receive(page, "Lunch at one?");
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { shownNotices: { title: string; body: string }[] }).shownNotices)).toEqual([{ title: "Lena Hoffmann", body: expect.stringContaining("Lunch at one?") }]);
  await page.evaluate(() => (globalThis as unknown as { lastNotice: { onclick: () => void } }).lastNotice.onclick());
  await expect(reader(page).getByRole("heading", { name: "Lunch at one?" })).toBeVisible();
});

test("Mail: neue Zustände in drei Größen, hell und dunkel", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Fotos nur in Chromium");
  test.setTimeout(120_000);
  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize(SIZES[0]);
    await page.goto("about:blank"); // sonst wäre das zweite Öffnen nur ein Sprung zum selben Anker
    await start(page, { theme });
    for (const size of SIZES) {
      const shot = async (what: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-mail-${what}-${theme}-${size.width}.png`, animations: "disabled" });
      };
      const leave = async () => { while (await reader(page).count()) await page.keyboard.press("Escape"); };
      await page.setViewportSize(size);
      await leave();
      await row(page, "Floor plan and room list").click();
      await expect(page.getByTestId("mail-image")).toBeVisible();
      await shot("attachments");
      await page.getByTestId("mail-remind").click();
      await expect(page.getByRole("menuitem", { name: /^Tomorrow/ }).first()).toBeVisible();
      await shot("remind-menu");
      await page.keyboard.press("Escape");
      await page.getByTestId("mail-reader-more").click();
      await shot("reader-more");
      await page.keyboard.press("Escape");
      await reader(page).getByRole("button", { name: /^Open Floor plan/ }).click();
      await expect(page.getByTestId("mail-preview").locator("img")).toBeVisible();
      await shot("preview");
      if (size === SIZES[0]) expect((await new AxeBuilder({ page }).include("[data-testid=mail-preview]").analyze()).violations).toEqual([]);
      await leave();
      await row(page, "five ideas for calmer mornings").click();
      await page.getByTestId("mail-list-note").getByRole("button", { name: "Unsubscribe" }).click();
      await shot("unsubscribe");
      await page.getByTestId("mail-list-note").getByRole("button", { name: "Cancel" }).click();
    }
    // Ansicht „Reminders“ mit einer gesetzten Erinnerung, dann die Wahl in den Einstellungen des Eingangs
    await page.setViewportSize(SIZES[0]);
    await page.getByTestId("mail-remind").click();
    await page.getByRole("menuitem", { name: /^In 3 days/ }).click();
    await sideRow(page, "mail-view-reminders").click();
    await row(page, "five ideas for calmer mornings").click();
    await expect(page.getByTestId("mail-reminder-note")).toContainText("if no one replies");
    await page.mouse.move(0, 0);
    if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-mail-reminders-${theme}-1280.png`, animations: "disabled" });
    await page.goto("/#notifications");
    await areaMore(page, /^Notification settings/);
    await expect(page.getByTestId("mail-alerts")).toBeVisible();
    if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-mail-alerts-${theme}-1280.png`, animations: "disabled" });
  }
});

test("Mail: Flaggen in Farben, einzeln und für eine Auswahl", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await row(page, "Floor plan and room list").click();
  await expect(reader(page).getByRole("heading", { name: "Floor plan and room list" })).toBeVisible();
  await page.keyboard.press("Shift+L");
  const menu = page.getByRole("menu", { name: "Flag color" });
  await expect(menu.getByRole("menuitem")).toHaveCount(7);
  await menu.getByRole("menuitem", { name: "Green" }).click();
  expect((await calls(page, "setFlags")).at(-1)![1]).toEqual({ flagColor: "green" });
  await more(page, "Flag color…");
  await expect(menu.getByRole("menuitem")).toHaveCount(8);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const glyph = (text: string) => row(page, text).locator("[data-glyph=flag]");
  await expect(glyph("Floor plan and room list")).toHaveAttribute("data-color", "green");
  await expect(glyph("Floor plan and room list")).toContainText("Flagged, green");
  // L nimmt die Flagge weg und setzt sie wieder rot
  await page.keyboard.press("l");
  await expect(glyph("Floor plan and room list")).toHaveCount(0);
  await page.keyboard.press("l");
  await expect(glyph("Floor plan and room list")).toHaveAttribute("data-color", "red");
  await page.keyboard.press("x");
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  await page.keyboard.press("Shift+L");
  await menu.getByRole("menuitem", { name: "Purple" }).click();
  await expect(page.locator("[data-glyph=flag][data-color=purple]")).toHaveCount(2);
});

test("Mail: umleiten an der Stelle der Unterhaltung, Quelltext ansehen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await row(page, "Contract draft v3").click();
  await more(page, "Redirect…");
  const form = page.getByTestId("mail-redirect"), to = form.getByRole("combobox", { name: "Redirect to", exact: true });
  await expect(to).toBeFocused();
  await form.getByRole("button", { name: "Redirect", exact: true }).click();
  await expect(form).toContainText("Add at least one address.");
  await to.fill("nobody");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(form).toContainText("nobody is not an email address.");
  expect(await calls(page, "redirect")).toEqual([]);
  // Offene Vorschläge schließt Esc zuerst; ohne Text gibt es keine, dann schließt es die Zeile
  await to.fill("");
  await expect(to).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(reader(page)).toBeVisible();
  await more(page, "Redirect…");
  await to.fill("carl@example.org");
  await form.getByRole("button", { name: "Redirect", exact: true }).click();
  await expect(page.getByTestId("mail-toast")).toContainText("Redirected to carl@example.org");
  await expect(form).toHaveCount(0);
  expect((await calls(page, "redirect"))[0]![1]).toEqual([{ address: "carl@example.org" }]);

  const last = page.getByTestId("mail-message").last();
  await last.getByRole("button", { name: "Details" }).click();
  await last.getByRole("button", { name: "Show source" }).click();
  await expect(page.getByTestId("mail-source")).toContainText("Return-Path: <");
  // Beide Knöpfe stehen auf einer Linie
  const top = async (name: string) => (await last.getByRole("button", { name }).boundingBox())!.y;
  expect(await top("Hide source")).toBe(await top("Download .eml"));
  await last.getByRole("button", { name: "Hide source" }).click();
  await expect(page.getByTestId("mail-source")).toHaveCount(0);
});

test("Mail: P druckt die Unterhaltung auf ein eigenes Blatt ohne Skripte und fremde Bilder", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  const outside: string[] = [];
  page.on("request", (r) => { if (/weeklybrief\.example/.test(r.url())) outside.push(r.url()); });
  await row(page, "five ideas for calmer mornings").click();
  await expect(page.getByTestId("mail-images-banner")).toBeVisible();
  // Den Druckdialog abfangen: nur festhalten, dass das Blatt ihn verlangt
  await page.evaluate(() => {
    new MutationObserver((list) => list.forEach((c) => c.addedNodes.forEach((n) => {
      if (n instanceof HTMLIFrameElement && n.hasAttribute("data-based-print")) n.addEventListener("load", () => { n.contentWindow!.print = () => { n.dataset.printed = "yes"; }; });
    }))).observe(document.body, { childList: true });
  });
  await page.keyboard.press("p");
  const frame = page.locator("iframe[data-based-print]");
  await expect(frame).toHaveAttribute("data-printed", "yes");
  await expect(frame).toHaveAttribute("sandbox", "allow-same-origin allow-modals");
  const sheet = page.frameLocator("iframe[data-based-print]");
  await expect(sheet.locator("body > h1")).toContainText("five ideas for calmer mornings");
  await expect(sheet.locator("section header")).toHaveCount(1);
  expect(outside).toEqual([]);
});

test("Mail: Flaggenfarben, Umleiten und Quelltext in allen Größen, hell und dunkel", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium", "Fotos nur in Chromium");
  test.setTimeout(120_000);
  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize(SIZES[0]);
    await page.goto("about:blank");
    await start(page, { theme });
    for (const size of SIZES) {
      const shot = async (what: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-mail-${what}-${theme}-${size.width}.png`, animations: "disabled" });
      };
      await page.setViewportSize(size);
      while (await reader(page).count()) await page.keyboard.press("Escape");
      await row(page, "Contract draft v3").click();
      await page.getByTestId("mail-reader-more").click();
      await page.getByRole("menuitem", { name: "Flag color…" }).click();
      await expect(page.getByRole("menu", { name: "Flag color" })).toBeVisible();
      await shot("flag-colors");
      await page.getByRole("menuitem", { name: size === SIZES[0] ? "Green" : "Purple" }).click();
      await more(page, "Redirect…");
      await page.getByTestId("mail-redirect").scrollIntoViewIfNeeded();
      await shot("redirect");
      if (size === SIZES[0]) expect((await new AxeBuilder({ page }).include("[data-testid=mail-redirect]").analyze()).violations).toEqual([]);
      await page.getByTestId("mail-redirect").getByRole("button", { name: "Cancel" }).click();
      const last = page.getByTestId("mail-message").last();
      await last.getByRole("button", { name: "Details" }).click();
      await last.getByRole("button", { name: "Show source" }).click();
      await expect(page.getByTestId("mail-source")).toBeVisible();
      await shot("source");
    }
  }
});
