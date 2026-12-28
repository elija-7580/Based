// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender, Meetings, Sprachnotizen und Mail: Befunde der zweiten Durchsicht vom 26.12.2026 (Nummern im Testnamen).
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

type Based = { __based: { client: { calls(q: unknown): Promise<unknown>; command(c: unknown): Promise<unknown> } } };
const calls = <T,>(page: Page, q: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as Based).__based.client.calls(x), q) as Promise<T>;
const command = (page: Page, c: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as Based).__based.client.command(x), c);
const topbar = (page: Page) => page.getByTestId("area-topbar");

async function open(page: Page, hash: string, size = { width: 1280, height: 820 }) {
  await page.setViewportSize(size);
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
async function calendar(page: Page, size?: { width: number; height: number }) {
  await open(page, "calendar", size);
  await expect(topbar(page).getByRole("button", { name: "New event" })).toBeEnabled();
  return page.getByTestId("calendar-screen");
}
async function add(page: Page, ...lines: string[]) {
  await page.getByTestId("calendar-quick-toggle").click();
  const field = page.getByRole("textbox", { name: "Quick entry" });
  for (const line of lines) { await field.fill(line); await field.press("Enter"); await expect(field).toHaveValue(""); }
  await field.press("Escape");
}
const share = async (page: Page) => {
  await topbar(page).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Share availability/ }).click();
  return page.getByTestId("booking-dialog");
};
const choose = async (page: Page, label: string, option: string) => {
  await page.getByTestId("booking-dialog").getByRole("button", { name: new RegExp("^" + label) }).click();
  await page.getByRole("menuitem", { name: option, exact: true }).click();
};

test("28: eine andere Länge behält die gewählte Zeit, und was wegfällt, steht da", async ({ page }) => {
  const screen = await calendar(page);
  // Die nächste Woche: heute gibt es nach zehn Uhr keine Zeit um 10:00 mehr.
  await screen.getByRole("button", { name: "Next week" }).click();
  const form = await share(page);
  await form.getByRole("button", { name: "Clear selection" }).click();
  // Der zweite Tag, bei seinem Namen: Heute fehlt 10:00, sobald es später ist, und mit einer längeren Dauer fällt heute
  // am Nachmittag ganz weg. Dann wäre der zweite Tag ein anderer.
  const name = (await form.locator("details").nth(1).locator("summary").innerText()).split(" · ")[0]!;
  const day = form.locator("details").filter({ hasText: name });
  await day.locator("summary").click();
  // 63: dieselbe Uhr wie in „From: 09:00“
  await expect(form).not.toContainText(/\d [AP]M\b/);
  await day.getByRole("checkbox", { name: "10:00", exact: true }).click();
  await expect(form).toContainText(/1 of \d+ times/);
  await choose(page, "Length", "60 min");
  await expect(form).toContainText(/1 of \d+ times/);
  await expect(day.getByRole("checkbox", { name: "10:00", exact: true })).toBeChecked();
  await expect(form.getByTestId("booking-gone")).toHaveCount(0);
  await choose(page, "Length", "45 min");
  await expect(form.getByTestId("booking-gone")).toHaveText("1 chosen time no longer fits. Choose another one.");
});

test("51: „Share availability“ steht bei 1280 neben den Tagen, nicht darüber", async ({ page }) => {
  const screen = await calendar(page);
  await share(page);
  const grid = (await screen.locator(".cal-scroll").boundingBox())!, side = (await screen.locator(".cal-side").boundingBox())!;
  expect(grid.x + grid.width).toBeLessThanOrEqual(side.x + 1);
  // Jeder Tag ist erreichbar: der letzte lässt sich ganz neben die Spalte rollen.
  await screen.locator(".cal-scroll").evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  const last = (await screen.locator(".cal-grid-head .cal-day").last().boundingBox())!;
  expect(last.x + last.width).toBeLessThanOrEqual(side.x + 1);
});

test("24: eine Sprachnotiz heißt auf ihrer Seite so und führt zu den Sprachnotizen zurück, auch nach dem Neuladen", async ({ page }) => {
  await open(page, "voice-notes");
  await calls(page, { op: "seed", count: 8 });
  await page.getByTestId("calls-row").first().click();
  await expect(page.getByTestId("call-title")).toBeVisible();
  await expect(topbar(page).getByRole("link", { name: "Voice notes" })).toBeVisible();
  await expect(page.getByTestId("call-screen")).not.toContainText(/this meeting/i);
  await expect(page.getByTestId("call-no-recording")).toHaveText("This voice note has no recording on this device.");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#voice-notes$/);
  // Direkt aufgerufen weiß es zuerst nur die Seite selbst.
  const id = (await calls<{ id: string; kind: string }[]>(page, { op: "list" })).find((c) => c.kind === "voiceNote")!.id;
  await page.goto("/#call-" + id);
  await topbar(page).getByRole("link", { name: "Voice notes" }).click();
  await expect(page).toHaveURL(/#voice-notes$/);
  // Ein Meeting bleibt bei den Meetings.
  await page.getByTestId("calls-view-meetings").click();
  await page.getByTestId("calls-row").first().click();
  await expect(topbar(page).getByRole("link", { name: "Meetings" })).toBeVisible();
});

test("22: ein voller Tag klappt im Monat an seinem Platz auf und wieder zu", async ({ page }) => {
  const screen = await calendar(page);
  await add(page, ...Array.from({ length: 9 }, (_, i) => `Visit ${i + 1} tomorrow ${9 + i}:00 [30m]`));
  await screen.getByRole("radio", { name: "Month", exact: true }).click();
  const period = await screen.locator(".cal-period").textContent();
  const cell = screen.locator(".cal-date").filter({ hasText: "Visit 1" });
  await cell.getByRole("button", { name: /^Show all 9 on / }).click();
  await expect(cell.locator(".cal-event")).toHaveCount(9);
  await expect(screen.getByRole("radio", { name: "Month", exact: true })).toBeChecked();
  await expect(screen.locator(".cal-period")).toHaveText(period!);
  expect(await cell.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await cell.getByRole("button", { name: /^Show less on / }).click();
  await expect(cell.getByRole("button", { name: /^Show all 9 on / })).toBeVisible();
});

test("22: aus der Liste der Aufgaben führt ein Knopf in dieselbe Woche zurück", async ({ page }) => {
  const screen = await calendar(page);
  await command(page, { op: "seedDueTasks", overdue: 9 });
  const period = await screen.locator(".cal-period").textContent();
  await screen.getByRole("button", { name: /^Show all \d+ tasks due/ }).first().click();
  await expect(page.getByTestId("calendar-agenda")).toBeVisible();
  await screen.getByRole("button", { name: "Back to week" }).click();
  await expect(screen.getByRole("radio", { name: "Week", exact: true })).toBeChecked();
  await expect(screen.locator(".cal-period")).toHaveText(period!);
  await expect(screen.getByRole("button", { name: "Back to week" })).toHaveCount(0);
});

test("27: Escape schließt die Aufgaben und die Kalenderdateien, wo der Fokus auch steht", async ({ page }) => {
  const screen = await calendar(page);
  const tasks = screen.getByRole("complementary", { name: "Schedule a task" });
  await screen.getByRole("button", { name: "Schedule a task", exact: true }).click();
  await expect(tasks).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tasks).toHaveCount(0);
  await screen.getByRole("button", { name: "Schedule a task", exact: true }).click();
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("Escape");
  await expect(tasks).toHaveCount(0);

  const files = screen.getByRole("form", { name: "Calendar files" });
  for (const outside of [false, true]) {
    await topbar(page).getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Calendars and display/ }).click();
    await screen.getByRole("button", { name: /Import/ }).click();
    await expect(files).toBeFocused();
    if (outside) await screen.locator(".cal-body").focus();
    await page.keyboard.press("Escape");
    await expect(files).toHaveCount(0);
  }
  // Getipptes geht dabei nicht verloren: der Termin fragt nach.
  await topbar(page).getByRole("button", { name: "New event" }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Half a thought");
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Discard changes?")).toBeVisible();
});

test("23: die Suche findet, was in den Notizen eines Meetings steht", async ({ page }) => {
  await open(page, "meetings");
  const made = await calls<{ id: string; pageID: string }>(page, { op: "create" });
  await page.goto("/#page-" + made.pageID);
  await page.getByTestId("meeting-block").locator(".bx2-meet-placeholder").click();
  await expect(page.locator(".bx2-meet-doc [data-editable-id]:focus")).toHaveCount(1);
  await page.keyboard.type("Ask about the lighthouse keys");
  await expect.poll(async () => JSON.stringify(await calls(page, { op: "search", query: "lighthouse" }))).toContain(made.id);
  await page.goto("/#meetings");
  await page.getByRole("searchbox", { name: "Search meetings" }).fill("lighthouse");
  await expect(page.getByTestId("calls-row")).toHaveCount(1);
  await expect(page.getByTestId("calls-hit")).toHaveText("Ask about the lighthouse keys");
});

for (const theme of ["light", "dark"] as const)
  test(`26: eine Überschneidung steht schon vor dem Speichern da, die nächste freie Zeit ist ein Klick (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    const screen = await calendar(page);
    await add(page, "Design review tomorrow 10:00 [60m]", "Lunch in 40 days 12:00 [60m]");
    const iso = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    await topbar(page).getByRole("button", { name: "New event" }).click();
    const form = page.getByTestId("event-dialog"), clash = form.getByTestId("event-clash");
    await expect(form).toBeVisible();
    const put = async (day: string, start: string, end: string) => {
      await form.getByRole("textbox", { name: "Date", exact: true }).fill(day);
      const last = form.getByRole("textbox", { name: "End date", exact: true });
      if (await last.count()) await last.fill(day);
      await form.getByRole("textbox", { name: "Start", exact: true }).fill(start);
      await form.getByRole("textbox", { name: "End", exact: true }).fill(end);
    };
    await put(iso(1), "10:30", "11:00");
    await expect(clash).toContainText("Overlaps Design review · 10:00 – 11:00");
    await clash.getByRole("button", { name: "Use the next free time, 11:00 – 11:30" }).click();
    await expect(clash).toHaveCount(0);
    // Auch an einem Tag, den der Kalender nicht zeigt.
    await put(iso(40), "12:15", "12:45");
    await expect(clash).toContainText("Overlaps Lunch");
    expect(await screen.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });

test("55: Calendar, Meetings und Voice notes stehen immer an derselben Stelle, schmal in einem Umschalter", async ({ page }) => {
  await calendar(page);
  const spots = async () => Promise.all(["family-calendar", "calls-view-meetings", "calls-view-voice"].map(async (id) => Math.round((await page.getByTestId(id).boundingBox())!.y)));
  const before = await spots();
  await page.getByTestId("calls-view-voice").click();
  await expect(page).toHaveURL(/#voice-notes$/);
  await expect(page.getByTestId("calls-view-voice")).toHaveAttribute("aria-current", "page");
  expect(await spots()).toEqual(before);
  await page.getByTestId("calls-view-meetings").click();
  expect(await spots()).toEqual(before);

  await page.setViewportSize({ width: 900, height: 600 });
  const places = topbar(page).getByRole("radiogroup", { name: "Calendar areas" });
  for (const [name, hash] of [["Voice notes", "voice-notes"], ["Calendar", "calendar"], ["Meetings", "meetings"]] as const) {
    await places.getByRole("radio", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp("#" + hash + "$"));
    // Ein Umschalter für die drei, und nichts im Kopf ist abgeschnitten.
    await expect(page.getByRole("radio", { name: "Voice notes", exact: true })).toHaveCount(1);
    expect(await topbar(page).locator("h1 a, [role=radio]").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent))).toEqual([]);
  }
});

test("49, 82: bei 1280 gehört dem Lesen der größere Teil, und Anhänge zeigen ihre Art", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 2 as const, marks: true });
  await open(page, "mail");
  await page.getByTestId("mail-row").filter({ hasText: "Floor plan and room list" }).click();
  const subject = page.locator(".mail-reader-subject");
  await expect(subject).toHaveText("Floor plan and room list");
  const list = (await page.getByTestId("mail-list").boundingBox())!, reader = (await page.locator(".mail-reader").boundingBox())!;
  expect(reader.width).toBeGreaterThan(list.width * 1.5);
  expect(await subject.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))).toBe(1);
  const icons = await page.locator("[data-mail-file]").evaluateAll((els) => els.map((el) => [el.textContent!.replace(/.*(\.\w+) .*/, "$1"), el.querySelector("[data-icon]")!.getAttribute("data-icon")]));
  expect(icons.length).toBeGreaterThan(1);
  expect(new Set(icons.map(([, icon]) => icon)).size).toBe(icons.length);
  expect(icons.map(([, icon]) => icon)).not.toContain("attach");
});
