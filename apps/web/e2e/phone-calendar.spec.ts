// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Den Kalender zeichnet in der iPhone-App SwiftUI (Elijá, 25.12.2026: „Die gesamte iPhone App gehört in Swift ui
// gebaut“). Geprüft wird, was das Web beschreibt und was ein Tipp dort bewirkt.
import { expect, test, type Page } from "@playwright/test";
import { act, bars, openShell, part, type Row, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, timezoneId: "Europe/Vienna" });

type Item = { id: string; kind: string; label: string; value?: string; time?: string; on?: boolean; choices?: { id: string; label: string; on?: boolean }[]; disabled?: true };
type Form = { id: string; title: string; error?: string; dirty?: true; lead?: { title: string; lines: string[] }; save?: { label: string; disabled?: true }; sections: { id: string; title?: string; note?: string; items: Item[] }[] };
type Cal = { title: string; layout: string; day: number; today: number; columns: number; open: number; more?: true; marks: Record<string, number>; empty?: { title: string }; views: { id: string; on: boolean }[]; tools: { id: string; label: string }[];
  days: { day: number; label: string; whole: Row[]; rows: (Row & { until?: string; tint?: string; spot?: number[]; moves?: true; clash?: true })[] }[] };

const cal = (page: Page) => part(page, "calendar") as unknown as Promise<Cal | null>;
const form = (page: Page) => part(page, "form") as unknown as Promise<Form | null>;
const item = async (page: Page, id: string) => (await form(page))?.sections.flatMap((s) => s.items).find((i) => i.id === id);
const day = async (page: Page, n = 0) => { const c = (await cal(page))!; return c.days.find((d) => d.day === c.today + n); };
const names = async (page: Page, n = 0) => (await day(page, n))?.rows.map((r) => r.title) ?? [];
const press = (page: Page, label: string) => page.evaluate((l) => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.actions.find((a) => a.label === l)!.id); }, label);

const add = async (page: Page, title: string, minute: number, n = 0) => {
  await act(page, "calendar", "create", (await cal(page))!.today + n, minute);
  await expect.poll(async () => (await form(page))?.title).toBe("New event");
  await act(page, "form", "set", "title", title);
  await act(page, "form", "save");
  await expect.poll(() => form(page)).toBeNull();
  await expect.poll(() => names(page, n)).toContain(title);
};

test.beforeEach(async ({ page }) => {
  await openShell(page);
  await page.evaluate(() => { location.hash = "calendar"; });
  await expect.poll(async () => (await cal(page))?.layout, { timeout: 20000 }).toBe("day");
});

test("Der Tag beschreibt sich mit Platz im Raster, nichts ist doppelt gezeichnet", async ({ page }) => {
  await add(page, "Standup", 9 * 60);
  await add(page, "Review", 9 * 60 + 30);
  const [standup, review] = (await day(page))!.rows;
  expect(standup).toMatchObject({ title: "Standup", end: "09:00", until: "10:00", tint: "blue", spot: [540, 600, 0, 2], moves: true, clash: true });
  expect(review).toMatchObject({ title: "Review", spot: [570, 630, 1, 2] });
  expect((await cal(page))!.marks[(await cal(page))!.today]).toBe(2);
  expect((await day(page))!.label).toMatch(/^Today · /);
  await expect.poll(async () => (await bars(page))?.screen).toBe("calendar");
  expect((await bars(page))!.covered).toBe(false);
  await expect(page.locator(".cal-body")).toHaveCount(0);
});

test("Ziehen verschiebt, auch auf einen anderen Tag", async ({ page }) => {
  await add(page, "Lunch", 12 * 60);
  const today = (await cal(page))!.today;
  await act(page, "calendar", "move", (await day(page))!.rows[0]!.id, today, 13 * 60 + 15);
  await expect.poll(async () => (await day(page))?.rows[0]?.end).toBe("13:15");
  expect((await day(page))!.rows[0]).toMatchObject({ until: "14:15" });
  await act(page, "calendar", "view", "week");
  await expect.poll(async () => (await cal(page))?.layout).toBe("days");
  expect((await cal(page))!.columns).toBe(3);
  await act(page, "calendar", "move", (await day(page))!.rows[0]!.id, today + 1, 10 * 60);
  await expect.poll(() => names(page, 1)).toEqual(["Lunch"]);
  expect(await names(page)).toEqual([]);
});

test("Ein Termin öffnet sich zum Lesen, „Edit“ macht ein Formular daraus", async ({ page }) => {
  await add(page, "Dentist", 15 * 60);
  await act(page, "calendar", "tap", (await day(page))!.rows[0]!.id);
  await expect.poll(async () => (await form(page))?.lead?.title).toBe("Dentist");
  expect((await form(page))!.lead!.lines[0]).toContain("15:00 – 16:00");
  expect((await form(page))!.save).toEqual({ label: "Edit" });
  await act(page, "form", "save");
  await expect.poll(async () => (await form(page))?.title).toBe("Edit event");
  // Der Beginn wandert, das Ende zieht mit.
  const start = (await item(page, "start"))!;
  await act(page, "form", "set", "start", start.value + " 16:30");
  await expect.poll(async () => (await item(page, "end"))?.time).toBe("17:30");
  await act(page, "form", "set", "end", start.value + " 16:00");
  await expect.poll(async () => (await form(page))?.sections.find((s) => s.id === "when")?.note).toMatch(/end must be after/);
  expect((await form(page))!.save).toEqual({ label: "Save", disabled: true });
  await act(page, "form", "set", "end", start.value + " 18:00");
  await act(page, "form", "set", "repeat", "weekly");
  await expect.poll(async () => (await item(page, "weekdays"))?.choices?.filter((c) => c.on).length).toBe(1);
  await act(page, "form", "set", "location", "Main street 1");
  expect((await form(page))!.dirty).toBe(true);
  // Tippen und gleich sichern: Der letzte Buchstabe ist dabei.
  await page.evaluate(() => { const s = window as unknown as Shell; void s.basedScreens!.act("form", "set", "title", "Dentist, bring card"); void s.basedScreens!.act("form", "save"); });
  await expect.poll(() => form(page)).toBeNull();
  await expect.poll(async () => (await day(page))?.rows[0]).toMatchObject({ title: "Dentist, bring card", end: "16:30", until: "18:00", detail: "Main street 1" });
  await expect.poll(() => names(page, 7)).toEqual(["Dentist, bring card"]);
});

test("Zeitzone sucht im Web, ein Meeting-Link steht als „Join“ da", async ({ page }) => {
  await act(page, "calendar", "create", (await cal(page))!.today, 600);
  await expect.poll(async () => (await item(page, "zone"))?.value).toBe("Europe / Vienna");
  const found = await page.evaluate(() => (window as unknown as Shell).basedScreens!.act("form", "find", "zone", "tokyo")) as { id: string }[];
  expect(found.map((c) => c.id)).toEqual(["Asia/Tokyo"]);
  await act(page, "form", "set", "zone", "Asia/Tokyo");
  await expect.poll(async () => (await form(page))?.sections.find((s) => s.id === "when")?.note).toContain("Europe / Vienna");
  await act(page, "form", "set", "zone", "Europe/Vienna");
  await act(page, "form", "set", "title", "Call");
  await act(page, "form", "set", "url", "https://meet.google.com/abc-defg-hij");
  await act(page, "form", "save");
  await expect.poll(() => names(page)).toEqual(["Call"]);
  expect((await day(page))!.rows[0]!.actions![0]).toMatchObject({ label: "Join Google Meet", edge: "leading" });
  await act(page, "calendar", "tap", (await day(page))!.rows[0]!.id);
  await expect.poll(async () => (await item(page, "join"))?.label).toBe("Join Google Meet");
  await act(page, "form", "close");
  await expect.poll(() => form(page)).toBeNull();
  await act(page, "calendar", "action", (await day(page))!.rows[0]!.id, "delete");
  await expect.poll(() => names(page)).toEqual([]);
});

test("Monat, Liste, Suche und „Quick entry“", async ({ page }) => {
  await add(page, "Kickoff", 9 * 60);
  await act(page, "calendar", "view", "month");
  await expect.poll(async () => (await cal(page))?.layout).toBe("month");
  const today = (await cal(page))!.today;
  expect((await cal(page))!.days.map((d) => d.day)).toEqual([today]);
  await act(page, "calendar", "month", today + 45);
  await expect.poll(async () => (await cal(page))!.day).not.toBe(today);
  await act(page, "calendar", "month", today);
  await expect.poll(async () => (await cal(page))!.day).toBe(today);

  await act(page, "calendar", "view", "list");
  await expect.poll(async () => (await cal(page))?.layout).toBe("list");
  expect((await cal(page))!.more).toBe(true);
  await act(page, "calendar", "search", "nothing like it");
  await expect.poll(async () => (await cal(page))?.empty?.title).toBe("No matches");
  await act(page, "calendar", "search", "kick");
  await expect.poll(() => names(page)).toEqual(["Kickoff"]);
  await act(page, "calendar", "search", "");

  await act(page, "calendar", "tool", "quick");
  await expect.poll(async () => (await form(page))?.title).toBe("Quick entry");
  await act(page, "form", "set", "text", "Dinner with Ana tomorrow 19:00");
  await expect.poll(async () => (await item(page, "when"))?.value).toContain("19:00");
  await act(page, "form", "save");
  await expect.poll(() => form(page)).toBeNull();
  await expect.poll(() => names(page, 1)).toEqual(["Dinner with Ana"]);
});

test("„Calendars and display“ und „Share availability“ sind Blätter", async ({ page }) => {
  await expect.poll(async () => (await bars(page))?.actions.map((a) => a.label)).toContain("New event");
  await press(page, "New event");
  await expect.poll(async () => (await form(page))?.title).toBe("New event");
  await act(page, "form", "close");
  await expect.poll(() => form(page)).toBeNull();
  const more = async (label: string) => page.evaluate((l) => {
    const s = window as unknown as Shell, id = s.bars!.actions.find((a) => /more/i.test(a.label))!.id;
    const items = s.basedBars!["menu"]!(id) as { label?: string }[];
    s.basedBars!["pick"]!(id, items.findIndex((i) => i.label === l));
  }, label);
  await more("Calendars and display…");
  await expect.poll(async () => (await form(page))?.title).toBe("Calendars and display");
  await act(page, "form", "set", "days", "2");
  await expect.poll(async () => (await cal(page))?.columns).toBe(2);
  // Sieben sind am iPhone zu schmal (F008): Das Blatt bietet sie nicht an.
  const days = (await form(page))!.sections.flatMap((s) => s.items).find((i) => i.id === "days")!;
  expect(days.choices!.map((c) => c.id)).toEqual(["2", "3", "4", "5"]);
  await act(page, "form", "close");
  await more("Share availability…");
  await expect.poll(async () => (await form(page))?.title).toBe("Share availability");
  const chips = (await form(page))!.sections.find((s) => s.id === "times")!.items;
  expect(chips.length).toBeGreaterThan(0);
  const shared = await page.evaluate(() => (window as unknown as Shell).basedScreens!.act("form", "press", "times")) as { share: string };
  expect(shared.share).toContain("Available times · 30 min");
  await act(page, "form", "close");
  await expect.poll(() => form(page)).toBeNull();
});

test("Eine leere Liste sucht weiter", async ({ page }) => {
  await add(page, "Far away", 9 * 60, 35);
  await act(page, "calendar", "day", (await cal(page))!.today);
  await act(page, "calendar", "view", "list");
  await expect.poll(async () => (await cal(page))?.empty).toMatchObject({ title: "No events", text: "Nothing planned in the next 28 days.", button: "Look further ahead" });
  await act(page, "calendar", "clear");
  await expect.poll(() => names(page, 35)).toEqual(["Far away"]);
});

test("Tag und Ansicht im selben Augenblick gewechselt gelten beide", async ({ page }) => {
  const today = (await cal(page))!.today;
  await act(page, "calendar", "day", today + 35);
  await expect.poll(async () => (await cal(page))?.day).toBe(today + 35);
  await page.evaluate((day) => { const to = (window as unknown as Shell).basedScreens!; void to.act("calendar", "day", day); void to.act("calendar", "view", "list"); }, today);
  await expect.poll(async () => { const now = await cal(page); return [now?.day, now?.layout]; }).toEqual([today, "list"]);
  await page.evaluate((day) => { const to = (window as unknown as Shell).basedScreens!; void to.act("calendar", "view", "month"); void to.act("calendar", "day", day); }, today + 1);
  await expect.poll(async () => { const now = await cal(page); return [now?.day, now?.layout]; }).toEqual([today + 1, "month"]);
});
