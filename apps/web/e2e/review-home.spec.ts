// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

// Astras Befunde zur Mac-App (26. 12. 2026), Teil Home, geteilte Ansicht, Agents und Chat. Die Nummern sind die der Liste.
// Bilder (BASED_SHOTS=<ordner>): review-home-<name>.png.
type Client = { command(c: unknown): Promise<unknown>; agents(a: unknown): Promise<string> };
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const shot = async (page: Page, name: string) => { if (process.env.BASED_SHOTS) await page.screenshot({ path: `${process.env.BASED_SHOTS}/review-home-${name}.png` }); };

async function open(page: Page, hash = "home", [width, height] = [1280, 820], full = true) {
  await page.setViewportSize({ width: width!, height: height! });
  await page.goto("/#home");
  await ready(page);
  if (full) await fillWorkspace(page);
  if (hash !== "home") await go(page, hash);
}

test("30: der Knopf „@“ hinterlässt nichts, wenn man die Liste schließt; Getipptes bleibt", async ({ page }) => {
  await open(page, "chat", undefined, false);
  const field = page.getByLabel("Ask Based", { exact: true }).first(), list = page.getByTestId("mention-list");
  const button = page.locator(".chat-view").getByRole("button", { name: "Mention", exact: true });
  await field.click();
  await button.click();
  await expect(list).toBeVisible();
  await expect(field).toHaveValue("@");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  // Mitten im Satz geht auch der Abstand mit, die Schreibmarke steht, wo sie war
  await page.keyboard.type("Pack today");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await button.click();
  await expect(field).toHaveValue("Pack @ today");
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("Pack today");
  await page.keyboard.type("!");
  await expect(field).toHaveValue("Pack! today");
  // Klick daneben schließt ebenso
  await button.click();
  await expect(list).toBeVisible();
  await page.locator(".chat-title, .area-title").first().click();
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue("Pack! today");
  // Wer weiterschreibt, behält seinen Text
  await field.fill("");
  await button.click();
  await page.keyboard.type("zz");
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("@zz");
});

test("31: der erste Klick in die andere Hälfte trifft den Knopf unter dem Zeiger", async ({ page }) => {
  await open(page);
  await page.getByTestId("rail").getByRole("button", { name: "Tasks" }).click({ modifiers: ["Alt"] });
  const right = page.locator(".panel[data-pane=right]"), more = right.getByRole("button", { name: /^More views/ });
  await expect(more).toBeVisible();
  await expect(right).not.toHaveAttribute("data-active");
  const box = (await more.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // Gedrückt rückt noch nichts
  await page.waitForTimeout(100);
  const held = (await more.boundingBox())!;
  expect(Math.abs(held.x + held.width / 2 - box.x - box.width / 2)).toBeLessThan(2);
  await page.mouse.up();
  await expect(right).toHaveAttribute("data-active", "");
  const menu = page.getByRole("menu", { name: "More views" });
  await expect(menu).toBeVisible();
  await expect(right.getByRole("tab", { name: "All tasks" })).toHaveAttribute("aria-selected", "true");
  // Das Menü steht unter seinem Knopf, auch nachdem die Spalte des Bereichs dazugekommen ist
  await expect.poll(async () => {
    const m = (await menu.boundingBox())!, b = (await more.boundingBox())!;
    return Math.min(Math.abs(m.x - b.x), Math.abs(m.x + m.width - b.x - b.width)) <= 2 && Math.abs(m.y - b.y - b.height) <= 6;
  }).toBe(true);
  await shot(page, "split");
  // Tastatur macht weiterhin sofort aktiv
  await page.keyboard.press("Escape");
  await page.locator(".panel[data-pane=left]").getByRole("button", { name: "New idea" }).focus();
  await expect(page.locator(".panel[data-pane=left]")).toHaveAttribute("data-active", "");
});

test("32: eine umbenannte Idee steht auf Home unter ihrem neuen Namen", async ({ page }) => {
  await open(page, "home", undefined, false);
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: Client } }).__based.client
    .agents({ op: "saveCapture", item: { id: "idea-1", at: Date.now(), source: "inbox", text: "Lamp made of driftwood" } }));
  const list = page.getByTestId("home-list");
  await expect(list.getByText("Lamp made of driftwood")).toBeVisible();
  await page.evaluate((id) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command({ op: "rename", id, title: "Driftwood lamp" }), id);
  await expect(list.getByText("Driftwood lamp")).toBeVisible();
  await expect(list.getByText("Lamp made of driftwood")).toHaveCount(0);
});

test("33: ein Termin lässt sich aus der Vorschau im Kalender öffnen; „Hide“ sagt, was es tut", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#prefs-connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => {
    const d = new Date(); d.setDate(d.getDate() + 1);
    const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    const ics = ["BEGIN:VCALENDAR", "X-WR-CALNAME:Work", "BEGIN:VEVENT", "UID:1", "SUMMARY:Tent fitting", `DTSTART:${day}T090000`, `DTEND:${day}T100000`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    (globalThis as unknown as { __based: { calendarICS?: () => Promise<string> } }).__based.calendarICS = async () => ics;
  });
  await page.getByTestId("settings-page").getByRole("button", { name: "Connect Google calendar link" }).click();
  const dialog = page.getByTestId("connection-dialog");
  await dialog.getByLabel("Calendar link").fill("https://calendar.test/work.ics");
  await dialog.getByRole("button", { name: "Connect calendar" }).click();
  await expect(dialog).toHaveCount(0);
  await go(page, "home");
  const row = page.getByTestId("home-list").getByText("Tent fitting"), preview = page.getByTestId("home-preview");
  await row.click();
  await expect(preview.getByRole("button", { name: "Done", exact: true })).toHaveCount(0);
  await expect(preview.getByRole("button", { name: "Meeting notes" })).toBeVisible();
  await shot(page, "event");
  await preview.getByRole("button", { name: "Hide from Home" }).click();
  await expect(page.getByTestId("home-toast")).toContainText("Hidden from Home");
  await expect(row).toHaveCount(0);
  await page.getByTestId("home-toast").getByRole("button", { name: /Undo/ }).click();
  await row.click();
  await preview.getByRole("button", { name: "Open event" }).click();
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await expect(page.getByTestId("event-dialog").or(page.getByRole("dialog")).filter({ hasText: "Tent fitting" }).or(page.getByRole("form").filter({ hasText: "Tent fitting" })).first()).toBeVisible();
});

test("40, 66: Analytics merkt sich Zeitraum und Größe und sagt, was die Balken zeigen", async ({ page }) => {
  await open(page, "team-analytics");
  const head = page.getByTestId("team-chart-head");
  await expect(head).toContainText("Runs per day · highest 16");
  await expect(head).toContainText("Failed");
  await expect(page.getByTestId("team-analytics").locator('[data-tip="Share of finished runs"]').first()).toBeVisible();
  await shot(page, "analytics");
  await page.getByTestId("team-period").getByRole("radio", { name: "90 days" }).click();
  await page.getByTestId("team-metric").getByRole("radio", { name: "Run time" }).click();
  await expect(head).toContainText("Run time per week");
  await expect(head).not.toContainText("Failed");
  const kept = async () => {
    await expect(page.getByTestId("team-period").getByRole("radio", { name: "90 days" })).toBeChecked();
    await expect(page.getByTestId("team-metric").getByRole("radio", { name: "Run time" })).toBeChecked();
  };
  await go(page, "home");
  await expect(page.getByTestId("home")).toBeVisible();
  await go(page, "team-analytics");
  await kept();
  await page.reload();
  await kept();
});

test("42: nach „Undo“ sagt kein Bereich für Vorleser mehr, die Liste sei leer", async ({ page }) => {
  await open(page, "drive", undefined, false);
  await page.getByTestId("drive-file-input").setInputFiles({ name: "Luggage.txt", mimeType: "text/plain", buffer: Buffer.from("List") });
  const row = page.locator('[data-drive-row][data-name="Luggage.txt"]');
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(page.getByTestId("drive-empty")).toBeVisible();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();
  // Die Ansage selbst steht kurz da, damit sie gelesen wird; danach ist sie weg.
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll("[aria-live], [role=status], [role=alert]")].map((el) => el.textContent ?? "").filter((t) => /empty|ready|nothing|no files/i.test(t))),
    { timeout: 6000 }).toEqual([]);
});

for (const [w, h] of [[900, 600], [1280, 820]] as const) {
  test(`53: gleicher Name aus zwei Datenbanken: die Agenda nennt die Quelle (${w}×${h})`, async ({ page }) => {
    await open(page, "home", [w, h]);
    const list = page.getByTestId("home-list"), twins = list.locator("[data-source]");
    await expect(twins.first()).toBeVisible();
    const seen = await twins.evaluateAll((rows) => rows.map((r) => {
      const t = r.querySelector(".based-row-title")!, d = r.querySelector(".based-row-desc")!, box = d.getBoundingClientRect();
      return { name: t.textContent, source: d.textContent, wide: Math.round(box.width) > 20 && box.right <= r.getBoundingClientRect().right, title: t.getBoundingClientRect().width > 40 };
    }));
    expect(seen.map((x) => x.source)).toEqual(expect.arrayContaining(["Tasks", "Content plan"]));
    expect(seen.every((x) => x.wide && x.title)).toBe(true);
    // Eindeutige Namen behalten die ganze Zeile
    const single = list.locator('[data-kind="due"]:not([data-source]) .based-row-desc').first();
    expect((await single.boundingBox())!.width).toBeLessThanOrEqual(1);
    await shot(page, `agenda-${w}`);
  });
}

test("69: „Jump back in“ zeigt lange Namen in zwei Zeilen, alle Karten gleich hoch", async ({ page }) => {
  await open(page);
  const ids = await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: Client } }).__based.client, out: string[] = [];
    for (const title of ["Everything we still have to carry up to the summer house", "Soup"]) out.push(await c.command({ op: "createPage", title }) as string);
    return out;
  });
  for (const id of ids) { await go(page, "page-" + id); await expect(page.getByLabel("Page title")).toBeVisible(); }
  await go(page, "home");
  const cards = page.locator(".based-jump[data-tone]");
  await expect(cards.filter({ hasText: "summer house" })).toBeVisible();
  const lines = (text: string) => cards.filter({ hasText: text }).locator(".based-jump-title").evaluate((el) => Math.round(el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight)));
  expect([await lines("summer house"), await lines("Soup")]).toEqual([2, 1]);
  const boxes = await cards.evaluateAll((els) => els.map((el) => [Math.round(el.getBoundingClientRect().height), Math.round(el.querySelector(".based-jump-end")!.getBoundingClientRect().bottom - el.getBoundingClientRect().top)].join()));
  expect(new Set(boxes).size).toBe(1);
  await shot(page, "jump");
});

test("71: Chat ohne Modell im niedrigen Fenster: ein Weg, im Eingabefeld", async ({ page }) => {
  await open(page, "chat", [900, 600], false);
  const one = page.getByRole("button", { name: "Set up a model" });
  await expect(one).toHaveCount(1);
  await expect(one).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("chat-setup")).toBeHidden();
  await shot(page, "chat-900");
  await one.click();
  await expect(page.getByTestId("ai-provider")).toBeVisible();
  // Mit Platz stehen die Anbieter gleich da
  await page.setViewportSize({ width: 1280, height: 820 });
  await go(page, "home");
  await go(page, "chat");
  await expect(page.getByTestId("chat-setup").getByRole("button", { name: "Ollama" })).toBeVisible();
});

test("70, 74: Vorschläge für Squads halten ihre Knöpfe bei sich; „New idea“ trägt den Stift wie am iPhone", async ({ page }) => {
  await open(page, "team-squads", [1728, 1000], false);
  const row = page.getByTestId("squad-ideas").getByRole("listitem").first();
  await expect(row.getByRole("button", { name: /^Create/ })).toBeVisible();
  expect((await row.boundingBox())!.width).toBeLessThanOrEqual(46 * 16);
  await shot(page, "squads-1728");
  await page.getByTestId("sidebar-create").or(page.getByTestId("rail-create")).first().click();
  await expect(page.getByRole("option", { name: /New idea/ }).or(page.getByRole("menuitem", { name: /New idea/ })).first()).toBeVisible();
  await shot(page, "create");
});
