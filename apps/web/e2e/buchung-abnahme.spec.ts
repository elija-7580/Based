// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme E3: Buchung und Kalender-Auslöser für Routinen, gegen den echten Based-Server mit nachgestelltem CalDAV
// (apps/server/test/real-stack.ts). Der Buchungslink läuft über das eingeschränkte Tor hinter HTTPS wie im Betrieb
// (`--share`: selbstsigniertes Zertifikat, deshalb `ignoreHTTPSErrors` beim Fremden). Geprüft wird, was beim
// Durchspielen halb war:
// - freie Zeiten stimmen mit dem Kalender überein (ganztägig, über Mitternacht, mehrere Kalender, Zeitzone);
// - der Fremde sieht nur freie Zeiten, auch die der verbundenen Kalender, und keine Titel;
// - zwei gleichzeitig offene Seiten: die zweite Buchung derselben Zeit wird abgelehnt, der gewählte Tag bleibt;
// - löscht der Besitzer den gebuchten Termin, ist die Zeit wieder frei;
// - ohne `BASED_SHARE_URL` sagt der Dialog in einem Satz, was fehlt;
// - eine Routine „Before a calendar event“ startet für einen lokalen Termin und für einen, den ein anderes Programm
//   über CalDAV anlegt, genau einmal – auch ohne geöffneten Kalender und nach dem Neuladen.
// Nichts geht nach außen: alles lauscht auf 127.0.0.1, es wird keine Mail gesendet (geprüft am nachgestellten SMTP).
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

interface Stack { server: string; token: string; caldav: string; control: string; user: string; password: string; share?: string }

const ZONE = "Europe/Vienna";
const MIN = 60_000;
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens/", import.meta.url));
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

async function startStack(web: string, share: boolean): Promise<{ child: ChildProcess; stack: Stack }> {
  const child = fork("test/real-stack.ts", ["--web", web, "--mails", "3", ...(share ? ["--share"] : [])], { cwd: serverDir, execArgv: ["--import", "tsx"] });
  const stack = await new Promise<Stack>((resolve, reject) => {
    child.once("message", (m) => resolve(m as Stack));
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
  return { child, stack };
}

let child: ChildProcess | undefined;
let stack: Stack;

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ baseURL }) => { ({ child, stack } = await startStack(baseURL!, true)); });
test.afterAll(() => { child?.kill(); });

// MARK: Zeiten in einer Zone (der Testlauf selbst kann in jeder Zone laufen)

const parts = (ms: number, zone: string) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(ms).map((p) => [p.type, Number(p.value)])) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
const offset = (ms: number, zone: string) => { const p = parts(ms, zone); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
/** Zeitpunkt einer Uhrzeit am Tag `n` Tage nach heute (in `dayZone` gezählt), gelesen in `zone`. */
function at(n: number, hour: number, minute = 0, zone = ZONE): number {
  const today = parts(Date.now(), ZONE);
  const guess = Date.UTC(today.year, today.month - 1, today.day + n, hour, minute);
  return guess - offset(guess - offset(guess, zone), zone);
}
const ymd = (n: number) => { const p = parts(at(n, 12), ZONE); return `${p.year}${String(p.month).padStart(2, "0")}${String(p.day).padStart(2, "0")}`; };
const clock = (ms: number, zone = ZONE) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(ms);
const dayLabel = (n: number) => new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short" }).format(at(n, 12));

// MARK: Besitzer und Fremder

async function ownerContext(browser: Browser, baseURL: string, browserName: string, options: Parameters<Browser["newContext"]>[0] = {}) {
  return browser.newContext({ baseURL, timezoneId: ZONE, locale: "en-GB", viewport: SIZES[0]!, ...(browserName === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {}), ...options });
}
async function connect(page: Page, to: Stack = stack) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(to.server);
  await page.getByLabel("Token").fill(to.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.keyboard.press("Escape");
}
const api = (page: Page, path: string, data?: unknown, method = "POST") => page.request.fetch(stack.server + path, { method, headers: { Authorization: `Bearer ${stack.token}` }, ...(data === undefined ? {} : { data }) });
const control = async (page: Page, path: string, data: unknown) => expect(((await (await page.request.post(stack.control + path, { data })).json()) as { ok: boolean }).ok, path).toBe(true);
const state = async (page: Page) => (await (await page.request.get(stack.control + "/state")).json()) as { sent: unknown[] };
async function connectCalDav(page: Page) {
  const have = (await (await api(page, "/calendar/v1/accounts", undefined, "GET")).json()) as { accounts: unknown[] };
  if (have.accounts.length) return;
  const added = await api(page, "/calendar/v1/accounts", { server: stack.caldav, user: stack.user, password: stack.password });
  expect(added.ok(), await added.text()).toBe(true);
}
async function openCalendar(page: Page) {
  await page.goto("/#calendar");
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await expect(page.getByTestId("calendar-count")).not.toHaveText("Loading…", { timeout: 30_000 });
}
async function openBooking(page: Page) {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Share availability/ }).click();
  const dialog = page.getByTestId("booking-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}
/** Der Hinweis des Dialogs (Knöpfe tragen eigene, leere Statusfelder). */
const note = (dialog: ReturnType<Page["getByTestId"]>) => dialog.locator("[role=status].t-desc");
async function pick(page: Page, dialog: ReturnType<Page["getByTestId"]>, label: string, option: string) {
  await dialog.getByRole("button", { name: new RegExp(`^${label}:`) }).click();
  await page.getByRole("menuitem", { name: option, exact: true }).click();
}
const guestContext = (browser: Browser, zone: string, options: Parameters<Browser["newContext"]>[0] = {}) =>
  browser.newContext({ timezoneId: zone, locale: "en-US", ignoreHTTPSErrors: true, viewport: SIZES[0]!, ...options });
async function openLink(context: BrowserContext, url: string) {
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.locator("#booking")).toBeVisible({ timeout: 20_000 });
  return page;
}
const times = (page: Page) => page.locator("#times label").allInnerTexts();
async function chooseDay(page: Page, startMs: number, zone: string) {
  await page.locator("#day").selectOption({ label: new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "full" }).format(startMs) });
}
const guestTime = (ms: number, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(ms);
async function book(page: Page, startMs: number, zone: string, name: string, email: string) {
  await chooseDay(page, startMs, zone);
  await page.locator("#times label", { hasText: guestTime(startMs, zone) }).click();
  await page.locator("#name").fill(name);
  await page.locator("#email").fill(email);
  await page.getByRole("button", { name: "Confirm booking" }).click();
}

test("Buchungslink von Anfang bis Ende: freie Zeiten, Fremder bucht, doppelte Buchung, Löschen gibt frei, Widerruf", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(240_000);
  const owner = await ownerContext(browser, baseURL!, browserName);
  const page = await owner.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await connect(page);
  await connectCalDav(page);

  // Die Woche ab heute + 7 Tage: alles liegt in der Zukunft, egal wann der Test läuft.
  // Tag 7: Termin im Kalender „Work“. Tag 8: ganztägig belegt („Private“). Tag 9: ganztägig, aber als frei markiert.
  // Tag 10: Termin eines Anbieters in New Yorker Zeit und ein Termin über Mitternacht im Kalender „Based“.
  const newYork = at(10, 8, 0, "America/New_York");
  await control(page, "/caldav/clear", {});
  await control(page, "/caldav/add", { title: "Workshop with a confidential customer", uid: "e3-workshop", calendar: "work", startMs: at(7, 10), endMs: at(7, 11, 30) });
  await control(page, "/caldav/add", { title: "Day off", uid: "e3-dayoff", calendar: "private", lines: [`DTSTART;VALUE=DATE:${ymd(8)}`, `DTEND;VALUE=DATE:${ymd(9)}`] });
  await control(page, "/caldav/add", { title: "Birthday of Mara", uid: "e3-birthday", calendar: "private", free: true, lines: [`DTSTART;VALUE=DATE:${ymd(9)}`, `DTEND;VALUE=DATE:${ymd(10)}`] });
  await control(page, "/caldav/add", { title: "Call with New York office", uid: "e3-newyork", calendar: "private", lines: [`DTSTART;TZID=America/New_York:${ymd(10)}T080000`, `DTEND;TZID=America/New_York:${ymd(10)}T083000`] });
  await openCalendar(page);
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await page.evaluate((fields) => (globalThis as unknown as { __basedTasks: { runtime: { client: { agents(a: unknown): Promise<unknown> } } } }).__basedTasks.runtime.client.agents({ op: "calendarChange", change: { kind: "create", fields } }),
    { title: "Late shift", allDay: false, startMs: at(10, 22), endMs: at(11, 1), zone: ZONE });

  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByText("Late shift").first()).toBeAttached({ timeout: 30_000 });
  await expect(page.getByText("Workshop with a confidential customer").first()).toBeAttached({ timeout: 30_000 });
  const dialog = await openBooking(page);
  await expect(dialog).toContainText(ZONE);

  // „Copy times“ von 00:00 bis 23:00, auch am Wochenende: genau die Lücken des Kalenders, in der Zone des Besitzers.
  await dialog.getByLabel("Include weekends").check();
  await pick(page, dialog, "From", "00:00");
  await pick(page, dialog, "Until", "23:00");
  await dialog.getByRole("button", { name: "Copy times" }).click();
  const expected = [
    `Available times · 30 min · ${ZONE}`,
    `${dayLabel(7)}  00:00 – 10:00, 11:30 – 23:00`,
    // Tag 8 fehlt: ganztägig belegt.
    `${dayLabel(9)}  00:00 – 23:00`,
    `${dayLabel(10)}  00:00 – ${clock(newYork)}, ${clock(newYork + 30 * MIN)} – 22:00`,
    `${dayLabel(11)}  01:00 – 23:00`,
    `${dayLabel(12)}  00:00 – 23:00`,
    `${dayLabel(13)}  00:00 – 23:00`,
  ].join("\n");
  if (browserName === "chromium") {
    await expect(note(dialog)).toHaveText("Times copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  } else await expect(dialog.locator(".booking-copy").or(note(dialog)).first()).toBeVisible();
  // Kein Titel eines Termins steht im Dialog oder im kopierten Text.
  await expect(dialog).not.toContainText(/Workshop|Day off|Birthday|New York office|Late shift/);

  // Buchungsseite: 30 Minuten, 09–17 Uhr, mehrere Buchungen.
  await pick(page, dialog, "From", "09:00");
  await pick(page, dialog, "Until", "17:00");
  await dialog.getByLabel("Public meeting title").fill("Intro call with Ann");
  await dialog.getByLabel("Close after the first booking").uncheck();
  await dialog.getByRole("button", { name: "Create link" }).click();
  await expect(dialog.getByRole("button", { name: "Copy link" })).toBeVisible({ timeout: 20_000 });
  const url = (await dialog.locator(".booking-copy").innerText()).trim();
  expect(url.startsWith(stack.share + "/share/v1/booking#")).toBe(true);
  await dialog.getByRole("button", { name: "Copy link" }).click();
  if (browserName === "chromium") {
    await expect(note(dialog)).toHaveText("Link copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  }
  await dialog.getByRole("button", { name: "Done" }).click();

  // Zwei Fremde ohne Anmeldung, in New York, beide Seiten gleichzeitig offen.
  const NY = "America/New_York";
  const strangers = await guestContext(browser, NY);
  const first = await openLink(strangers, url);
  const second = await openLink(strangers, url);
  // Das Geheimnis steht nicht mehr in der Adresszeile; die Seite nennt Titel, Dauer und die Zone des Geräts.
  expect(first.url()).toBe(stack.share + "/share/v1/booking");
  await expect(first.locator("#title")).toHaveText("Intro call with Ann");
  await expect(first.locator("#zone")).toHaveText(`30 minutes · Times shown in ${NY}`);
  // Nur freie Zeiten, keine Titel fremder Termine – auch nicht im Quelltext der Seite.
  const html = await first.content();
  for (const title of ["Workshop", "confidential", "Day off", "Birthday", "New York office", "Late shift"]) expect(html).not.toContain(title);
  const slot = at(7, 9);
  await chooseDay(first, slot, NY);
  // Tag 7 in Wien 09:00–17:00 ohne 10:00–11:30: 13 Zeiten, die erste ist 09:00 Wien = 03:00 in New York.
  const offered = await times(first);
  expect(offered).toHaveLength(13);
  expect(offered[0]).toBe(guestTime(slot, NY));
  expect(offered).not.toContain(guestTime(at(7, 10), NY));
  expect(offered).not.toContain(guestTime(at(7, 11), NY));
  // Der ganztägig belegte Tag wird nicht angeboten, der als frei markierte schon.
  const dayOptions = await first.locator("#day option").allInnerTexts();
  const full = (n: number, hour: number) => new Intl.DateTimeFormat("en-US", { timeZone: NY, dateStyle: "full" }).format(at(n, hour));
  expect(dayOptions).not.toContain(full(8, 12));
  expect(dayOptions).toContain(full(9, 12));

  await book(first, slot, NY, "Jonas Weber", "jonas.weber@atelier.test");
  await expect(first.locator("#title")).toHaveText("Booking confirmed");
  await expect(first.locator("#status")).toHaveText(`${full(7, 9)} · ${guestTime(slot, NY)} – ${guestTime(slot + 30 * MIN, NY)}`);
  await expect(first.locator("#download")).toBeVisible();

  // Die zweite, noch offene Seite bucht dieselbe Zeit: abgelehnt mit einem Satz, Tag und Eingaben bleiben, die Zeit ist weg.
  await book(second, slot, NY, "Priya Raman", "priya@studio.test");
  await expect(second.locator("#status")).toHaveText("That time is no longer available. Choose another time.");
  await expect(second.locator("#day")).toHaveValue(full(7, 9));
  await expect(second.locator("#name")).toHaveValue("Priya Raman");
  expect(await times(second)).not.toContain(guestTime(slot, NY));
  expect(await times(second)).toHaveLength(12);

  // Beim Besitzer steht der Termin im Kalender, mit Name und Adresse des Buchenden.
  await page.keyboard.press("l");
  const booked = page.getByText("Intro call with Ann · Jonas Weber (jonas.weber@atelier.test)").first();
  await expect(booked).toBeVisible({ timeout: 30_000 });
  // Es ging keine Mail hinaus (auch keine Bestätigung).
  expect((await state(page)).sent).toEqual([]);

  // Ein anderes Programm legt nach dem Erstellen des Links einen Termin an: beim Buchen abgelehnt, danach nicht mehr angeboten.
  const later = at(7, 16);
  await control(page, "/caldav/add", { title: "Dentist", uid: "e3-later", calendar: "private", startMs: later, endMs: later + 60 * MIN });
  await book(second, later, NY, "Priya Raman", "priya@studio.test");
  await expect(second.locator("#status")).toHaveText("That time is no longer available. Choose another time.");
  expect(await times(second)).not.toContain(guestTime(later, NY));
  expect(await times(second)).not.toContain(guestTime(later + 30 * MIN, NY));
  await expect(second.locator("main")).not.toContainText("Dentist");

  // Der Besitzer löscht den gebuchten Termin: die Zeit ist für den nächsten Fremden wieder frei, die Zählung stimmt.
  await booked.click();
  const event = page.getByTestId("event-dialog");
  await expect(event.getByLabel("Title")).toHaveValue("Intro call with Ann · Jonas Weber (jonas.weber@atelier.test)");
  // … zur gebuchten Zeit in der Zone des Besitzers (der Fremde hat 03:00 in New York gewählt).
  await expect(event.getByLabel("Start", { exact: true })).toHaveValue("09:00");
  await expect(event.getByLabel("End", { exact: true })).toHaveValue("09:30");
  await expect(event.getByLabel("Date", { exact: true })).toHaveValue(ymd(7).replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3"));
  await event.getByRole("button", { name: "Delete event" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete event" }).click();
  // Based-Termine löscht der gemeinsame Hinweis mit „Undo“ (components/PageUndo.tsx), kein eigener des Kalenders.
  await expect(page.getByTestId("trash-toast")).toContainText("Event deleted");
  // (Das Löschen erreicht den Server mit dem nächsten Abgleich; jede Abfrage öffnet den Link neu.)
  await expect.poll(async () => {
    const next = await openLink(strangers, url);
    await chooseDay(next, slot, NY);
    const [earliest] = await times(next);
    await next.close();
    return earliest;
  }, { timeout: 30_000 }).toBe(guestTime(slot, NY));
  const manage = await openBooking(page);
  await manage.locator(".booking-links summary").click();
  await expect(manage.locator(".booking-links")).toContainText("Intro call with Ann");
  await expect(manage.locator(".booking-links")).toContainText("0 booked");

  // Widerruf: der Link öffnet nichts mehr.
  await manage.getByRole("button", { name: "Revoke", exact: true }).click();
  await manage.getByRole("button", { name: "Revoke link" }).click();
  await expect(note(manage)).toHaveText("Access revoked. Confirmed meetings remain on the calendar.");
  const gone = await strangers.newPage();
  await gone.goto(url);
  await expect(gone.locator("#status")).toHaveText("This link is no longer available.");
  await expect(gone.locator("#booking")).toBeHidden();
  expect(errors).toEqual([]);
  await strangers.close();
  await owner.close();
});

test("Der Chat legt einen Buchungslink an, erst nach Freigabe und in der Zeitzone des Geräts", async ({ browser, baseURL, browserName }) => {
  const context = await ownerContext(browser, baseURL!, browserName);
  const page = await context.newPage();
  await connect(page);
  const p = parts(at(3, 12), ZONE);
  const date = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  const links = async () => ((await (await api(page, "/calendar/v1/booking-links", undefined, "GET")).json()) as { links: { id: string; title: string }[] }).links.filter((l) => l.title === "Chat intro");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate((input) => (globalThis as unknown as { __basedChat: { useScript(s: unknown): void } }).__basedChat.useScript([{ tool: "booking_link_create", input }, { text: "Your link is ready." }]),
    { title: "Chat intro", from: date, to: date, dayStart: "20:00", dayEnd: "21:00", weekends: true });
  await page.keyboard.press(process.platform === "darwin" ? "Meta+j" : "Control+j");
  const panel = page.getByTestId("chat-panel");
  await panel.getByLabel("Ask Based").fill("Make a scheduling link");
  await panel.getByLabel("Ask Based").press("Enter");
  const card = panel.getByTestId("tool-card");
  await expect(card).toHaveAttribute("data-status", "waiting");
  await expect(card).toContainText("Create scheduling link");
  expect(await links()).toHaveLength(0);
  const answered = page.waitForResponse((r) => r.url().includes("/calendar/v1/booking-links/tool"));
  await card.getByRole("button", { name: /^Allow/ }).first().click();
  const made = (await (await answered).json()) as { text: string; isError: boolean };
  expect(made.isError, made.text).toBe(false);
  await expect(panel.getByText("Your link is ready.")).toBeVisible();
  expect(await links()).toHaveLength(1);
  const guest = await guestContext(browser, ZONE);
  const visit = await openLink(guest, (JSON.parse(made.text) as { url: string }).url);
  expect((await times(visit)).map((label) => label.replace(/\s/g, " "))).toEqual([expect.stringContaining("8:00"), expect.stringContaining("8:30")]);
  await api(page, "/calendar/v1/booking-links/" + (await links())[0]!.id, undefined, "DELETE");
  await guest.close();
  await context.close();
});

test("Ohne öffentliche Adresse des Servers sagt der Dialog in einem Satz, was fehlt, und kopiert weiter die Zeiten", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(120_000);
  const plain = await startStack(baseURL!, false);
  const owner = await ownerContext(browser, baseURL!, browserName);
  try {
    const page = await owner.newPage();
    // Ohne Server: der nächste Schritt steht da, kein toter Knopf.
    await openCalendar(page);
    let dialog = await openBooking(page);
    await expect(dialog).toContainText("Connect your workspace in Sync & server to create a booking link. You can still copy times as text.");
    await expect(dialog.getByRole("button", { name: "Create link" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Done" }).click();

    await connect(page, plain.stack);
    await openCalendar(page);
    await page.getByRole("button", { name: "Next week" }).click();
    dialog = await openBooking(page);
    const missing = dialog.getByText("To create a booking link, turn on the public share gate on your Based server and set its HTTPS address (BASED_SHARE_URL).");
    await expect(missing).toBeVisible({ timeout: 20_000 });
    // Ein Satz, kein Knopf ins Leere, keine Felder für einen Link, den es nicht geben kann.
    await expect(dialog.getByRole("button", { name: "Create link" })).toHaveCount(0);
    await expect(dialog.getByLabel("Public meeting title")).toHaveCount(0);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Copy times" }).click();
    if (browserName === "chromium") {
      await expect(note(dialog)).toHaveText("Times copied.");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`Available times · 30 min · ${ZONE}`);
    }
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await missing.scrollIntoViewIfNeeded();
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height + 1);
      await expect(dialog.getByRole("button", { name: "Copy times" })).toBeInViewport();
    }
  } finally {
    await owner.close();
    plain.child.kill();
  }
});

const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => unknown> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
interface Fired { status: string; title: string; key: string; detail: string }
/** Läufe von Routinen mit dem Termin, der sie ausgelöst hat. */
const fired = (page: Page, title: string) => page.evaluate((t) => {
  const state = (globalThis as unknown as { __basedTasks: { runtime: { client: { getState(): { agents?: { runs: { data: { status: string; scheduleID?: string; trigger?: { subjectTitle?: string; key?: string; detail?: string } } }[] } } } } } }).__basedTasks.runtime.client.getState();
  return (state.agents?.runs ?? []).filter((r) => r.data.scheduleID && r.data.trigger?.subjectTitle === t)
    .map((r): Fired => ({ status: r.data.status, title: r.data.trigger!.subjectTitle!, key: r.data.trigger!.key ?? "", detail: r.data.trigger!.detail ?? "" }));
}, title);
async function scripted(page: Page) {
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await hook(page, "useAgentScript", [{ text: "Prepared: the notes for this meeting are on one page." }]);
}

test("Routine „Before a calendar event“: ein lokaler Termin und einer aus einem anderen Programm (CalDAV) starten sie genau einmal", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(240_000);
  const persists = browserName !== "webkit";
  const owner = await ownerContext(browser, baseURL!, browserName);
  // Die Uhr der App läuft normal weiter und lässt sich vorstellen (zehn Minuten zwischen zwei Abrufen der Kalender).
  await owner.clock.install();
  const page = await owner.newPage();
  await connect(page);
  await connectCalDav(page);
  await control(page, "/caldav/clear", {});

  // Routine in der Oberfläche anlegen: 15 Minuten vor einem Termin.
  await page.goto("/#team");
  await expect(page.getByTestId("team-screen")).toBeVisible();
  await scripted(page);
  await page.getByTestId("team-tab-routines").click();
  await page.getByRole("button", { name: "New routine" }).click();
  const routine = page.getByRole("form", { name: "New routine" });
  await routine.getByRole("textbox", { name: /^Name/ }).fill("Prepare before meetings");
  await routine.getByTestId("routine-starts").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Before a calendar event", exact: true }).click();
  await expect(routine.getByLabel("Minutes before")).toHaveValue("15");
  await routine.getByLabel("What to do").fill("Find my notes for this meeting and list them on one page.");
  await routine.getByRole("button", { name: "Create routine" }).click();
  await expect(routine).toHaveCount(0);
  const row = page.getByTestId("team-routines").getByRole("list", { name: "Your routines" }).getByRole("listitem", { name: "Prepare before meetings" });
  await expect(row).toContainText("15 minutes before a calendar event");

  // Lokaler Termin im Kalender „Based“ in acht Minuten, über den Dialog angelegt: der Lauf startet von selbst.
  const local = Math.ceil((Date.now() + 8 * MIN) / MIN) * MIN;
  await openCalendar(page);
  await page.keyboard.press("n");
  const event = page.getByTestId("event-dialog");
  await event.getByLabel("Title").fill("Kickoff with Lena");
  await event.getByRole("button", { name: /^Calendar:/ }).click();
  await page.getByRole("menuitem", { name: "Based", exact: true }).click();
  // Kurz vor Mitternacht liegt der Termin schon am nächsten Tag.
  const date = parts(local, ZONE);
  await event.getByLabel("Date", { exact: true }).fill(`${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`);
  await event.getByLabel("Date", { exact: true }).press("Tab");
  await event.getByLabel("Start", { exact: true }).fill(clock(local));
  await event.getByLabel("Start", { exact: true }).press("Tab");
  await event.getByRole("button", { name: "Create" }).click();
  await expect(page.getByTestId("calendar-toast")).toContainText("Event created.");
  // Die App prüft Termine alle 30 Sekunden (tasks/runtime.ts): eine Runde vorstellen statt sie abzuwarten.
  await owner.clock.fastForward(30_000);
  await expect.poll(() => fired(page, "Kickoff with Lena"), { timeout: 60_000 }).toHaveLength(1);
  const [kickoff] = await fired(page, "Kickoff with Lena");
  // Die gemeldete Zeit ist die des Termins in seiner Zone.
  expect(kickoff!.key.endsWith(`:${local}`)).toBe(true);
  expect(kickoff!.detail).toBe(`It starts at ${clock(local)} ${ZONE}, calendar: Based.`);
  await expect.poll(async () => (await fired(page, "Kickoff with Lena"))[0]?.status, { timeout: 30_000 }).toBe("done");

  // Neu laden, auf Home bleiben (der Kalender wird nicht geöffnet): kein zweiter Lauf. WebKit hat im Testprofil kein
  // OPFS: der Workspace liegt dort nur im Speicher, nach dem Neuladen wären die Läufe weg und die Routine finge von
  // vorn an (persist-reload.spec.ts). Dort bleibt die Seite offen, geprüft wird dasselbe ohne Neuladen.
  await page.goto("/#home");
  if (persists) {
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
  }
  await scripted(page);
  await hook(page, "flushRoutines");
  expect(await fired(page, "Kickoff with Lena")).toHaveLength(1);

  // Ein anderes Programm legt über CalDAV einen Termin in 20 Minuten an. Noch außerhalb der 15 Minuten: kein Lauf.
  const remote = Math.ceil((Date.now() + 20 * MIN) / MIN) * MIN;
  await control(page, "/caldav/add", { title: "Call from the phone", uid: "e3-phone", calendar: "work", startMs: remote, endMs: remote + 30 * MIN });
  await hook(page, "flushRoutines");
  expect(await fired(page, "Call from the phone")).toHaveLength(0);
  // Elf Minuten später holt die App die Kalender von selbst neu und meldet den Termin – ohne geöffneten Kalender.
  await owner.clock.fastForward(11 * MIN);
  await expect.poll(() => fired(page, "Call from the phone"), { timeout: 60_000 }).toHaveLength(1);
  const [call] = await fired(page, "Call from the phone");
  expect(call!.key.endsWith(`:${remote}`)).toBe(true);
  expect(call!.detail).toContain(`It starts at ${clock(remote)}`);
  expect(call!.detail).toContain("calendar: Work");
  await expect.poll(async () => (await fired(page, "Call from the phone"))[0]?.status, { timeout: 30_000 }).toBe("done");

  // Neu laden und weitere Prüfungen: es bleibt bei einem Lauf je Termin.
  if (persists) {
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
  }
  await scripted(page);
  await hook(page, "flushRoutines");
  await hook(page, "flushRoutines");
  expect(await fired(page, "Call from the phone")).toHaveLength(1);
  expect(await fired(page, "Kickoff with Lena")).toHaveLength(1);

  // Das andere Programm verschiebt den Termin auf morgen: zur alten Zeit wird er nicht noch einmal gemeldet.
  await control(page, "/caldav/move", { title: "Call from the phone", startMs: remote + 24 * 60 * MIN, endMs: remote + 24 * 60 * MIN + 30 * MIN });
  await owner.clock.fastForward(11 * MIN);
  await hook(page, "flushRoutines");
  expect(await fired(page, "Call from the phone")).toHaveLength(1);

  // Die Routine zeigt ihre Läufe in der Oberfläche.
  await page.goto("/#team");
  await page.getByTestId("team-tab-routines").click();
  await expect(row).toContainText("Last run: done");
  await owner.close();
});

// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-booking-<zustand>-<theme>-<breite>.png.
test("Dialog und Buchungsseite passen in 1280 × 820, 900 × 600 und 1728 × 1000, hell und dunkel", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(240_000);
  const shoot = process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium";
  const owner = await ownerContext(browser, baseURL!, browserName);
  const page = await owner.newPage();
  await connect(page);
  await connectCalDav(page);
  let url = "";
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.reload();
    await openCalendar(page);
    await page.getByRole("button", { name: "Next week" }).click();
    const dialog = await openBooking(page);
    await expect(dialog.getByRole("button", { name: "Create link" })).toBeEnabled({ timeout: 30_000 });
    await dialog.locator(".booking-days summary").first().click();
    const sized = async (name: string, check: () => Promise<void>) => {
      for (const size of SIZES) {
        await page.setViewportSize(size);
        // Das Formular steht in der Spalte neben dem Kalender und rollt darin: die Spalte bleibt im Fenster
        const box = (await page.locator(".cal-side").boundingBox())!;
        expect(box.x, `${name} ${size.width}`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${name} ${size.width}`).toBeLessThanOrEqual(size.width + 1);
        expect(box.y + box.height, `${name} ${size.width}`).toBeLessThanOrEqual(size.height + 1);
        await check();
        if (shoot) await page.screenshot({ path: `${screens}web-booking-${name}-${theme}-${size.width}.png` });
      }
      await page.setViewportSize(SIZES[0]!);
    };
    // Die Liste der Tage bleibt auch im kleinsten Fenster bedienbar (sie fiel dort auf null Höhe zusammen), die Aktionen bleiben sichtbar.
    await sized("times", async () => {
      expect((await dialog.locator(".booking-days").boundingBox())!.height).toBeGreaterThanOrEqual(120);
      await expect(dialog.locator(".booking-grid").getByRole("checkbox").first()).toBeInViewport();
      for (const name of ["Done", "Copy times", "Create link"]) await expect(dialog.getByRole("button", { name })).toBeInViewport();
      // Die Knöpfe schließen die Spalte ab: Darunter schauen keine Zeiten hervor (28.12.2026, Platz für den Hauptagenten).
      const [foot, side] = [(await dialog.locator(".based-dialog-footer").first().boundingBox())!, (await page.locator(".cal-side").boundingBox())!];
      expect(Math.abs(side.y + side.height - foot.y - foot.height)).toBeLessThanOrEqual(1);
    });
    await dialog.getByLabel("Public meeting title").fill("Intro call with Ann");
    await dialog.getByRole("button", { name: "Create link" }).click();
    await expect(dialog.getByRole("button", { name: "Copy link" })).toBeVisible({ timeout: 20_000 });
    url = (await dialog.locator(".booking-copy").innerText()).trim();
    await dialog.locator(".booking-links summary").click();
    await sized("link", async () => {
      await expect(dialog.locator(".booking-copy")).toBeInViewport();
      await expect(dialog.getByRole("button", { name: "Copy link" })).toBeInViewport();
      // Die ganze Adresse ist lesbar, nichts läuft aus dem Dialog.
      const copy = (await dialog.locator(".booking-copy").boundingBox())!, box = (await dialog.boundingBox())!;
      expect(copy.x + copy.width).toBeLessThanOrEqual(box.x + box.width);
    });
    await dialog.getByRole("button", { name: "Done" }).click();
  }
  await page.evaluate(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "light" })));

  // Seite des Fremden: hell und dunkel, Fenster und Telefon. Kein waagrechtes Rollen, Zeiten groß genug zum Tippen.
  for (const colorScheme of ["light", "dark"] as const) {
    for (const viewport of [SIZES[0]!, SIZES[1]!, SIZES[2]!, { width: 390, height: 780 }]) {
      const context = await guestContext(browser, "America/New_York", { colorScheme, viewport });
      const guest = await openLink(context, url);
      expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const small = await guest.locator("#times label, #submit, #day").evaluateAll((all) => all.filter((el) => el.getBoundingClientRect().height < 44).length);
      expect(small).toBe(0);
      // Das Zeichen ist auf dunklem Grund hell (es war dunkel auf dunkel).
      const mark = await guest.locator("header svg path").evaluateAll((parts) => parts.flatMap((el) => {
        const { fill, stroke } = getComputedStyle(el);
        return [fill, stroke].filter((paint) => paint !== "none");
      }));
      // B, zwei Beine, zwei Schuhe: alles in derselben Tinte
      expect(mark.length).toBeGreaterThanOrEqual(5);
      expect([...new Set(mark)]).toEqual([colorScheme === "dark" ? "rgb(246, 246, 239)" : "rgb(38, 38, 34)"]);
      if (shoot) await guest.screenshot({ path: `${screens}web-booking-page-${colorScheme}-${viewport.width}.png`, fullPage: true });
      await context.close();
    }
  }
  await owner.close();
});
