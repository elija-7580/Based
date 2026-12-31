// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender wie BusyCal, Teil verbundene Kalender: gegen den echten Based-Server mit nachgestelltem CalDAV
// (apps/server/test/real-stack.ts). Ein Termin aus einem verbundenen Kalender lässt sich verschieben und duplizieren
// (vorher nur im Kalender „Based“), Quick Entry legt mit „/name“ dort an, und ein Termin mit Wiederholung bleibt stehen.
// Nichts geht nach außen: alles lauscht auf 127.0.0.1.
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

interface Stack { server: string; token: string; caldav: string; control: string; user: string; password: string }
const ZONE = "Europe/Vienna";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
let child: ChildProcess | undefined;
let stack: Stack;

test.beforeAll(async ({ baseURL }) => {
  child = fork("test/real-stack.ts", ["--web", baseURL!, "--mails", "3"], { cwd: serverDir, execArgv: ["--import", "tsx"] });
  stack = await new Promise<Stack>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Stack));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
});
test.afterAll(() => { child?.kill(); });

const control = async (page: Page, path: string, data: unknown) => expect(((await (await page.request.post(stack.control + path, { data })).json()) as { ok: boolean }).ok, path).toBe(true);
const files = async (page: Page) => ((await (await page.request.get(stack.control + "/state")).json()) as { caldav: Array<{ ics: string }> }).caldav.map((f) => f.ics);
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
/** Uhrzeit in Wien am Tag `n` nach heute. */
function at(n: number, hour: number, minute = 0) {
  const wall = (ms: number) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(ms).filter((p) => p.type !== "literal").map((p) => [p.type, +p.value])) as Record<string, number>;
  const today = wall(Date.now());
  const guess = Date.UTC(today.year!, today.month! - 1, today.day! + n, hour, minute);
  const w = wall(guess);
  return guess - (Date.UTC(w.year!, w.month! - 1, w.day!, w.hour!, w.minute!) - guess);
}

test("An event in a connected calendar moves with the keyboard, duplicates with Mod+D, and Quick Entry creates there", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL!, timezoneId: ZONE, locale: "en-GB", viewport: { width: 1280, height: 820 } });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(stack.server);
  await page.getByLabel("Token").fill(stack.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  const added = await page.request.post(stack.server + "/calendar/v1/accounts", { headers: { Authorization: `Bearer ${stack.token}` }, data: { server: stack.caldav, user: stack.user, password: stack.password } });
  expect(added.ok()).toBe(true);
  await control(page, "/caldav/clear", {});
  await control(page, "/caldav/add", { title: "Planning", uid: "bc-planning", calendar: "work", startMs: at(1, 10), endMs: at(1, 11) });
  await control(page, "/caldav/add", { title: "Weekly sync", uid: "bc-weekly", calendar: "work", lines: [`DTSTART:${stamp(at(2, 9))}`, `DTEND:${stamp(at(2, 9, 30))}`, "RRULE:FREQ=WEEKLY"] });

  await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const screen = page.getByTestId("calendar-screen");
  const planning = screen.locator(".cal-event", { hasText: "Planning" });
  await expect(planning).toHaveCount(1);
  // Ziehen ist an: der Termin aus dem verbundenen Kalender ist greifbar, der mit Wiederholung nicht.
  await expect(planning).toHaveAttribute("draggable", "true");
  await expect(screen.locator(".cal-event", { hasText: "Weekly sync" }).first()).toHaveAttribute("draggable", "false");

  await screen.locator(".cal-body").focus();
  await page.keyboard.press("j");
  await expect(planning).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  const strip = screen.getByRole("region", { name: "Selected event" });
  await expect(strip).toContainText("10:30 – 11:30");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("calendar-toast")).toContainText("Event moved");
  await expect(planning).toContainText("10:30 – 11:30");
  expect((await files(page)).filter((ics) => ics.includes("SUMMARY:Planning")).map((ics) => /DTSTART[^:]*:(\S+)/.exec(ics)?.[1])).toEqual([stamp(at(1, 10, 30))]);
  // ⌘Z legt den Termin auch im verbundenen Kalender zurück, ⇧⌘Z verschiebt ihn wieder.
  const starts = async () => (await files(page)).filter((ics) => ics.includes("SUMMARY:Planning")).map((ics) => /DTSTART[^:]*:(\S+)/.exec(ics)?.[1]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(starts).toEqual([stamp(at(1, 10))]);
  await expect(planning).toContainText("10:00 – 11:00");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(starts).toEqual([stamp(at(1, 10, 30))]);
  await expect(planning).toContainText("10:30 – 11:30");

  await expect(planning).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("ControlOrMeta+d");
  await expect(page.getByTestId("calendar-toast")).toContainText("Event duplicated");
  await expect(planning).toHaveCount(2);
  expect((await files(page)).filter((ics) => ics.includes("SUMMARY:Planning"))).toHaveLength(2);
  // Auch die Kopie im verbundenen Kalender geht mit ⌘Z wieder weg, der erste Termin bleibt; ⇧⌘Z holt sie zurück.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(starts).toEqual([stamp(at(1, 10, 30))]);
  await expect(planning).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await starts()).length).toBe(2);
  await expect(planning).toHaveCount(2);

  // Der Termin mit Wiederholung bleibt stehen: Umschalt+Pfeil zeigt keine Vorschau.
  // Nach dem Duplizieren lädt der Kalender neu: erst wenn die Serie wieder dasteht, zählt „End“ sie mit.
  await expect(screen.locator(".cal-event", { hasText: "Weekly sync" }).first()).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("End");
  await expect(screen.locator(".cal-event[data-selected]", { hasText: "Weekly sync" })).toHaveCount(1);
  await page.keyboard.press("Shift+ArrowDown");
  await expect(strip).not.toContainText("Move to");

  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  await field.fill("Pickup tomorrow 16:00 [30m] /wo");
  await expect(screen.getByTestId("calendar-quick-preview")).toContainText("Work");
  await field.press("Enter");
  await expect(screen.locator(".cal-event", { hasText: "Pickup" })).toHaveCount(1);
  const pickup = (await files(page)).find((ics) => ics.includes("SUMMARY:Pickup"));
  expect(/DTSTART[^:]*:(\S+)/.exec(pickup ?? "")?.[1]).toBe(stamp(at(1, 16)));

  // Mehrere auf einmal, gemischt mit dem Kalender „Based“: alle wandern, die Serie bleibt stehen, ein ⌘Z holt alle zurück.
  await field.fill("Own notes tomorrow 17:00 [30m] /based");
  await field.press("Enter");
  const own = screen.locator(".cal-event", { hasText: "Own notes" });
  await expect(own).toHaveCount(1);
  await field.press("Escape");
  const pickupStart = async () => /DTSTART[^:]*:(\S+)/.exec((await files(page)).find((ics) => ics.includes("SUMMARY:Pickup")) ?? "")?.[1];
  await page.keyboard.press("ControlOrMeta+a");
  const group = screen.getByTestId("calendar-group");
  await expect(group).toContainText("5 events selected");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("calendar-toast")).toContainText("4 events moved. 1 event can’t be moved here.");
  expect(await pickupStart()).toBe(stamp(at(1, 15, 45)));
  await expect(own).toContainText("16:45");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(pickupStart).toBe(stamp(at(1, 16)));
  await expect(own).toContainText("17:00");
  // Löschen nimmt nur den eigenen Termin: im verbundenen Kalender gäbe es keinen Rückweg.
  const before = (await files(page)).length;
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(group).toContainText("5 events selected");
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("calendar-toast")).toContainText("1 event deleted. 4 events in connected or read-only calendars stayed.");
  await expect(own).toHaveCount(0);
  expect(await files(page)).toHaveLength(before);
  await context.close();
});
