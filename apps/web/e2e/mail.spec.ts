// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";

// Bereich „Mail“ (Elija 11.12.2026): Posteingang lesen, Unterhaltung öffnen, antworten, archivieren – mit Maus und
// Tastatur. Ohne Server: die Attrappe aus mail-fake.ts hängt als `__based.mailApi` in der Seite. Fotos
// (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-mail-<zustand>-<theme>-<breite>.png.

type Theme = "light" | "dark";
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;
const MOD = "ControlOrMeta";

async function start(page: Page, opts: MailFakeOptions | undefined, o: { theme?: Theme; hash?: string } = {}) {
  // try: das Skript läuft auch im abgeschotteten Rahmen einer HTML-Mail, dort gibt es kein localStorage.
  if (o.theme) await page.addInitScript((t) => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* Rahmen */ } }, o.theme);
  if (opts) await page.addInitScript(installMailFake, opts);
  // Bilder des Newsletters: nie ins Netz, die Attrappe antwortet.
  await page.route(/weeklybrief\.example/, (r) => r.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64") }));
  await page.goto("/" + (o.hash ?? "#mail"));
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Zugriff auf die Steuerung der Attrappe in der Seite. */
const control = <T, A>(page: Page, f: (a: { c: MailFakeControl; arg: A }) => T, arg: A) =>
  page.evaluate(({ src, arg: a }) => (new Function("x", `return (${src})(x)`) as (x: unknown) => unknown)({ c: (globalThis as unknown as { __mailFake: unknown }).__mailFake, arg: a }), { src: f.toString(), arg }) as Promise<T>;

const screen = (page: Page) => page.getByTestId("mail-screen");
const rows = (page: Page) => page.getByTestId("mail-row");
const row = (page: Page, text: string) => rows(page).filter({ hasText: text }).first();
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const focusedThread = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.thread);
const calls = (page: Page, method: string) => control(page, ({ c, arg }) => c.calls.filter((x) => x.method === arg).map((x) => x.args), method);

/** Fehler in der Konsole sammeln; am Ende des Tests muss die Liste leer sein. */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}

test("Mail: Konto verbinden, lesen, antworten, archivieren und zurücknehmen", async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 0 });

  // Leer: ein Satz und der nächste Schritt
  await expect(screen(page)).toHaveAttribute("data-state", "no-account");
  await expect(page.getByRole("heading", { name: "No mail account yet" })).toBeVisible();
  await page.getByRole("button", { name: "Add account" }).click();
  const dialog = page.getByTestId("mail-account-dialog");
  await expect(dialog).toBeVisible();
  const email = dialog.getByLabel("Email address");
  await expect(email).toBeFocused();
  // Erst die Adresse: ohne sie geht es nicht weiter, und das Passwort ist noch nicht zu sehen
  await page.keyboard.press("Enter");
  await expect(dialog.getByTestId("mail-account-form").getByText("Enter your email address.")).toBeVisible();
  await expect(dialog.getByLabel(/password/i)).toHaveCount(0);
  await email.fill("ann@gmail.com");
  await page.keyboard.press("Enter");
  // Gmail ist bekannt: Hinweis aufs App-Passwort mit Link, Serverdaten gesetzt und zugeklappt
  const note = page.getByTestId("mail-preset-note");
  await expect(note).toContainText("app password");
  await expect(note.getByRole("link", { name: /app password/i })).toHaveAttribute("href", /^https:\/\/myaccount\.google\.com\//);
  await expect(note.getByRole("link")).toHaveAttribute("target", "_blank");
  await expect(page.getByTestId("mail-server-settings")).toHaveCount(0);
  await expect(dialog.getByText("imap.gmail.com")).toBeVisible();
  const password = dialog.getByLabel("App password");
  await expect(password).toBeFocused();
  // Falsches Passwort: der Grund steht am Feld, der Dialog bleibt offen
  await password.fill("wrong");
  await dialog.getByRole("button", { name: "Connect" }).click();
  await expect(dialog.getByTestId("mail-account-form").getByText("The password was rejected. Gmail needs an app password.")).toBeVisible();
  await expect(password).toHaveAttribute("aria-invalid", "true");
  await password.fill("abcd efgh ijkl mnop");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  expect((await calls(page, "addAccount")).at(-1)).toMatchObject([{ email: "ann@gmail.com", imap: { host: "imap.gmail.com", port: 993, secure: true }, smtp: { host: "smtp.gmail.com" } }]);

  // Liste: die ungelesene Mail oben, mit Punkt und Anhang
  await expect(screen(page)).toHaveAttribute("data-state", "ready");
  const first = rows(page).first();
  await expect(first).toContainText("Lena Hoffmann");
  await expect(first).toContainText("Quarterly numbers are in");
  await expect(first).toHaveAttribute("data-unread", "");
  await expect(first.locator("[data-glyph=attachment]")).toBeVisible();
  await expect(row(page, "Contract draft v3").locator("[data-glyph=flag]")).toBeVisible();
  await expect(page.getByTestId("mail-unread-count")).toHaveText("1 unread");
  await expect(page.getByTestId("mail-view-inbox")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("mail-view-inbox")).toContainText("1");
  await expect(page.getByTestId("mail-reader-empty")).toBeVisible();

  // Öffnen: rechts daneben, gilt damit als gelesen
  await first.click();
  const reader = page.getByTestId("mail-reader");
  await expect(reader.getByRole("heading", { name: "Quarterly numbers are in" })).toBeVisible();
  await expect(reader.getByTestId("mail-text")).toContainText("the Q4 numbers are attached");
  await expect(first).not.toHaveAttribute("data-unread", "");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("mail-unread-count")).toHaveCount(0);
  await expect.poll(async () => (await calls(page, "setFlags")).length).toBe(1);
  expect((await calls(page, "setFlags"))[0]).toMatchObject([[expect.any(String)], { unread: false }]);
  // Link im Text öffnet ein neues Fenster, Anhänge laden als Datei
  await expect(reader.getByRole("link", { name: "https://northwind.example/reports/q4" })).toHaveAttribute("target", "_blank");
  const download = page.waitForEvent("download");
  await reader.getByRole("button", { name: "Download Q4-report.pdf, 482 KB" }).click();
  expect((await download).suggestedFilename()).toBe("Q4-report.pdf");

  // Antworten: vorbelegt, Einfügemarke über dem Zitat, ⌘↵ sendet
  await reader.getByRole("button", { name: "Reply", exact: true }).click();
  const composer = page.getByTestId("mail-composer");
  await expect(composer.getByLabel("To")).toHaveValue("Lena Hoffmann <lena@northwind.example>");
  await expect(composer.getByLabel("Subject")).toHaveValue("Re: Quarterly numbers are in");
  const body = composer.getByLabel("Message");
  await expect(body).toBeFocused();
  await page.keyboard.type("Thanks, Lena – page 3 looks right.");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(page.getByTestId("mail-toast")).toHaveText("Sent");
  await expect(composer).toHaveCount(0);
  const sent = await control(page, ({ c }) => c.sent as { to: { address: string }[]; subject: string; text: string; replyTo?: string; accountId: string }[], null);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ accountId: "work", to: [{ name: "Lena Hoffmann", address: "lena@northwind.example" }], subject: "Re: Quarterly numbers are in" });
  expect(sent[0]!.text.startsWith("Thanks, Lena – page 3 looks right.\n")).toBe(true);
  expect(sent[0]!.text).toContain("> the Q4 numbers are attached.");
  expect(sent[0]!.replyTo).toBeTruthy();

  // Archivieren: sofort weg, die nächste rückt nach; Undo holt sie zurück
  const before = await rows(page).count();
  await page.getByTestId("mail-archive").click();
  await expect(row(page, "Quarterly numbers are in")).toHaveCount(0);
  await expect(page.getByTestId("mail-toast")).toContainText("Archived");
  await expect(reader.getByRole("heading", { name: "Contract draft v3" })).toBeVisible();
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Quarterly numbers are in")).toBeVisible();
  await expect(page.getByTestId("mail-toast")).toHaveText("Moved back");
  expect(await rows(page).count()).toBe(before);
  expect((await calls(page, "move")).map((a) => a[1])).toEqual(["archive", "inbox"]);
  expect(errors).toEqual([]);
});

test("Mail mit der Tastatur: j/k, Enter, u, e, ⌘Z, /, Esc – der Fokus bleibt auf der Zeile", async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  const ids = await rows(page).evaluateAll((els) => els.slice(0, 4).map((e) => (e as HTMLElement).dataset.thread!));

  // j und k bewegen den Zeiger, ohne zu öffnen
  await page.keyboard.press("j");
  await expect.poll(() => focusedThread(page)).toBe(ids[0]);
  await page.keyboard.press("j");
  await expect.poll(() => focusedThread(page)).toBe(ids[1]);
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => focusedThread(page)).toBe(ids[2]);
  await page.keyboard.press("k");
  await expect.poll(() => focusedThread(page)).toBe(ids[1]);
  await page.keyboard.press("k");
  await expect.poll(() => focusedThread(page)).toBe(ids[0]);
  await expect(page.getByTestId("mail-reader-empty")).toBeVisible();
  // genau ein Fokusrahmen: die Zeile
  expect(await page.evaluate(() => [...document.querySelectorAll(":focus-visible")].length)).toBe(1);

  // u: gelesen / ungelesen, ohne zu öffnen
  await expect(rows(page).first()).toHaveAttribute("data-unread", "");
  await page.keyboard.press("u");
  await expect(rows(page).first()).not.toHaveAttribute("data-unread", "");
  await page.keyboard.press("u");
  await expect(rows(page).first()).toHaveAttribute("data-unread", "");
  // s: markieren
  await page.keyboard.press("s");
  await expect(rows(page).first().locator("[data-glyph=flag]")).toBeVisible();
  await page.keyboard.press("s");
  await expect(rows(page).first().locator("[data-glyph=flag]")).toHaveCount(0);

  // Enter öffnet; mit offener Unterhaltung blättern j/k durch die Unterhaltungen
  await page.keyboard.press("Enter");
  const reader = page.getByTestId("mail-reader");
  await expect(reader.getByRole("heading", { name: "Quarterly numbers are in" })).toBeVisible();
  expect(await focusedThread(page)).toBe(ids[0]);
  await page.keyboard.press("j");
  await expect(reader.getByRole("heading", { name: "Contract draft v3" })).toBeVisible();
  expect(await focusedThread(page)).toBe(ids[1]);

  // e archiviert die offene, die nächste rückt nach und hat den Fokus; ⌘Z nimmt es zurück
  await page.keyboard.press("e");
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  await expect(reader.getByRole("heading", { name: "Offsite planning" })).toBeVisible();
  await expect.poll(() => focusedThread(page)).toBe(ids[2]);
  await page.keyboard.press(`${MOD}+z`);
  await expect(row(page, "Contract draft v3")).toBeVisible();

  // r öffnet die Antwort, Esc schließt sie (der Text bliebe erhalten), Esc noch einmal schließt die Unterhaltung
  await page.keyboard.press("r");
  await expect(page.getByTestId("mail-composer").getByLabel("Message")).toBeFocused();
  await page.keyboard.type("Half a thought");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mail-composer")).toHaveCount(0);
  await expect(reader.getByRole("button", { name: "Continue reply" })).toBeFocused();
  await page.keyboard.press("r");
  await expect(page.getByTestId("mail-composer").getByLabel("Message")).toHaveValue(/^Half a thought/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mail-reader-empty")).toBeVisible();
  await expect.poll(() => focusedThread(page)).toBe(ids[2]);

  // # legt in den Papierkorb
  await page.keyboard.press("#");
  await expect(page.getByTestId("mail-toast")).toContainText("Moved to Trash");
  await expect(row(page, "Offsite planning")).toHaveCount(0);
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Offsite planning")).toBeVisible();

  // / springt in die Suche; Esc zurück in die Liste
  await page.keyboard.press("/");
  const search = page.getByRole("searchbox", { name: "Search mail" });
  await expect(search).toBeFocused();
  await page.keyboard.type("contract");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Contract draft v3");
  // Buchstaben im Suchfeld sind Text, keine Kürzel
  await expect(page.getByTestId("mail-toast")).not.toContainText("Archived");
  await search.fill("no such mail anywhere");
  await expect(page.getByTestId("mail-list-empty")).toContainText("No matches");
  await search.fill("");
  await expect(rows(page).nth(5)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(() => focusedThread(page)).toBeTruthy();

  // c: neue Mail als Dialog; Esc ohne Text schließt einfach
  await page.keyboard.press("c");
  await expect(page.getByTestId("mail-compose-dialog")).toBeVisible();
  await expect(page.getByTestId("mail-compose-dialog").getByLabel("To")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mail-compose-dialog")).toBeHidden();
  expect(errors).toEqual([]);
});

test("Mail: Filter, Konten, weitere Ordner, neue Mail vom Server, Blättern", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2, extra: 40 });
  await expect(rows(page).first()).toBeVisible();
  const side = page.getByTestId("mail-sidebar");
  // zwei Konten: „All inboxes“ und je Konto eine Zeile, Ungelesene als Zahl
  await expect(page.getByTestId("mail-account-all")).toHaveAttribute("aria-selected", "true");
  await expect(side.getByRole("option", { name: /^Work/ })).toBeVisible();
  await expect(side.getByRole("option", { name: /^Private/ })).toBeVisible();

  // Unread: nur die ungelesene; leer, sobald sie gelesen ist
  await page.getByTestId("mail-filter").getByText("Unread").click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByTestId("mail-filter").getByText("All", { exact: true }).click();
  await expect(rows(page).nth(3)).toBeVisible();

  // Blättern: am Ende der Liste lädt sie nach (80 Unterhaltungen, 50 je Seite), nur sichtbare Zeilen stehen im DOM
  expect(await rows(page).count()).toBeLessThan(40);
  await page.locator(".mail-rows").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect.poll(async () => (await calls(page, "threads")).filter((a) => (a[0] as { before?: number }).before !== undefined).length).toBeGreaterThan(0);
  await expect.poll(() => page.locator(".mail-rows > div").evaluate((el) => (el as HTMLElement).offsetHeight / 80)).toBeGreaterThan(70);
  await page.locator(".mail-rows").evaluate((el) => { el.scrollTop = 0; });

  // Ein Konto wählen: nur dessen Mails; „More“ zeigt seine übrigen Ordner
  await side.getByRole("option", { name: /^Private/ }).click();
  await expect(row(page, "The Weekly Brief")).toBeVisible();
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  await expect(page.getByTestId("mail-more-folders")).toHaveCount(0);
  await side.getByRole("button", { name: "Show other folders" }).click();
  await page.getByTestId("mail-more-folders").getByRole("option", { name: /^Newsletters/ }).click();
  await expect(page.getByTestId("mail-list").getByRole("heading", { name: "Newsletters" })).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("New notebooks are here");
  // Pfeiltasten wandern durch die Ordnerspalte
  await page.getByTestId("mail-view-inbox").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("mail-view-flagged")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByTestId("mail-list-empty")).toContainText("Nothing in Flagged");
  await page.getByTestId("mail-account-all").click();
  await page.getByTestId("mail-view-flagged").click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByTestId("mail-view-archive").click();
  await expect(rows(page).first()).toContainText("Old invoice");
  await page.getByTestId("mail-view-inbox").click();
  await expect(row(page, "Quarterly numbers are in")).toBeVisible();

  // Neue Mail kommt von selbst (Long-Poll), ohne Neuladen
  await control(page, ({ c }) => c.receive("Just arrived while you watched"), null);
  await expect(rows(page).first()).toContainText("Just arrived while you watched");
  await expect(page.getByTestId("mail-unread-count")).toHaveText("2 unread");
  await expect(page.getByTestId("mail-account-all")).toContainText("2");

  // Konto bearbeiten: dasselbe Formular, Passwort leer lassen
  await side.getByRole("option", { name: /^Work/ }).click();
  await side.getByRole("button", { name: "Account settings" }).click();
  const dialog = page.getByTestId("mail-account-dialog");
  await expect(dialog.getByRole("heading", { name: "Edit Work" })).toBeVisible();
  await expect(dialog.getByLabel("Email address")).toBeDisabled();
  await expect(dialog.getByText("Leave empty to keep the current password.")).toBeVisible();
  await dialog.getByLabel("Your name").fill("Ann L.");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  expect((await calls(page, "updateAccount")).at(-1)).toMatchObject(["work", { senderName: "Ann L." }]);
  expect((await calls(page, "updateAccount")).at(-1)![1]).not.toHaveProperty("password");
});

test("Mail: HTML nur im abgeschotteten Rahmen, Bilder erst nach Erlaubnis, Zitate zugeklappt", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("weeklybrief")) requests.push(r.url()); });
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });

  // Lange Unterhaltung: frühere Nachrichten einzeilig, die letzte offen, das Zitat hinter einem Knopf
  await row(page, "Offsite planning").click();
  const reader = page.getByTestId("mail-reader");
  const messages = reader.getByTestId("mail-message");
  await expect(messages).toHaveCount(6);
  await expect(reader.locator("[data-testid=mail-message][data-open=false]")).toHaveCount(5);
  const last = messages.last();
  await expect(last).toHaveAttribute("data-open", "true");
  await expect(last.getByTestId("mail-text")).toContainText("who brings the whiteboard markers");
  await expect(last.getByTestId("mail-text")).not.toContainText("Yes, a big one");
  await expect(last.getByTestId("mail-quote")).toHaveCount(0);
  await last.getByRole("button", { name: "Show quoted text" }).click();
  await expect(last.getByTestId("mail-quote")).toContainText("Yes, a big one. I will send the room plan tomorrow.");
  // Eingeklappte Zeilen sind gleich hoch und öffnen per Klick oder Knopf
  const heights = await reader.locator("[data-testid=mail-message][data-open=false]").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
  await messages.first().getByRole("button", { name: "Show the message from Mara Lindqvist" }).click();
  await expect(messages.first()).toHaveAttribute("data-open", "true");
  await expect(messages.first().getByTestId("mail-text")).toContainText("I booked the house by the lake");
  // Empfänger zusammengefasst, „Details“ zeigt alle
  await expect(messages.first().locator(".mail-message-recipients")).toHaveText("to Tomás Ortega, Lena Hoffmann and 1 more");
  await messages.first().getByRole("button", { name: "Details" }).click();
  await expect(messages.first().getByTestId("mail-message-details")).toContainText("ann@work.example");

  // Newsletter: der Text gäbe ihn schlecht wieder, also der abgeschottete Rahmen – ohne Skripte, ohne Netz
  await row(page, "The Weekly Brief").click();
  const frame = reader.getByTestId("mail-frame");
  await expect(frame).toBeVisible();
  expect(await frame.getAttribute("sandbox")).toBe("allow-popups allow-popups-to-escape-sandbox");
  const doc = (await frame.getAttribute("srcdoc"))!;
  expect(doc).toContain("content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\"");
  expect(doc).toContain("<base target=\"_blank\">");
  await expect(page.frameLocator("[data-testid=mail-frame]").getByRole("heading", { name: "Five ideas for calmer mornings" })).toBeVisible();
  // Ein Newsletter mit 560 px fester Breite passt in die schmalere Lesefläche, ohne seitlich zu rollen
  expect(await page.frameLocator("[data-testid=mail-frame]").locator("html").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  const banner = reader.getByTestId("mail-images-banner");
  await expect(banner).toContainText("Images are hidden to protect your privacy.");
  await page.waitForTimeout(300);
  expect(requests).toEqual([]);
  // „Load images“: nur für diese Nachricht, nur https
  await banner.getByRole("button", { name: "Load images" }).click();
  await expect(banner).toHaveCount(0);
  expect(await frame.getAttribute("srcdoc")).toContain("img-src data: https:;");
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  // Umschalten auf reinen Text und zurück
  await reader.getByRole("button", { name: "Show plain text" }).click();
  await expect(reader.getByTestId("mail-text")).toContainText("View in browser");
  await expect(reader.getByTestId("mail-frame")).toHaveCount(0);
  await reader.getByRole("button", { name: "Show original formatting" }).click();
  await expect(reader.getByTestId("mail-frame")).toBeVisible();
  // Eine gewöhnliche Mail zeigt Text und bietet keine Umschaltung an
  await row(page, "Contract draft v3").click();
  await expect(reader.getByTestId("mail-text")).toContainText("Clause 7");
  await expect(reader.getByRole("button", { name: /original formatting|plain text/ })).toHaveCount(0);
});

test("Mail schreiben: Prüfung der Adressen, Fehler behält den Text, Schließen fragt nur mit Text", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  await page.getByTestId("mail-list").getByRole("button", { name: "Compose" }).click();
  const dialog = page.getByTestId("mail-compose-dialog");
  const to = dialog.getByLabel("To");
  await expect(to).toBeFocused();
  // zwei Konten: Absender wählbar
  await expect(page.getByTestId("mail-composer-from")).toContainText("From: ann@work.example");
  // ohne Empfänger und mit kaputter Adresse: Grund am Feld, nichts gesendet
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(dialog.getByTestId("mail-composer").getByText("Add at least one recipient.")).toBeVisible();
  await to.fill("lena@northwind.example, not an address");
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(dialog.getByTestId("mail-composer").getByText("Not an email address: not an address")).toBeVisible();
  expect(await control(page, ({ c }) => c.sent.length, null)).toBe(0);
  await to.fill("Lena Hoffmann <lena@northwind.example>");
  await dialog.getByRole("button", { name: "Add Cc/Bcc" }).click();
  await dialog.getByLabel("Cc", { exact: true }).fill("tomas@northwind.example");
  await dialog.getByLabel("Subject").fill("Dinner on the first evening");
  await dialog.getByLabel("Message").fill("Shall we cook together?\n\nAnn");

  // Schließen mit Text fragt nach; „Cancel“ führt zurück in die Mail
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Discard this message?");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog.getByLabel("Message")).toHaveValue("Shall we cook together?\n\nAnn");

  // Senden scheitert: Meldung am Formular, alles bleibt stehen
  await control(page, ({ c }) => { c.fail.send = { message: "The mail server refused the message.", status: 502 }; }, null);
  await dialog.getByLabel("Message").focus();
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(page.getByTestId("mail-send-error")).toHaveText("The mail server refused the message. Your message is still here.");
  await expect(dialog.getByLabel("Subject")).toHaveValue("Dinner on the first evening");
  await control(page, ({ c }) => { delete c.fail.send; }, null);
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("mail-toast")).toHaveText("Sent");
  expect(await control(page, ({ c }) => c.sent, null)).toMatchObject([{ accountId: "work", to: [{ name: "Lena Hoffmann", address: "lena@northwind.example" }], cc: [{ address: "tomas@northwind.example" }], subject: "Dinner on the first evening", text: "Shall we cook together?\n\nAnn" }]);

  // Save draft legt in Drafts ab
  await page.keyboard.press("c");
  await dialog.getByLabel("To").fill("mara@northwind.example");
  await dialog.getByLabel("Subject").fill("Room plan");
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByTestId("mail-toast")).toHaveText("Saved to Drafts");
  await expect(dialog).toBeHidden();
  expect(await control(page, ({ c }) => c.drafts, null)).toMatchObject([{ subject: "Room plan" }]);
  await expect(page.getByTestId("mail-view-drafts")).toContainText("1");

  // Weiterleiten: Empfänger leer, Betreff mit „Fwd:“, der Block mit der alten Mail im Text
  await row(page, "Contract draft v3").click();
  await page.getByTestId("mail-reader").getByRole("button", { name: "Forward" }).click();
  const inline = page.getByTestId("mail-composer");
  await expect(inline.getByLabel("To")).toBeFocused();
  await expect(inline.getByLabel("To")).toHaveValue("");
  await expect(inline.getByLabel("Subject")).toHaveValue("Fwd: Contract draft v3");
  await expect(inline.getByLabel("Message")).toHaveValue(/Forwarded message[\s\S]*Clause 7/);
  // Discard wirft den Entwurf weg
  await inline.getByRole("button", { name: "Discard" }).click();
  await expect(inline).toHaveCount(0);
  await expect(page.getByTestId("mail-reader").getByRole("button", { name: "Forward", exact: true })).toBeVisible();
});

test("Mail ohne Server, mit zu altem Server, mit Fehler und offline", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  // Kein Server eingestellt: ein Satz, ein Knopf zu den Einstellungen
  await start(page, undefined);
  await expect(screen(page)).toHaveAttribute("data-state", "no-server");
  await expect(page.getByRole("heading", { name: "Mail needs a Based server" })).toBeVisible();
  await page.getByRole("button", { name: "Open Sync & server" }).click();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");

  // Mac-App, lokaler Server aus: ein Satz und der Knopf, der ihn einschaltet; danach geht es mit „Add account“ weiter
  await page.route("http://127.0.0.1:47999/mail/v1/**", (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(r.request().url().includes("/wait") ? { seq: 1, events: [] } : { accounts: [] }) }));
  const local = (p: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest(x), p);
  await local({ status: "off" });
  await page.evaluate(() => { location.hash = "#mail"; });
  await expect(page.getByRole("heading", { name: "Turn on the local server" })).toBeVisible();
  await expect(page.getByTestId("mail-empty")).toContainText("Mail runs through Based's local server on this Mac");
  await expect(page.getByRole("button", { name: "Turn on local server" })).toBeVisible();
  await local({ status: "failed", error: "Node.js was not found." });
  await expect(page.getByTestId("mail-empty")).toContainText("The local server did not start. Node.js was not found.");
  await local({ status: "running", url: "http://127.0.0.1:47999", token: "t" });
  await expect(page.getByRole("heading", { name: "No mail account yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add account" })).toBeVisible();
});

test("Mail: Server zu alt, Fehler mit „Try again“, offline bleibt die Liste stehen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => { (globalThis as unknown as { __mailStart?: string }).__mailStart = "old"; });
  await start(page, { accounts: 2 }, { hash: "#home" });
  // Server ohne Mail-Routen (404)
  await control(page, ({ c }) => { c.fail.accounts = { message: "Your Based server is too old for mail. Update it and try again.", status: 404 }; }, null);
  await page.evaluate(() => { location.hash = "#mail"; });
  await expect(screen(page)).toHaveAttribute("data-state", "server-too-old");
  await expect(page.getByTestId("mail-empty")).toContainText("Your Based server is too old for mail.");
  // Nicht erreichbar: was passiert ist und was man tun kann
  await control(page, ({ c }) => { c.fail.accounts = { message: "The Based server could not be reached.", status: 0 }; }, null);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(screen(page)).toHaveAttribute("data-state", "error");
  await expect(page.getByRole("heading", { name: "Mail could not be loaded" })).toBeVisible();
  await expect(page.getByTestId("mail-empty")).toContainText("The Based server could not be reached.");
  await control(page, ({ c }) => { delete c.fail.accounts; }, null);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(rows(page).first()).toBeVisible();

  // Die Liste lässt sich nicht laden (anderer Ordner): Meldung in der Liste, „Try again“ holt sie
  await control(page, ({ c }) => { c.fail.threads = { message: "The mailbox is locked by another program.", status: 500 }; }, null);
  await page.getByTestId("mail-view-archive").click();
  await expect(page.getByTestId("mail-list-error")).toContainText("The mailbox is locked by another program.");
  await control(page, ({ c }) => { delete c.fail.threads; }, null);
  await page.getByTestId("mail-list-error").getByRole("button", { name: "Try again" }).click();
  await expect(rows(page).first()).toContainText("Old invoice");
  await page.getByTestId("mail-view-inbox").click();
  await expect(rows(page).nth(3)).toBeVisible();

  // Eine Änderung, die der Server ablehnt, wird zurückgenommen und gemeldet
  await control(page, ({ c }) => { c.fail.move = { message: "The folder is read-only.", status: 403 }; }, null);
  await rows(page).nth(1).hover();
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await expect(page.getByTestId("mail-toast")).toHaveText("Could not move the conversation. The folder is read-only.");
  await expect(row(page, "Quarterly numbers are in")).toBeVisible();
  await control(page, ({ c }) => { delete c.fail.move; }, null);

  // Offline: der Long-Poll scheitert – die Liste bleibt, eine leise Zeile sagt es; danach verschwindet sie wieder
  await control(page, ({ c }) => { c.fail.wait = { message: "The Based server could not be reached.", status: 0 }; c.receive("wake the poll"); }, null);
  await expect(page.getByTestId("mail-offline")).toBeVisible({ timeout: 15_000 });
  await expect(rows(page).nth(3)).toBeVisible();
  await control(page, ({ c }) => { delete c.fail.wait; }, null);
  await expect(page.getByTestId("mail-offline")).toHaveCount(0, { timeout: 15_000 });
});

test("Mail im kleinsten Fenster: die Lesefläche ersetzt die Liste, nichts läuft heraus", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  await expect(screen(page)).toHaveAttribute("data-layout", "narrow");
  await expect(page.getByTestId("mail-reader-empty")).toBeHidden();
  expect(await noSideScroll(page)).toBe(true);
  // Öffnen: Liste weg, Lesefläche da, „Back“ und Esc führen zurück auf dieselbe Zeile
  await row(page, "Offsite planning").click();
  await expect(page.getByTestId("mail-reader")).toBeVisible();
  await expect(page.getByTestId("mail-list")).toBeHidden();
  await page.getByTestId("mail-back").click();
  await expect(page.getByTestId("mail-list")).toBeVisible();
  await expect(page.getByTestId("mail-reader")).toBeHidden();
  await expect.poll(() => focusedThread(page)).toBe("t-offsite");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mail-reader")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mail-list")).toBeVisible();
  // Archivieren aus der Lesefläche führt zurück in die Liste
  await page.keyboard.press("Enter");
  await page.getByTestId("mail-archive").click();
  await expect(page.getByTestId("mail-list")).toBeVisible();
  await expect(row(page, "Offsite planning")).toHaveCount(0);
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Offsite planning")).toBeVisible();

  // Dialoge passen ins Fenster: die Aktionszeile ist ohne Rollen erreichbar, die Felder rollen
  await page.getByTestId("mail-sidebar").getByRole("button", { name: "Add account" }).click();
  const account = page.getByTestId("mail-account-dialog");
  await account.getByLabel("Email address").fill("me@example.org");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mail-server-settings")).toBeVisible(); // unbekannter Anbieter: Serverdaten offen
  await expect(account.getByRole("textbox", { name: "IMAP server" })).toHaveValue("imap.example.org");
  const inside = async (name: string) => {
    const b = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(600);
    // … und liegt ganz im Dialog, mit Rand darunter (war am unteren Rand angeschnitten)
    const d = (await page.locator("dialog[open]").last().boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(d.y + d.height - 8);
  };
  await inside("Connect");
  await inside("Cancel");
  // Fehler am Server-Feld: steht dort, die Einstellungen bleiben offen
  await account.getByRole("textbox", { name: "IMAP server" }).fill("imap.nowhere.example");
  await account.getByLabel("Password", { exact: true }).fill("secret");
  await account.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByTestId("mail-server-settings").getByText("The IMAP server could not be reached.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("c");
  await page.getByTestId("mail-compose-dialog").getByLabel("Message").fill(Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join("\n"));
  await inside("Send");
  await inside("Discard");
  expect(await noSideScroll(page)).toBe(true);
});

test("Mail: langer Text kürzt mit „…“ und ist per Tooltip lesbar, in allen drei Größen", async ({ page }) => {
  await start(page, { accounts: 2 });
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect(rows(page).first()).toBeVisible();
    await page.waitForTimeout(200);
    expect(await noSideScroll(page)).toBe(true);
    const list = (await page.getByTestId("mail-list").boundingBox())!;
    // Jede Zeile gleich hoch, nichts ragt aus der Liste; Betreff und Absender kürzen mit Ellipse
    const boxes = await rows(page).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { right: r.right, left: r.left, height: Math.round(r.height) }; }));
    expect(new Set(boxes.map((b) => b.height)).size).toBe(1);
    for (const b of boxes) { expect(b.right).toBeLessThanOrEqual(list.x + list.width + 1); expect(b.left).toBeGreaterThanOrEqual(list.x - 1); }
    for (const who of ["Facilities and Workplace", "Donaudampf"]) {
      const subject = row(page, who).locator(".mail-row-subject");
      expect(await subject.evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow === "ellipsis")).toBe(true);
      expect((await subject.getAttribute("data-tip"))!.length).toBeGreaterThanOrEqual(150);
    }
    // Zeit und Anzahl sind nie gekürzt
    for (const t of await rows(page).locator(".mail-row-time").evaluateAll((els) => els.map((e) => e.scrollWidth <= e.clientWidth + 1))) expect(t).toBe(true);
    // Dauerhaft sichtbare Beschriftungen der Ordnerspalte sind nicht gekürzt
    for (const fits of await page.getByTestId("mail-sidebar").locator(".mail-side-label").evaluateAll((els) => els.map((e) => e.scrollWidth <= e.clientWidth + 1))) expect(fits).toBe(true);

    // Lesefläche: 150 Zeichen Betreff auf höchstens zwei Zeilen, ein Wort mit 200 Zeichen bricht um
    await row(page, "Donaudampf").click();
    const reader = page.getByTestId("mail-reader");
    await expect(reader.getByTestId("mail-text")).toContainText("That was one word.");
    const r = (await reader.boundingBox())!;
    for (const sel of [".mail-reader-subject", ".mail-text", ".mail-message", ".mail-reader-tools"]) {
      const b = (await reader.locator(sel).first().boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(r.x + r.width + 1);
      expect(b.x).toBeGreaterThanOrEqual(r.x - 1);
    }
    const subject = reader.locator(".mail-reader-subject");
    expect(await subject.evaluate((e) => e.getBoundingClientRect().height <= parseFloat(getComputedStyle(e).lineHeight) * 2 + 6)).toBe(true);
    expect((await subject.getAttribute("data-tip"))!.length).toBe(200);
    expect(await reader.locator(".mail-reader-scroll").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    // Die Werkzeuge der Lesefläche überlappen den Betreff nicht
    const tools = (await reader.locator(".mail-reader-tools").boundingBox())!;
    const sb = (await subject.boundingBox())!;
    expect(sb.x + sb.width).toBeLessThanOrEqual(tools.x + 1);
    await page.keyboard.press("Escape");
  }
});

test("Mail: Feinschliff – Kanten, Höhen, Klickflächen, Tastenkürzel in der Übersicht", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
  // Kopf der Liste: Umschalter und Suchfeld gleich hoch (md = 32), auf einer Linie
  const sw = await box("[data-testid=mail-filter]"), field = await box(".mail-search .astryx-text-input");
  expect(Math.round(sw.height)).toBe(32);
  expect(Math.round(field.height)).toBe(32);
  expect(Math.abs(sw.y - field.y)).toBeLessThanOrEqual(1);
  // Zeilen der Ordnerspalte: md hoch, Schrift 14 px
  for (const r of await page.locator(".mail-side-row").evaluateAll((els) => els.map((e) => ({ h: e.getBoundingClientRect().height, size: parseFloat(getComputedStyle(e).fontSize) })))) { expect(r.h).toBeGreaterThanOrEqual(32); expect(r.size).toBeGreaterThanOrEqual(14); }
  // Der Punkt „ungelesen“ steht mittig neben dem Absender
  const dot = await box(".mail-row[data-unread] .mail-row-dot"), from = await box(".mail-row[data-unread] .mail-row-from");
  expect(Math.abs(dot.y + dot.height / 2 - (from.y + from.height / 2))).toBeLessThanOrEqual(2);

  await row(page, "Offsite planning").click();
  const reader = page.getByTestId("mail-reader");
  await expect(reader.getByTestId("mail-message")).toHaveCount(6);
  // Betreff und Text der Nachrichten auf einer linken Kante
  const subject = await box(".mail-reader-subject"), sender = await box(".mail-message[data-open=true] .mail-message-from");
  expect(Math.abs(subject.x - sender.x)).toBeLessThanOrEqual(1);
  // „Details“ ist nie gekürzt, die Empfängerzeile nutzt den Platz bis dorthin
  expect(await reader.getByRole("button", { name: "Details" }).evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  // Icon-Knöpfe: Name, Tooltip mit Kürzel, mindestens 24 px
  for (const [id, tip] of [["mail-archive", "Archive (E)"], ["mail-trash", "Move to Trash (#)"], ["mail-unread", "Mark as unread (U)"], ["mail-flag", "Flag (S)"]] as const) {
    const b = page.getByTestId(id);
    expect((await b.boundingBox())!.width).toBeGreaterThanOrEqual(24);
    expect(await b.getAttribute("aria-label")).toBeTruthy();
    await b.hover();
    await expect(page.getByRole("tooltip").filter({ hasText: tip }).or(page.locator(".nf-tip", { hasText: tip })).first()).toBeVisible();
  }
  await page.mouse.move(1, 1);

  // Antwort: „Cc/Bcc“ steht auf der Höhe des Feldes „To“, nicht der Beschriftung
  await page.keyboard.press("a");
  const composer = page.getByTestId("mail-composer");
  await expect(composer).toHaveAttribute("data-mode", "replyAll");
  await expect(composer.getByLabel("To")).toHaveValue("Tomás Ortega <tomas@northwind.example>, Mara Lindqvist <mara@northwind.example>, Lena Hoffmann <lena@northwind.example>");
  const toField = await box(".mail-composer-to .astryx-text-input"), cc = (await composer.getByRole("button", { name: "Add Cc/Bcc" }).boundingBox())!;
  expect(Math.abs(toField.y + toField.height / 2 - (cc.y + cc.height / 2))).toBeLessThanOrEqual(2);
  // Die Einfügemarke steht am Anfang, über dem Zitat
  expect(await composer.getByLabel("Message").evaluate((e) => (e as HTMLTextAreaElement).selectionStart)).toBe(0);
  // eine primäre Aktion: Send
  expect(await page.locator("[data-testid=mail-screen] button").evaluateAll((els) => els.filter((e) => getComputedStyle(e).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue("--button").trim()).length)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");

  // Übersicht der Tastenkürzel nennt den Abschnitt „Mail“
  await page.keyboard.press(`${MOD}+Shift+/`);
  const sheet = page.getByRole("dialog").filter({ hasText: "Keyboard shortcuts" });
  await expect(sheet.getByText("Next or previous conversation")).toBeVisible();
  await expect(sheet.getByText("Move to Trash")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe: Mail ohne Verstöße (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 820 });
    await start(page, { accounts: 2 }, { theme });
    await expect(rows(page).first()).toBeVisible();
    const scan = async (name: string) => {
      await page.mouse.move(1, 1);
      await expect(page.locator(".nf-tip")).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
      await page.waitForTimeout(100);
      // Der Rahmen der HTML-Mail führt keine Skripte aus, axe käme dort nie zurück: er ist fremder Inhalt und bleibt außen vor.
      const res = await new AxeBuilder({ page }).include("[data-testid=mail-screen]").exclude("[data-testid=mail-frame]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      return res.violations.flatMap((v) => v.nodes.map((n) => `${name}: ${v.id} – ${n.target.join(" ")} – ${n.failureSummary?.split("\n").slice(1, 2).join(" ").trim() ?? ""}`));
    };
    const found = [...await scan("list")];
    await row(page, "Offsite planning").click();
    await expect(page.getByTestId("mail-message")).toHaveCount(6);
    found.push(...await scan("thread"));
    await page.keyboard.press("r");
    await expect(page.getByTestId("mail-composer")).toBeVisible();
    found.push(...await scan("reply"));
    await page.keyboard.press("Escape");
    await row(page, "The Weekly Brief").click();
    await expect(page.getByTestId("mail-frame")).toBeVisible();
    found.push(...await scan("newsletter"));
    await page.getByTestId("mail-sidebar").getByRole("button", { name: "Add account" }).click();
    await page.getByTestId("mail-account-dialog").getByLabel("Email address").fill("ann@icloud.com");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("mail-preset-note")).toBeVisible();
    const dialog = await new AxeBuilder({ page }).include("[data-testid=mail-account-dialog]").exclude("[data-testid=mail-frame]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    found.push(...dialog.violations.flatMap((v) => v.nodes.map((n) => `account: ${v.id} – ${n.target.join(" ")}`)));
    expect(found).toEqual([]);
  });
}

// MARK: Fotos (docs/quality/checklist.md): jeder Zustand hell und dunkel, in den drei Fenstergrößen

type Shot = { name: string; sizes: readonly number[]; run: (page: Page) => Promise<void>; fake?: MailFakeOptions | "none"; retina?: boolean };
const reply = async (page: Page) => { await row(page, "Offsite planning").click(); await expect(page.getByTestId("mail-message")).toHaveCount(6); await page.keyboard.press("r"); await expect(page.getByTestId("mail-composer")).toBeVisible(); await page.keyboard.type("Markers are on me this time."); };
const SHOTS: readonly Shot[] = [
  { name: "empty", sizes: [1280, 900, 1728], fake: { accounts: 0 }, run: async (page) => { await expect(page.getByRole("heading", { name: "No mail account yet" })).toBeVisible(); } },
  { name: "no-server", sizes: [1280], fake: "none", run: async (page) => { await expect(page.getByRole("heading", { name: "Mail needs a Based server" })).toBeVisible(); } },
  { name: "local-server-off", sizes: [1280], fake: "none", run: async (page) => { await page.evaluate(() => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({ status: "off" })); await page.evaluate(() => { location.hash = "#home"; }); await page.evaluate(() => { location.hash = "#mail"; }); await expect(page.getByRole("heading", { name: "Turn on the local server" })).toBeVisible(); } },
  { name: "loading", sizes: [1280], fake: { accounts: 2, delay: 60_000 }, run: async (page) => { await expect(page.getByTestId("mail-loading")).toBeVisible(); } },
  { name: "list", sizes: [1280, 900, 1728], retina: true, run: async (page) => { await expect(rows(page).first()).toBeVisible(); await page.keyboard.press("j"); } },
  { name: "one", sizes: [1280], fake: { accounts: 1 }, run: async (page) => { await page.getByTestId("mail-view-archive").click(); await expect(rows(page)).toHaveCount(1); } },
  { name: "thread", sizes: [1280, 900, 1728], retina: true, run: async (page) => { await row(page, "Offsite planning").click(); await expect(page.getByTestId("mail-message")).toHaveCount(6); await page.getByRole("button", { name: "Show quoted text" }).click(); } },
  { name: "attachments", sizes: [1280], run: async (page) => { await row(page, "Quarterly numbers").click(); await expect(page.getByTestId("mail-text")).toBeVisible(); } },
  { name: "long-text", sizes: [1280, 900, 1728], run: async (page) => { await row(page, "Facilities and Workplace").click(); await expect(page.getByTestId("mail-text")).toBeVisible(); } },
  { name: "long-word", sizes: [1280, 900], run: async (page) => { await row(page, "Donaudampf").click(); await expect(page.getByTestId("mail-text")).toBeVisible(); } },
  { name: "html", sizes: [1280, 900, 1728], run: async (page) => { await row(page, "The Weekly Brief").click(); await expect(page.frameLocator("[data-testid=mail-frame]").getByRole("heading")).toBeVisible(); } },
  { name: "reply", sizes: [1280, 900, 1728], run: reply },
  { name: "compose", sizes: [1280, 900, 1728], run: async (page) => { await expect(rows(page).first()).toBeVisible(); await page.keyboard.press("c"); const d = page.getByTestId("mail-compose-dialog"); await d.getByLabel("To").fill("Lena Hoffmann <lena@northwind.example>, not an address"); await d.getByLabel("Subject").fill("Dinner on the first evening"); await d.getByLabel("Message").fill("Shall we cook together?\n\nAnn"); await d.getByRole("button", { name: "Send" }).click(); await expect(d.getByTestId("mail-composer").getByText(/Not an email address/)).toBeVisible(); } },
  { name: "account", sizes: [1280, 900, 1728], run: async (page) => { await page.getByTestId("mail-sidebar").getByRole("button", { name: "Add account" }).click(); const d = page.getByTestId("mail-account-dialog"); await d.getByLabel("Email address").fill("ann@gmail.com"); await page.keyboard.press("Enter"); await d.getByLabel("App password").fill("wrong"); await d.getByRole("button", { name: "Connect" }).click(); await expect(d.getByTestId("mail-account-form").getByText(/password was rejected/)).toBeVisible(); } },
  { name: "account-settings", sizes: [1280, 900], run: async (page) => { await page.getByTestId("mail-sidebar").getByRole("button", { name: "Add account" }).click(); const d = page.getByTestId("mail-account-dialog"); await d.getByLabel("Email address").fill("me@example.org"); await page.keyboard.press("Enter"); await expect(page.getByTestId("mail-server-settings")).toBeVisible(); } },
  { name: "error", sizes: [1280], run: async (page) => { await expect(rows(page).first()).toBeVisible(); await control(page, ({ c }) => { c.fail.threads = { message: "The Based server could not be reached.", status: 0 }; }, null); await page.getByTestId("mail-view-sent").click(); await expect(page.getByTestId("mail-list-error")).toBeVisible(); } },
  { name: "offline", sizes: [1280], run: async (page) => { await expect(rows(page).first()).toBeVisible(); await control(page, ({ c }) => { c.fail.wait = { message: "The Based server could not be reached.", status: 0 }; c.receive("wake"); }, null); await expect(page.getByTestId("mail-offline")).toBeVisible({ timeout: 15_000 }); } },
  { name: "undo", sizes: [1280], run: async (page) => { await row(page, "Contract draft").click(); await page.getByTestId("mail-archive").click(); await expect(page.getByTestId("mail-toast")).toContainText("Archived"); } },
];

async function photo(browser: Browser, shot: Shot, theme: Theme, width: number) {
  const size = SIZES.find((s) => s.width === width)!;
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: shot.retina && width === 1280 ? 2 : 1, baseURL: `http://localhost:${process.env.BASED_E2E_PORT ?? 4173}` });
  const page = await context.newPage();
  try {
    await start(page, shot.fake === "none" ? undefined : shot.fake ?? { accounts: 2 }, { theme });
    await shot.run(page);
    await page.mouse.move(1, 1);
    await page.waitForTimeout(350);
    expect(await noSideScroll(page)).toBe(true);
    await page.screenshot({ path: `../../docs/design/screens/web-mail-${shot.name}-${theme}-${width}.png` });
  } finally {
    await context.close();
  }
}

test("Fotos: Mail in allen Zuständen, hell und dunkel, drei Größen", async ({ browser, browserName }) => {
  test.skip(process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium", "nur mit BASED_SCREENSHOTS=1 in Chromium");
  test.setTimeout(600_000);
  for (const shot of SHOTS) for (const theme of ["light", "dark"] as const) for (const width of shot.sizes) await photo(browser, shot, theme, width);
});
