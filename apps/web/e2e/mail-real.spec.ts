// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme D1–D3, E2: Mail und Kalender gegen den echten Based-Server mit nachgestelltem IMAP, SMTP und CalDAV
// (apps/server/test/real-stack.ts) – keine Attrappe der Schnittstelle. Geprüft wird, was beim Durchspielen kaputt war:
// Tasten nach einem Klick in die Leiste oder den Kopf, der Antwortentwurf über ein Neuladen, die Zahl der Ungelesenen,
// die Meldung bei vollem Postfach des Empfängers und eine Terminänderung, die inzwischen woanders geändert wurde.
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

interface Stack { server: string; token: string; imap: number; smtp: number; caldav: string; control: string; user: string; password: string }

let child: ChildProcess | undefined;
let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ baseURL }) => {
  child = fork("test/real-stack.ts", ["--web", baseURL!, "--mails", "80"], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
  });
  stack = await new Promise<Stack>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Stack));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
});
test.afterAll(() => { child?.kill(); });

const api = (page: Page, path: string, data: unknown) => page.request.post(stack.server + path, { headers: { Authorization: `Bearer ${stack.token}` }, data });
const control = (page: Page, path: string, data: unknown) => page.request.post(stack.control + path, { data });
const state = async (page: Page) => (await (await page.request.get(stack.control + "/state")).json()) as { sent: { to: string[]; subject: string }[]; caldav: { path: string; ics: string }[] };

const delivery = async (page: Page) => JSON.stringify(await (await page.request.get(stack.server + "/mail/v1/delivery", { headers: { Authorization: `Bearer ${stack.token}` } })).json());
/** Eine Mail wartet zehn Sekunden auf „Undo“: erst wenn sie am Server wartet, dessen Uhr darüber hinaus vorstellen. */
async function undoTimeOver(page: Page) {
  await expect.poll(() => delivery(page), { timeout: 15_000 }).toContain('"queued"');
  await control(page, "/mail-clock", { advanceMs: 10_000 });
}

async function connect(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(stack.server);
  await page.getByLabel("Token").fill(stack.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.keyboard.press("Escape");
}

const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName ?? "");

test("Mail mit Tasten gegen echten IMAP/SMTP: Leiste und Kopf fangen keine Tasten, Entwurf übersteht Neuladen, volles Postfach steht da", async ({ page }) => {
  test.setTimeout(150_000);
  await connect(page);
  const added = await api(page, "/mail/v1/accounts", {
    email: stack.user, password: stack.password,
    imap: { host: "127.0.0.1", port: stack.imap, secure: true }, smtp: { host: "127.0.0.1", port: stack.smtp, secure: true },
  });
  expect(added.ok(), await added.text()).toBe(true);
  await page.goto("/#mail");
  const rows = page.getByTestId("mail-row");
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });

  // Kopf und Leiste nennen dieselbe Zahl Ungelesener – auch wenn erst 50 Zeilen geladen sind.
  const count = page.getByTestId("mail-unread-count");
  await expect(count).toBeVisible();
  // Der erste Abgleich kann noch laufen: Dann wachsen beide Zahlen, bis alles da ist.
  await expect(async () => {
    const unread = /\d+/.exec(await count.innerText())![0];
    expect(/\d+/.exec(await page.getByTestId("mail-view-inbox").innerText())?.[0]).toBe(unread);
  }).toPass({ timeout: 20_000 });

  // Klick auf den Ordner lässt den Fokus in der Leiste: j holt ihn auf die Zeile, Enter öffnet (vorher drückte Enter den Ordner).
  await page.getByTestId("mail-view-inbox").click();
  // Der Klick lädt die Liste neu; solange sie leer ist, hat j keine Zeile, auf die es gehen könnte (WebKit in der
  // CI war hier langsamer als der Tastendruck). Erst wenn die Zeilen wieder dastehen, gilt die Taste.
  await expect(page.getByTestId("mail-list-loading")).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  expect(await focused(page)).toBe("mail-view-inbox");
  await page.keyboard.press("j");
  await expect.poll(() => focused(page)).toBe("mail-row");
  await page.keyboard.press("k");
  const subject = (await rows.first().innerText()).includes("Offsite planning") ? "Offsite planning" : undefined;
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-pane", "thread");
  const thread = new URL(page.url()).hash;

  // Antwort anfangen, Schreibfeld schließen, neu laden: der Text steht wieder da.
  await page.keyboard.press("r");
  const composer = page.getByTestId("mail-composer");
  await expect(composer).toBeVisible();
  await page.keyboard.type("Sounds good, see you there.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Continue reply" })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  if (new URL(page.url()).hash !== thread) await page.goto("/" + thread);
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-pane", "thread", { timeout: 30_000 });
  // Die angefangene Antwort liegt auf dem Gerät (mail/draftKeeper.ts) und wartet an der Unterhaltung.
  const again = page.getByRole("button", { name: "Continue reply" });
  await expect(again).toBeVisible({ timeout: 15_000 });
  await again.click();
  await expect(composer.locator("textarea").first()).toHaveValue(/Sounds good, see you there\./, { timeout: 15_000 });

  // ⌘Enter sendet auch, wenn der Fokus auf einem Knopf des Schreibfelds steht – ohne dessen Menü zu öffnen.
  await composer.getByRole("button", { name: /Delivery|Send in|Send now/ }).first().focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByTestId("mail-toast")).toBeVisible();
  await expect(page.locator("[role=menu]:visible")).toHaveCount(0);
  await expect(composer).toBeHidden();
  await undoTimeOver(page);
  await expect.poll(async () => (await state(page)).sent.some((m) => /^Re: /.test(m.subject)), { timeout: 30_000 }).toBe(true);
  expect(subject === undefined || (await state(page)).sent.some((m) => m.subject === "Re: Offsite planning")).toBe(true);

  // Zurück in die Liste; Fokus auf dem Knopf im Kopf: die Listen-Tasten gelten weiter und holen den Fokus zurück.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-pane", "list");
  await page.locator(".area-action-main button").first().focus();
  await page.keyboard.press("j");
  await expect.poll(() => focused(page)).toBe("mail-row");

  // „N“ steht am Knopf „Compose“ und gilt auch auf einer Zeile.
  await page.keyboard.press("n");
  const dialog = page.locator(".mail-fill");
  await expect(dialog.getByTestId("mail-composer")).toBeVisible();
  await dialog.getByRole("combobox", { name: "To", exact: true }).fill("full@northwind.test");
  await dialog.getByLabel("Subject").fill("Does this reach you?");
  await dialog.locator("textarea").first().fill("Your mailbox seems to be full.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();
  await undoTimeOver(page);
  // Der Empfänger nimmt nichts mehr an (552): „nicht gesendet“ mit Grund, nicht „Zustellung ungewiss“.
  const reason = "The mailbox of full@northwind.test is full, so the message was not accepted. Nothing was sent.";
  await expect.poll(() => delivery(page), { timeout: 40_000 }).toContain(reason);
  expect((await state(page)).sent.some((m) => m.subject === "Does this reach you?")).toBe(false);
});

test("Kalender gegen echten CalDAV: eine Änderung überschreibt nicht, was inzwischen woanders geändert wurde", async ({ page }) => {
  test.setTimeout(120_000);
  await connect(page);
  const added = await api(page, "/calendar/v1/accounts", { server: stack.caldav, user: stack.user, password: stack.password });
  expect(added.ok(), await added.text()).toBe(true);
  const now = new Date();
  const local = (h: number) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00`;
  const made = await api(page, "/calendar/v1/tool", { name: "calendar_create_event", input: { title: "Conflict check", start: new Date(local(12)).toISOString().replace(".000Z", "+00:00"), calendar: "Work" } });
  expect(JSON.stringify(await made.json())).toContain("Created");

  await page.goto("/#calendar");
  const event = page.getByText("Conflict check").first();
  await expect(event).toBeVisible({ timeout: 30_000 });
  await event.click();
  const dialog = page.getByTestId("event-dialog");
  await expect(dialog.getByLabel("Title")).toHaveValue("Conflict check");

  // Inzwischen ändert jemand den Termin in einem anderen Programm.
  expect((await (await control(page, "/caldav/edit", { title: "Conflict check", to: "Conflict check (moved by Tom)" })).json()).ok).toBe(true);
  await dialog.getByLabel("Location").fill("Room 9");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toContainText("This event was changed in another app since it was opened. Nothing was saved.");
  const file = (await state(page)).caldav.find((f) => f.ics.includes("Conflict check"))!;
  expect(file.ics).toContain("SUMMARY:Conflict check (moved by Tom)");
  expect(file.ics).not.toContain("Room 9");

  // Nach dem Schließen steht die neue Fassung im Kalender; erneut geöffnet lässt sie sich ändern.
  await dialog.getByRole("button", { name: /Cancel|Close/ }).first().click();
  const discard = page.getByRole("alertdialog").getByRole("button", { name: /Discard/ });
  if (await discard.isVisible().catch(() => false)) await discard.click();
  await expect(page.getByText("Conflict check (moved by Tom)").first()).toBeVisible({ timeout: 15_000 });
  await page.getByText("Conflict check (moved by Tom)").first().click();
  await page.getByTestId("event-dialog").getByLabel("Location").fill("Room 9");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByTestId("calendar-toast")).toContainText("Event updated.");
  await expect.poll(async () => (await state(page)).caldav.find((f) => f.ics.includes("Conflict check"))!.ics).toContain("LOCATION:Room 9");
});

test("Ohne rollende Woche beginnt die Wochenansicht am eingestellten Wochenbeginn", async ({ page }) => {
  // Mittwoch, 23. 12. 2026, Wochenbeginn Montag. Die rollende Woche bleibt Vorgabe (Elijá, 22.12.: „Der Kalender passt schon“);
  // wer sie abschaltet, bekommt Mo–So.
  await page.clock.setFixedTime(new Date(2026, 11, 23, 10, 0, 0));
  await page.addInitScript(() => { localStorage.setItem("based.weekStart", "1"); if (!localStorage.getItem("based.calendar.rolling")) localStorage.setItem("based.calendar.rolling", "false"); });
  await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByLabel("Calendar view").getByText("Week", { exact: true }).click();
  const days = page.locator(".cal-hours");
  await expect(days).toHaveCount(7);
  // Das Etikett ist en-GB mit Wochentag, Tag, Monat, Jahr (CalendarGrid: longDate). Das Komma nach dem Wochentag hängt
  // von den Sprachdaten des Browsers ab: Chromium schreibt „Monday, 21 December 2026“, WebKit „Monday 21 December 2026“.
  await expect(days.first()).toHaveAttribute("aria-label", /^Monday,? 21 December 2026$/);
  await expect(days.last()).toHaveAttribute("aria-label", /^Sunday,? 27 December 2026$/);
  // Mit rollender Woche (Vorgabe) beginnt die Ansicht am heutigen Tag.
  await page.evaluate(() => localStorage.setItem("based.calendar.rolling", "true"));
  await page.reload();
  await page.getByLabel("Calendar view").getByText("Week", { exact: true }).click();
  await expect(days.first()).toHaveAttribute("aria-label", /^Wednesday,? 23 December 2026$/);
});
