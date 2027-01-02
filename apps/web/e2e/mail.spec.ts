// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { moveCaretToEdge } from "./editor-helpers.js";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Locator } from "@playwright/test";
import { areaMore } from "./area-more.js";
import { installMailFake, SIGNATURE_HTML, SIGNATURE_LOGO, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";

// Bereich „Mail“ (Elija 11.12.2026): Posteingang lesen, Unterhaltung öffnen, antworten, archivieren – mit Maus und
// Tastatur. Aufbau seit dem Redesign: Kopf mit Reitern statt Ordnerspalte, eine Zeile je Unterhaltung mit
// Datumsgruppen, die Lesefläche ersetzt die Liste. Ohne Server: die Attrappe aus mail-fake.ts hängt als `__based.mailApi` in der Seite. Fotos
// (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-mail-<zustand>-<theme>-<breite>.png.

type Theme = "light" | "dark";
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;
const MOD = "ControlOrMeta";

/** `side: false`: die Seitenleiste ist ausgeblendet (wie nach ⌘\) – Mail zeigt dann Reiter und Konto-Menü statt der eigenen Leiste. */
async function start(page: Page, opts: MailFakeOptions | undefined, o: { theme?: Theme; hash?: string; side?: false; layout?: "split" } = {}) {
  // Diese Datei prüft die Liste über die ganze Fläche („Show list only“). Die Spalte neben der Lesefläche, seit
  // 22.12.2026 der Standard in breiten Fenstern, prüft mail-apple.spec.ts.
  await page.addInitScript((l) => { try { localStorage.setItem("based.mail.layout", l); } catch { /* Rahmen */ } }, o.layout ?? "list");
  if (o.side === false) await page.addInitScript(() => { try { localStorage.setItem("based.sidebarHidden", "1"); } catch { /* Rahmen */ } });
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
const pane = (page: Page) => page.getByTestId("mail-reader");
const tab = (page: Page, name: string) => page.getByTestId("mail-views").getByRole("tab", { name, exact: true });
/** Namen der Reiter, wie die Sprachausgabe sie liest (der Baustein hält die Breite mit einer verborgenen Kopie). */
const tabNames = (page: Page) => page.getByTestId("mail-views").getByRole("tab").evaluateAll((els) => els.map((e) => [...e.querySelectorAll("span")].find((x) => !x.children.length && !x.closest("[aria-hidden]"))?.textContent));
/** Zurück aus der Lesefläche in die Liste. */
const back = async (page: Page) => { await page.getByTestId("mail-back").click(); await expect(pane(page)).toHaveCount(0); };
/** Konto-Pille im Kopf (nur mit mehreren Konten) und ein Eintrag ihres Menüs. */
const accountMenu = (page: Page) => page.getByTestId("mail-account-menu").getByRole("button");
/** Leiste des Bereichs in der Seitenleiste der Hülle und eine ihrer Zeilen. */
const side = (page: Page) => page.getByTestId("area-sidebar");
const sideRow = (page: Page, id: string) => side(page).getByTestId(id);
/** Eine Ansicht wählen: Zeile in der Spalte des Bereichs, ohne sie der Reiter oder der Eintrag unter „More“. */
const openView = async (page: Page, name: string) => {
  await expect.poll(async () => (await side(page).isVisible()) || (await page.getByTestId("mail-views").isVisible())).toBe(true);
  if (await side(page).isVisible()) { await sideRow(page, `mail-view-${name.toLowerCase()}`).click(); return; }
  if (await tab(page, name).count()) { await tab(page, name).click(); return; }
  // schmales Fenster: die selteneren Postfächer stehen hinter „More“
  await page.getByTestId("mail-more").getByRole("button").click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
/** Was zu einem Konto gehört, steht im Menü an seiner Zeile; bei einem einzigen Konto im Kopf der Postfächer. */
const accountOption = async (page: Page, item: string, who?: string) => {
  if (who) await sideRow(page, "mail-account").filter({ hasText: who }).hover();
  await (who ? side(page).getByRole("button", { name: `Options for ${who}` }) : sideRow(page, "mail-account-options")).click();
  await page.getByRole("menuitem", { name: item }).click();
};
/** Konto wählen, hinzufügen, einstellen: in der Leiste, ohne Leiste ein Eintrag im Konto-Menü. */
const pickAccount = async (page: Page, item: string | RegExp) => {
  await expect.poll(async () => (await side(page).isVisible()) || (await page.getByTestId("mail-views").isVisible())).toBe(true);
  if (!(await side(page).isVisible())) { await accountMenu(page).click(); await page.getByRole("menuitem", { name: item }).click(); return; }
  if (String(item).includes("All accounts")) await sideRow(page, "mail-account-all").click();
  else if (item === "Add account") await sideRow(page, "mail-add-account").click();
  else { const [who, what] = String(item).split(" "); await accountOption(page, what === "settings" ? "Account settings" : "Signature…", who); }
};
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
  await expect(sideRow(page, "mail-view-inbox").locator(".nav-row-count")).toHaveText("1");
  await expect(page.getByTestId("mail-unread-count")).toHaveCount(0); // die Zahl steht schon in der Spalte
  await expect(sideRow(page, "mail-view-inbox")).toHaveAttribute("aria-current", "page");
  await expect(pane(page)).toHaveCount(0);
  // ein Konto: keine Konten in der Leiste; „Account settings“, „Signature…“ und „Add account“ stehen im ⋯ seiner Postfächer
  await expect(sideRow(page, "mail-account-all")).toHaveCount(0);
  await sideRow(page, "mail-account-options").click();
  await expect(page.getByRole("menuitem")).toHaveText(["Account settings", "Signature…", "Add account"]);
  await page.keyboard.press("Escape");

  // Der virtuelle Ausschnitt enthält je nach Höhe unterschiedlich viele Zeilen.
  // Das Grid nennt die Anzahl aller geladenen Unterhaltungen, auch außerhalb des Ausschnitts.
  const inbox = page.getByTestId("mail-list").getByRole("grid");
  const before = 27; // Unterhaltungen des ersten Kontos in mail-fake.ts
  await expect(inbox).toHaveAccessibleName(`Inbox, ${before} conversations`);

  // Öffnen: die Lesefläche ersetzt die Liste, die Adresse nennt die Unterhaltung; sie gilt damit als gelesen
  await first.click();
  const reader = page.getByTestId("mail-reader");
  await expect(page.getByTestId("mail-list")).toBeHidden();
  await expect(page).toHaveURL(/#mail\/t-numbers$/);
  await expect(reader.getByRole("heading", { name: "Quarterly numbers are in" })).toBeVisible();
  await expect(reader.getByTestId("mail-text")).toContainText("the Q4 numbers are attached");
  await expect(first).not.toHaveAttribute("data-unread", "");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(sideRow(page, "mail-view-inbox").locator(".nav-row-count")).toHaveCount(0);
  await expect.poll(async () => (await calls(page, "setFlags")).length).toBe(1);
  expect((await calls(page, "setFlags"))[0]).toMatchObject([[expect.any(String)], { unread: false }]);
  // Link im Text öffnet ein neues Fenster, Anhänge zeigt die Vorschau, von dort laden sie als Datei
  await expect(reader.getByRole("link", { name: "https://northwind.example/reports/q4" })).toHaveAttribute("target", "_blank");
  const download = page.waitForEvent("download");
  await reader.getByRole("button", { name: "Open Q4-report.pdf, 482 KB" }).click();
  await page.getByTestId("mail-preview").getByRole("button", { name: "Download" }).first().click();
  expect((await download).suggestedFilename()).toBe("Q4-report.pdf");
  await page.getByTestId("mail-preview-back").click();

  // Antworten: vorbelegt, Einfügemarke über dem Zitat, ⌘↵ sendet
  await reader.getByRole("button", { name: "Reply", exact: true }).click();
  const composer = page.getByTestId("mail-composer");
  await expect(composer.getByRole("group", { name: "To", exact: true })).toContainText("Lena Hoffmann");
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
  await expect(reader.getByTestId("mail-position")).toHaveText(`1 of ${before}`);
  await page.getByTestId("mail-archive").click();
  await expect(row(page, "Quarterly numbers are in")).toHaveCount(0);
  await expect(page.getByTestId("mail-toast")).toContainText("Archived");
  await expect(reader.getByRole("heading", { name: "Contract draft v3" })).toBeVisible();
  await expect(page).toHaveURL(/#mail\/t-contract$/);
  await expect(reader.getByTestId("mail-position")).toHaveText(`1 of ${before - 1}`);
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("mail-toast")).toHaveText("Moved back");
  await back(page);
  await expect(page).toHaveURL(/#mail$/);
  await expect(row(page, "Quarterly numbers are in")).toBeVisible();
  await expect(inbox).toHaveAccessibleName(`Inbox, ${before} conversations`);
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
  await expect(page.getByTestId("mail-reader")).toHaveCount(0);
  // genau ein Fokusrahmen: die Zeile
  expect(await page.evaluate(() => [...document.querySelectorAll(":focus-visible")].length)).toBe(1);

  // End und Home springen ans Ende und an den Anfang der Liste (gemeinsame Listen-Tasten der Hülle)
  await page.keyboard.press("End");
  await expect.poll(async () => { const id = await focusedThread(page); return !!id && !ids.includes(id); }).toBe(true);
  await page.keyboard.press("Home");
  await expect.poll(() => focusedThread(page)).toBe(ids[0]);
  await expect(page.getByTestId("mail-reader")).toHaveCount(0);

  // u: gelesen / ungelesen, ohne zu öffnen
  await expect(rows(page).first()).toHaveAttribute("data-unread", "");
  await page.keyboard.press("u");
  await expect(rows(page).first()).not.toHaveAttribute("data-unread", "");
  await page.keyboard.press("u");
  await expect(rows(page).first()).toHaveAttribute("data-unread", "");
  // s: markieren
  await page.keyboard.press("l");
  await expect(rows(page).first().locator("[data-glyph=flag]")).toHaveCount(1);
  await expect(rows(page).first().getByTestId("mail-row-flag")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("l");
  await expect(rows(page).first().locator("[data-glyph=flag]")).toHaveCount(0);

  // Enter öffnet; mit offener Unterhaltung blättern j/k durch die Unterhaltungen
  await page.keyboard.press("Enter");
  const reader = page.getByTestId("mail-reader");
  await expect(reader.getByRole("heading", { name: "Quarterly numbers are in" })).toBeFocused();
  await expect(page.getByTestId("mail-position")).toHaveText("1 of 40");
  await page.keyboard.press("j");
  await expect(reader.getByRole("heading", { name: "Contract draft v3" })).toBeVisible();
  await expect(page.getByTestId("mail-position")).toHaveText("2 of 40");
  // Enter gehört in der Lesefläche dem Knopf mit Fokus, nicht der Liste dahinter
  await page.getByTestId("mail-flag").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mail-flag")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mail-flag")).toHaveAttribute("aria-pressed", "true");
  await expect(reader.getByRole("heading", { name: "Contract draft v3" })).toBeVisible();

  // e archiviert die offene, die nächste rückt nach und hat den Fokus; ⌘Z nimmt es zurück
  await page.keyboard.press("e");
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  await expect(reader.getByRole("heading", { name: "Offsite planning" })).toBeVisible();
  await expect(page.getByTestId("mail-position")).toHaveText("2 of 39");
  await page.keyboard.press(`${MOD}+z`);
  await expect(row(page, "Contract draft v3")).toHaveCount(1);
  await expect(page.getByTestId("mail-position")).toHaveText("3 of 40");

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
  await expect(page.getByTestId("mail-reader")).toHaveCount(0);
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
  await expect(page.getByTestId("mail-compose-dialog").getByRole("combobox", { name: "To", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mail-compose-dialog")).toBeHidden();
  await expect(page.getByTestId("new-palette")).toHaveCount(0);

  // Die Hülle gilt auch in der Liste: g l springt in die Library. Dort heißt c wieder Create, / sucht in der Library.
  await page.keyboard.press("j");
  await expect.poll(() => focusedThread(page)).toBeTruthy();
  await page.keyboard.press("g");
  await page.keyboard.press("l");
  await expect(page).toHaveURL(/#library$/);
  await expect(screen(page)).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(page.getByTestId("new-palette")).toBeVisible();
  await expect(page.getByTestId("mail-compose-dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("new-palette")).toHaveCount(0);
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toBeFocused();
  expect(errors).toEqual([]);
});

test("Mail: eigene Leiste in der Seitenleiste – Konten, Ansichten, Zahlen, Konto; ohne Leiste (⌘\\, schmal) Reiter und Konto-Menü", async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  // Mail zeigt seine Spalte neben der Leiste, die Leiste bleibt, wie sie ist; in der Fläche stehen weder Reiter noch Konto-Pille
  await expect(side(page)).toBeVisible();
  await expect(side(page)).toHaveAttribute("aria-label", "Mail");
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
  await expect(page.getByTestId("mail-views")).toHaveCount(0);
  await expect(page.getByTestId("mail-account-menu")).toHaveCount(0);
  await expect(page.getByTestId("mail-more")).toHaveCount(0);
  await expect(page.getByTestId("mail-filter")).toBeVisible();
  const labels = () => side(page).locator(".nav-row-label").allTextContents();
  await expect.poll(labels).toEqual(["All inboxes", "Work", "Private", "Inbox", "Flagged", "Drafts", "Sent", "Archive", "Trash"]);
  const count = (id: string, text?: string) => (text ? sideRow(page, id).filter({ hasText: text }) : sideRow(page, id)).locator(".nav-row-count");
  // Zahlen: Ungelesene je Konto und im Posteingang
  await expect(count("mail-account-all")).toHaveText("1");
  await expect(count("mail-account", "Work")).toHaveText("1");
  await expect(count("mail-account", "Private")).toHaveCount(0);
  await expect(count("mail-view-inbox")).toHaveText("1");
  await expect(sideRow(page, "mail-account-all")).toHaveAttribute("aria-current", "page");
  await expect(sideRow(page, "mail-view-inbox")).toHaveAttribute("aria-current", "page");

  // Ansicht wählen
  await sideRow(page, "mail-view-archive").click();
  await expect(sideRow(page, "mail-view-archive")).toHaveAttribute("aria-current", "page");
  await expect(sideRow(page, "mail-view-inbox")).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("area-topbar").getByRole("heading", { name: "Archive" })).toBeVisible();
  await expect(rows(page).first()).toContainText("Old invoice");

  // Konto wählen: nur dessen Mails; unter „More“ stehen seine übrigen Ordner
  await sideRow(page, "mail-account").filter({ hasText: "Private" }).click();
  await expect(sideRow(page, "mail-account").filter({ hasText: "Private" })).toHaveAttribute("aria-current", "page");
  await expect(row(page, "The Weekly Brief")).toBeVisible();
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  await expect(side(page).locator("section[aria-label=More]")).toBeVisible();
  await sideRow(page, "mail-folder").filter({ hasText: "Newsletters" }).click();
  await expect(page.getByTestId("area-topbar").getByRole("heading", { name: "Newsletters" })).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await expect(sideRow(page, "mail-folder").filter({ hasText: "Newsletters" })).toHaveAttribute("aria-current", "page");
  await sideRow(page, "mail-account-all").click();
  await expect(row(page, "Quarterly numbers are in")).toBeVisible();
  await expect(sideRow(page, "mail-folder")).toHaveCount(0);

  // Neue Mail kommt von selbst: die Zahlen in der Leiste gehen mit
  await control(page, ({ c }) => c.receive("Just arrived while you watched"), null);
  await expect(rows(page).first()).toContainText("Just arrived while you watched");
  await expect(count("mail-account", "Work")).toHaveText("2");
  await expect(count("mail-account-all")).toHaveText("2");
  await expect(count("mail-view-inbox")).toHaveText("2");

  // Tastatur: aus der Icon-Leiste nach rechts in die Leiste, Pfeile durch die Zeilen, Enter wählt
  await page.getByTestId("rail").getByRole("button", { name: "Mail" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(sideRow(page, "mail-account-all")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(sideRow(page, "mail-account").filter({ hasText: "Work" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(sideRow(page, "mail-account").filter({ hasText: "Work" })).toHaveAttribute("aria-current", "page");
  await expect(row(page, "The Weekly Brief")).toHaveCount(0);
  await sideRow(page, "mail-account-all").click();

  // Hinzufügen über „+“; Einstellungen und Signatur im Menü des Kontos: ⋯ an der Zeile, Rechtsklick, mit der Tastatur Tab
  await sideRow(page, "mail-add-account").click();
  const dialog = page.getByTestId("mail-account-dialog");
  await expect(dialog.getByRole("heading", { name: "Add email account" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const more = (who: string) => side(page).getByRole("button", { name: `Options for ${who}`, includeHidden: true });
  await page.mouse.move(1, 1);
  await expect(more("Work")).toBeHidden(); // in Ruhe steht an der Zeile nur die Zahl
  await accountOption(page, "Account settings", "Work");
  await expect(dialog.getByRole("heading", { name: "Edit Work" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await sideRow(page, "mail-account").filter({ hasText: "Private" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Signature…" }).click();
  await expect(page.getByTestId("mail-signature-dialog")).toContainText("ann.lee@icloud.example");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mail-signature-dialog")).toBeHidden();
  await sideRow(page, "mail-account").filter({ hasText: "Work" }).focus();
  await expect(more("Work")).toBeVisible();
  await more("Work").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText(["Account settings", "Signature…"]);
  await page.keyboard.press("Escape");

  // ⌘\ blendet die Leiste aus: die Ansichten bleiben als Reiter erreichbar, das Konto über die Pille – und zurück
  await row(page, "Quarterly numbers are in").focus();
  await page.keyboard.press(`${MOD}+\\`);
  await expect(side(page)).toBeHidden();
  await expect(tab(page, "Inbox")).toHaveAttribute("aria-selected", "true");
  await expect(accountMenu(page)).toHaveText("All accounts");
  await tab(page, "Archive").click();
  await expect(rows(page).first()).toContainText("Old invoice");
  await page.keyboard.press(`${MOD}+\\`);
  await expect(side(page)).toBeVisible();
  await expect(page.getByTestId("mail-views")).toHaveCount(0);
  await expect(sideRow(page, "mail-view-archive")).toHaveAttribute("aria-current", "page");
  // schmales Fenster: die Seitenleiste klappt ein, die Reiter stehen wieder da
  await page.setViewportSize({ width: 800, height: 600 });
  await expect(page.getByTestId("mail-views")).toBeVisible();
  await expect(page.getByTestId("mail-more").getByRole("button")).toHaveText("Archive"); // eng: Archive steht unter „More“
  expect(await noSideScroll(page)).toBe(true);
  expect(errors).toEqual([]);
});

test("Mail ohne Leiste (Seitenleiste ausgeblendet): Reiter der Ansichten, Konto-Menü, Filter, weitere Ordner, neue Mail vom Server, Blättern", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2, extra: 40 }, { side: false });
  await expect(rows(page).first()).toBeVisible();
  // die Leiste des Bereichs ist nicht zu sehen: die sechs Ansichten sind Reiter, davor die Konto-Pille
  await expect(side(page)).toBeHidden();
  // Konto und Reiter stehen auf einer Linie, der Filter darüber auf der Linie der Suche; Reiter: Schrift 14 px, Klickfläche mindestens 24 px
  const mid = async (l: ReturnType<Page["locator"]>) => { const b = (await l.boundingBox())!; return b.y + b.height / 2; };
  expect(Math.round((await accountMenu(page).boundingBox())!.height)).toBe(32);
  expect(Math.abs((await mid(page.getByTestId("mail-filter"))) - (await mid(page.locator(".mail-search"))))).toBeLessThanOrEqual(2);
  expect(Math.abs((await mid(accountMenu(page))) - (await mid(page.getByTestId("mail-views"))))).toBeLessThanOrEqual(2);
  for (const r of await page.locator("[data-testid=mail-views] [role=tab]").evaluateAll((els) => els.map((e) => ({ h: e.getBoundingClientRect().height, size: parseFloat(getComputedStyle(e).fontSize) })))) { expect(r.h).toBeGreaterThanOrEqual(24); expect(r.size).toBeGreaterThanOrEqual(14); }
  expect(await tabNames(page)).toEqual(["Inbox", "Flagged", "Drafts", "Sent", "Archive", "Trash"]);
  await expect(tab(page, "Inbox")).toHaveAttribute("aria-selected", "true");
  await expect(accountMenu(page)).toHaveText("All accounts");
  await accountMenu(page).click();
  await expect(page.getByRole("menuitem")).toHaveText([/^All accounts/, /^Work/, /^Private/, "Add account", "Work settings", "Private settings"]);
  await expect(page.getByRole("menuitem", { name: /^Work(?! s)/ })).toContainText("1 unread");
  await page.keyboard.press("Escape");

  // Unread: nur die ungelesene; leer, sobald sie gelesen ist
  await page.getByTestId("mail-filter").getByText("Unread").click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByTestId("mail-filter").getByText("All", { exact: true }).click();
  await expect(rows(page).nth(3)).toBeVisible();

  // Blättern: am Ende der Liste lädt sie nach (80 Unterhaltungen, 50 je Seite), nur sichtbare Zeilen stehen im DOM
  expect(await rows(page).count()).toBeLessThan(40);
  const rowH = await page.locator(".mail-rows > div > div").first().evaluate((el) => el.getBoundingClientRect().height);
  await page.locator(".mail-rows").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect.poll(async () => (await calls(page, "threads")).filter((a) => (a[0] as { before?: number }).before !== undefined).length).toBeGreaterThan(0);
  await expect.poll(() => page.locator(".mail-rows > div").evaluate((el, h) => (el as HTMLElement).offsetHeight / h, rowH)).toBeGreaterThan(80);
  await page.locator(".mail-rows").evaluate((el) => { el.scrollTop = 0; });

  // Ein Konto wählen: nur dessen Mails, die Pille nennt es; „More“ zeigt seine übrigen Ordner
  await pickAccount(page, /^Private(?! s)/);
  await expect(accountMenu(page)).toHaveText("Private");
  await expect(row(page, "The Weekly Brief")).toBeVisible();
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  const more = page.getByTestId("mail-more").getByRole("button");
  await expect(more).toHaveText("More");
  await more.click();
  await page.getByRole("menuitem", { name: "Newsletters" }).click();
  await expect(page.getByTestId("mail-list").getByRole("heading", { name: "Newsletters" })).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("New notebooks are here");
  // der Ordner steht nicht bei den Reitern: kein Reiter ist gewählt, „More“ nennt ihn
  await expect(more).toHaveText("Newsletters");
  await expect(page.getByTestId("mail-views").locator("[role=tab][aria-selected=true]")).toHaveCount(0);
  // Pfeiltasten wandern durch die Reiter
  await openView(page, "Inbox");
  await expect(row(page, "The Weekly Brief")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "Flagged")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tab(page, "Flagged")).toHaveAttribute("aria-selected", "true");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByTestId("mail-list-empty")).toContainText("Nothing in Flagged");
  await pickAccount(page, /^All accounts/);
  await openView(page, "Flagged");
  await expect(rows(page)).toHaveCount(1);
  await openView(page, "Archive");
  await expect(rows(page).first()).toContainText("Old invoice");
  await openView(page, "Inbox");
  await expect(row(page, "Quarterly numbers are in")).toBeVisible();

  // Neue Mail kommt von selbst (Long-Poll), ohne Neuladen
  await control(page, ({ c }) => c.receive("Just arrived while you watched"), null);
  await expect(rows(page).first()).toContainText("Just arrived while you watched");
  await expect(page.getByTestId("mail-unread-count")).toHaveText("2 unread");
  // Am Telefon steht die Zahl neben „Unread“ nur für Vorleser da.
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("mail-unread-count")).toHaveClass(/sr-only/);
  await page.setViewportSize(wide);
  await expect(page.getByTestId("mail-unread-count")).not.toHaveClass(/sr-only/);
  await accountMenu(page).click();
  await expect(page.getByRole("menuitem", { name: /^Work(?! s)/ })).toContainText("2 unread");

  // Konto bearbeiten: dasselbe Formular, Passwort leer lassen
  await page.getByRole("menuitem", { name: "Work settings" }).click();
  const dialog = page.getByTestId("mail-account-dialog");
  await expect(dialog.getByRole("heading", { name: "Edit Work" })).toBeVisible();
  // Die verbundene Adresse steht fest: Text unter dem Titel, kein gesperrtes Feld
  await expect(dialog).toContainText("ann@work.example");
  await expect(dialog.getByLabel("Email address")).toHaveCount(0);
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
  await back(page);
  await row(page, "The Weekly Brief").click();
  const frame = reader.getByTestId("mail-frame");
  await expect(frame).toBeVisible();
  expect(await frame.getAttribute("sandbox")).toBe("allow-scripts allow-popups allow-popups-to-escape-sandbox");
  const doc = (await frame.getAttribute("srcdoc"))!;
  // Skripte der Mail bleiben gesperrt: es läuft nur das eine Skript der App mit dem Zufallswert dieses Dokuments
  expect(doc).toMatch(/content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-[0-9a-f]{32}'"/);
  expect(doc.match(/<script\b/g)).toHaveLength(1);
  expect(doc).toContain("<base target=\"_blank\">");
  await expect(page.frameLocator("[data-testid=mail-frame]").getByRole("heading", { name: "Five ideas for calmer mornings" })).toBeVisible();
  // Die Mail steht in voller Höhe: es rollt nur die Lesefläche, nie die Mail in sich (Elijá, 24.12.2026)
  await expect(frame).toHaveAttribute("data-fit", "");
  await expect.poll(() => page.frameLocator("[data-testid=mail-frame]").locator("html").evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  // … und nicht höher als ihr Inhalt
  expect(await page.frameLocator("[data-testid=mail-frame]").locator("body").evaluate((e) => innerHeight - (e as HTMLElement).offsetHeight)).toBeLessThanOrEqual(1);
  // Ein Newsletter mit 560 px fester Breite passt in die schmalere Lesefläche, ohne seitlich zu rollen
  expect(await page.frameLocator("[data-testid=mail-frame]").locator("html").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  const banner = reader.getByTestId("mail-images-banner");
  await expect(banner).toContainText("Images are blocked");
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
  await back(page);
  await row(page, "Contract draft v3").click();
  await expect(reader.getByTestId("mail-text")).toContainText("Clause 7");
  await expect(reader.getByRole("button", { name: /original formatting|plain text/ })).toHaveCount(0);
});

test("Mail: partial SMTP acceptance names refused addresses without offering a second send", async ({ page }) => {
  const rejected = ["lee@northwind.example", "sam@northwind.example"];
  await start(page, { accounts: 1, rejected });
  await expect(rows(page).first()).toBeVisible();
  await page.getByRole("button", { name: "Compose" }).click();
  const dialog = page.getByTestId("mail-compose-dialog");
  await dialog.getByRole("combobox", { name: "To", exact: true }).fill(["ann@northwind.example", ...rejected].join(", "));
  await dialog.getByLabel("Subject").fill("Dinner");
  await dialog.getByLabel("Message").fill("Shall we cook together?");
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  const notice = page.getByTestId("mail-partial-send");
  for (const address of rejected) await expect(notice.getByText(address)).toBeVisible();
  await expect(notice).not.toContainText("ann@northwind.example");
  await expect(dialog).toBeHidden();
  await notice.getByRole("button", { name: "Done" }).click();
  await expect(notice).toBeHidden();
  expect(await control(page, ({ c }) => c.sent.length, null)).toBe(1);
});

test("Mail schreiben: Prüfung der Adressen, Fehler behält den Text, Schließen fragt nur mit Text", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  await page.getByRole("button", { name: "Compose" }).click();
  const dialog = page.getByTestId("mail-compose-dialog");
  const to = dialog.getByRole("combobox", { name: "To", exact: true });
  await expect(to).toBeFocused();
  // zwei Konten: Absender wählbar
  await expect(page.locator(".mail-composer-from")).toContainText(/From.*ann@work\.example/);
  // ohne Empfänger und mit kaputter Adresse: Grund am Feld, nichts gesendet
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(dialog.getByTestId("mail-composer").getByText("Add at least one recipient.")).toBeVisible();
  await to.fill("lena@northwind.example, not an address");
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(dialog.getByTestId("mail-composer").getByText("Not an email address: not an address")).toBeVisible();
  expect(await control(page, ({ c }) => c.sent.length, null)).toBe(0);
  await to.fill("Lena Hoffmann <lena@northwind.example>");
  await dialog.getByRole("button", { name: "Add Cc/Bcc" }).click();
  await dialog.getByRole("combobox", { name: "Cc", exact: true }).fill("tomas@northwind.example");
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
  await dialog.getByRole("combobox", { name: "To", exact: true }).fill("mara@northwind.example");
  await dialog.getByLabel("Subject").fill("Room plan");
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByTestId("mail-toast")).toHaveText("Saved to Drafts");
  await expect(dialog).toBeHidden();
  expect(await control(page, ({ c }) => c.drafts, null)).toMatchObject([{ subject: "Room plan" }]);
  await openView(page, "Drafts");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Room plan");
  await openView(page, "Inbox");

  // Weiterleiten: Empfänger leer, Betreff mit „Fwd:“, der Block mit der alten Mail im Text
  await row(page, "Contract draft v3").click();
  await page.getByTestId("mail-reader").getByRole("button", { name: "Forward" }).click();
  const inline = page.getByTestId("mail-composer");
  await expect(inline.getByRole("combobox", { name: "To", exact: true })).toBeFocused();
  await expect(inline.getByRole("combobox", { name: "To", exact: true })).toHaveValue("");
  await expect(inline.getByLabel("Subject")).toHaveValue("Fwd: Contract draft v3");
  await expect(inline.getByLabel("Message")).toHaveValue(/Forwarded message[\s\S]*Clause 7/);
  // Discard nimmt den Entwurf weg, Undo bringt ihn wieder (Astra, 26.12.2026)
  await inline.getByRole("combobox", { name: "To", exact: true }).fill("tomas@northwind.example");
  await inline.getByRole("button", { name: "Discard" }).click();
  await expect(inline).toHaveCount(0);
  await expect(page.getByTestId("mail-toast")).toContainText("Draft discarded");
  await page.getByTestId("mail-toast").getByRole("button", { name: /^Undo/ }).click();
  await expect(inline.getByLabel("Message")).toHaveValue(/Clause 7/);
  await inline.getByRole("button", { name: "Discard" }).click();
  await expect(inline).toHaveCount(0);
  await expect(page.getByTestId("mail-reader").getByRole("button", { name: "Forward", exact: true })).toBeVisible();
});

test("Mail-Signatur: Text und HTML bearbeiten (nur Tastatur), Vorschau beim Schreiben, gesendet unter dem Text und über dem Zitat", async ({ page, browserName }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  const dialog = page.getByTestId("mail-signature-dialog");
  const sent = () => control(page, ({ c }) => c.sent as { accountId: string; text: string; html?: string }[], null);

  // Reiner Text: Dialog aus dem Konto-Menü, das Feld hat den Fokus, ⌘↵ speichert
  await pickAccount(page, "Work signature…");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("ann@work.example");
  await expect(dialog.getByRole("button", { name: /Use for.*Default/ })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Signature", exact: true })).toBeFocused();
  await page.keyboard.insertText("Ann Lee\nNorthwind");
  await expect(page.getByTestId("mail-signature-empty")).toHaveCount(0);
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("mail-toast")).toHaveText("Signature saved");
  expect(await calls(page, "updateAccount")).toEqual([["work", { signature: { text: "Ann Lee\nNorthwind" } }]]);

  // Antwort: die Signatur steht als leise Vorschau unter dem Text und geht zwischen Text und Zitat hinaus
  await row(page, "Offsite planning").click();
  await expect(page.getByTestId("mail-message")).toHaveCount(6);
  await page.getByTestId("mail-reader").getByRole("button", { name: "Reply", exact: true }).click();
  const inline = page.getByTestId("mail-composer");
  await expect(inline.getByLabel("Message")).toBeFocused();
  await expect(page.getByTestId("mail-composer-signature-text")).toHaveText("Ann Lee\nNorthwind");
  await expect(inline.getByRole("checkbox", { name: "Signature" })).toBeChecked();
  // This fixture models an older server, without the delivery API. Ctrl/⌘+Enter sends immediately.
  await expect(inline.getByTestId("mail-delivery")).toHaveCount(0);
  await page.keyboard.insertText("Markers are on me this time.");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(page.getByTestId("mail-toast")).toHaveText("Sent");
  await expect.poll(async () => (await sent()).length).toBe(1);
  const first = (await sent())[0]!;
  expect(first.text).toMatch(/^Markers are on me this time\.\n\n-- \nAnn Lee\nNorthwind\n\nOn .+ wrote:\n> /);
  expect(first.html).toBeUndefined();
  await back(page);

  // HTML: nur mit der Tastatur – vom Feld zurück zum Umschalter, Pfeil nach rechts, weiter ins Code-Feld
  await pickAccount(page, "Work signature…");
  await expect(dialog.getByRole("textbox", { name: "Signature", exact: true })).toHaveValue("Ann Lee\nNorthwind");
  await expect(dialog.getByRole("textbox", { name: "Signature", exact: true })).toBeFocused();
  const where = () => page.evaluate(() => { const a = document.activeElement; return a ? `${a.getAttribute("role") ?? a.tagName.toLowerCase()}:${(a.getAttribute("aria-label") ?? a.textContent ?? "").trim().slice(0, 40)}` : "none"; });
  await page.keyboard.press("Shift+Tab");
  // WebKit hält es wie Safari: auf einer Seite (anders als im Fenster mit Fokusfalle) erreicht Tab nur Textfelder,
  // Knöpfe erst mit Option+Tab. Bleibt der Fokus im Feld, ist das dort der Tastaturweg zum Umschalter.
  if (browserName === "webkit" && (await where()).startsWith("textarea")) await page.keyboard.press("Alt+Shift+Tab");
  await expect.poll(where).toBe("radio:Plain text");
  await expect(dialog.getByRole("radio", { name: "Plain text" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "HTML" })).toBeChecked();
  const code = dialog.getByRole("textbox", { name: "HTML code", exact: true });
  await expect(code).toBeVisible();
  await code.focus();
  await page.keyboard.insertText(`${SIGNATURE_HTML}<script>document.body.insertAdjacentHTML("beforeend", "<p id=pwned>pwned</p>")</script>`);
  // Vorschau im abgeschotteten Rahmen: Tabelle, Logo, Link – das Skript läuft nicht
  const preview = page.frameLocator("[data-testid=mail-signature-preview]");
  await expect(page.getByTestId("mail-signature-preview")).toHaveAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
  await expect(preview.getByRole("link", { name: "northwind.example" })).toBeVisible();
  await expect(preview.locator("table")).toBeVisible();
  await expect(preview.getByRole("img", { name: "Northwind" })).toBeVisible();
  await expect(preview.locator("script, #pwned")).toHaveCount(0);
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(dialog).toBeHidden();
  expect((await calls(page, "updateAccount"))[1]).toEqual(["work", { signature: { text: "", html: expect.stringContaining("<script>") } }]);

  // Neue Mail: Vorschau im Rahmen; der Absender bestimmt die Signatur
  await page.keyboard.press("c");
  const compose = page.getByTestId("mail-compose-dialog");
  await expect(compose).toBeVisible();
  const frame = page.frameLocator("[data-testid=mail-composer-signature-frame]");
  await expect(frame.getByRole("link", { name: "northwind.example" })).toBeVisible();
  await expect(frame.getByRole("img", { name: "Northwind" })).toBeVisible();
  await expect(frame.locator("script, #pwned")).toHaveCount(0);
  await page.getByTestId("mail-composer-from").getByRole("button").click();
  await page.getByRole("menuitem", { name: "ann.lee@icloud.example" }).click();
  await expect(page.getByTestId("mail-composer-signature")).toHaveCount(0);
  await page.getByTestId("mail-composer-from").getByRole("button").click();
  await page.getByRole("menuitem", { name: "ann@work.example" }).click();
  await expect(page.getByTestId("mail-composer-signature-frame")).toBeVisible();
  await compose.getByRole("combobox", { name: "To", exact: true }).fill("lena@northwind.example");
  await compose.getByLabel("Subject").fill("Room plan");
  await compose.getByLabel("Message").fill("Hi Lena,\n\nplan is attached & <final>.");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(compose).toBeHidden();
  await expect.poll(async () => (await sent()).length).toBe(2);
  const second = (await sent())[1]!;
  expect(second.text).toMatch(/^Hi Lena,\n\nplan is attached & <final>\.\n\n-- \nAnn Lee/);
  expect(second.html).toContain(`<div><p>Hi Lena,</p><p>plan is attached &amp; &lt;final&gt;.</p><div class="signature"><table`);
  expect(second.html).toContain(`src="${SIGNATURE_LOGO}"`);
  expect(second.html).toContain('href="https://northwind.example"');
  expect(second.html).not.toMatch(/<script|pwned|<blockquote/);

  // Antwort mit HTML-Signatur: sie steht vor dem Zitat, das Zitat ist ein blockquote
  await row(page, "Offsite planning").click();
  await expect(page.getByTestId("mail-message")).toHaveCount(7);
  await page.getByTestId("mail-reader").getByRole("button", { name: "Reply", exact: true }).click();
  await expect(inline.getByLabel("Message")).toBeFocused();
  await page.keyboard.insertText("See you there.");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect.poll(async () => (await sent()).length).toBe(3);
  const third = (await sent())[2]!;
  expect(third.html).toMatch(/^<div><p>See you there\.<\/p><div class="signature"><table[\s\S]+<\/table><\/div><p>On .+ wrote:<\/p><blockquote>[\s\S]+<\/blockquote><\/div>$/);
  expect(third.text.indexOf("-- \n")).toBeLessThan(third.text.indexOf("wrote:"));
  await back(page);

  // Abgewählt: nichts wird angehängt, die Vorschau verschwindet
  await page.keyboard.press("c");
  await expect(compose).toBeVisible();
  const toggle = compose.getByRole("checkbox", { name: "Signature" });
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).not.toBeChecked();
  await expect(page.getByTestId("mail-composer-signature-frame")).toHaveCount(0);
  await compose.getByRole("combobox", { name: "To", exact: true }).fill("lena@northwind.example");
  await compose.getByLabel("Subject").fill("Short");
  await compose.getByLabel("Message").fill("No signature here.");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(compose).toBeHidden();
  await expect.poll(async () => (await sent()).length).toBe(4);
  expect((await sent())[3]).toMatchObject({ text: "No signature here." });
  expect((await sent())[3]!.html).toBeUndefined();

  // Aus den Konto-Einstellungen erreichbar; ein leeres Feld entfernt die Signatur; Esc schließt ohne zu speichern
  await pickAccount(page, "Work settings");
  await expect(page.getByTestId("mail-account-signature")).toContainText("HTML signature");
  await page.getByTestId("mail-account-signature").getByRole("button", { name: "Signature…" }).click();
  await expect(page.getByTestId("mail-account-dialog")).toHaveCount(0);
  await expect(dialog.getByRole("radio", { name: "HTML" })).toBeChecked();
  await expect(dialog.getByRole("textbox", { name: "HTML code", exact: true })).toBeFocused();
  await page.keyboard.press(`${MOD}+a`);
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("mail-signature-empty")).toContainText("Save to remove this signature.");
  await expect(page.getByTestId("mail-signature-preview")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await calls(page, "updateAccount")).toHaveLength(2);
  await pickAccount(page, "Work signature…");
  await expect(dialog.getByRole("textbox", { name: "HTML code", exact: true })).toBeFocused();
  await page.keyboard.press(`${MOD}+a`);
  await page.keyboard.press("Backspace");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(page.getByTestId("mail-toast")).toHaveText("Signature removed");
  expect((await calls(page, "updateAccount"))[2]).toEqual(["work", { signature: null }]);
  await page.keyboard.press("c");
  await expect(compose).toBeVisible();
  await expect(page.getByTestId("mail-composer-signature")).toHaveCount(0);
  expect(errors).toEqual([]);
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
  await expect(page.getByTestId("mail-empty")).toContainText("Your password and your mail stay on this Mac.");
  await expect(page.getByRole("button", { name: "Turn on local server" })).toBeVisible();
  await local({ status: "failed", error: "Node.js was not found." });
  await expect(page.getByTestId("mail-empty")).toContainText("The local server did not start. Node.js was not found.");
  await local({ status: "running", url: "http://127.0.0.1:47999", token: "t" });
  await expect(page.getByRole("heading", { name: "No mail account yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add account" })).toBeVisible();
});

test("Mail: Server zu alt, Fehler mit „Try again“, offline bleibt die Liste stehen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  // Home checks accounts before opening Mail. Fail the very first request as an old server would.
  await start(page, { accounts: 2, accountsError: { message: "Your Based server is too old for mail. Update it and try again.", status: 404 } }, { hash: "#home" });
  await page.evaluate(() => { location.hash = "#mail"; });
  await expect(screen(page)).toHaveAttribute("data-state", "server-too-old");
  await expect(page.getByTestId("mail-empty")).toContainText("Update your Based server");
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
  await openView(page, "Archive");
  await expect(page.getByTestId("mail-list-error")).toContainText("The mailbox is locked by another program.");
  await control(page, ({ c }) => { delete c.fail.threads; }, null);
  await page.getByTestId("mail-list-error").getByRole("button", { name: "Try again" }).click();
  await expect(rows(page).first()).toContainText("Old invoice");
  await openView(page, "Inbox");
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
  const firstRow = (await rows(page).first().boundingBox())!;
  await expect(page.getByTestId("mail-offline")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("mail-offline")).toHaveText("Offline · last loaded mail");
  await expect(rows(page).nth(3)).toBeVisible();
  // … und schiebt nichts: sie steht im Kopf neben dem Filter
  expect((await rows(page).first().boundingBox())!.y).toBe(firstRow.y);
  await control(page, ({ c }) => { delete c.fail.wait; }, null);
  await expect(page.getByTestId("mail-offline")).toHaveCount(0, { timeout: 15_000 });
});

test("Mail im kleinsten Fenster: die Lesefläche ersetzt die Liste, nichts läuft heraus", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  await expect(pane(page)).toHaveCount(0);
  expect(await noSideScroll(page)).toBe(true);
  // Für die Spalte des Bereichs ist hier kein Platz: die Postfächer stehen als Reiter im Kopf, die Leiste bleibt, wie sie ist
  await expect(side(page)).toBeHidden();
  await expect(page.getByTestId("mail-views")).toBeVisible();
  await openView(page, "Archive");
  await expect(rows(page).first()).toContainText("Old invoice");
  await openView(page, "Inbox");
  await expect(row(page, "Offsite planning")).toBeVisible();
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
  // Archivieren aus der Lesefläche: die nächste Unterhaltung rückt nach; Undo holt die archivierte zurück
  await page.keyboard.press("Enter");
  await page.getByTestId("mail-archive").click();
  await expect(pane(page).getByRole("heading", { name: /^Reminder about the upcoming maintenance/ })).toBeVisible();
  await expect(row(page, "Offsite planning")).toHaveCount(0);
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await back(page);
  await expect(row(page, "Offsite planning")).toBeVisible();

  await page.setViewportSize({ width: 800, height: 600 });
  await expect(page.getByTestId("mail-views")).toBeVisible();
  // Noch schmaler (eingeklappte Seitenleiste, z. B. eine Hälfte der geteilten Ansicht): ohne Leiste drei Reiter, die übrigen Ansichten stehen unter „More“; nichts in der Leiste überlappt oder bricht um
  await expect.poll(() => tabNames(page)).toEqual(["Inbox", "Flagged", "Drafts"]);
  const bar = await page.locator(".mail-bar > span").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; }));
  for (let i = 1; i < bar.length; i++) { expect(bar[i]!.left).toBeGreaterThanOrEqual(bar[i - 1]!.right - 1); expect(Math.abs(bar[i]!.top - bar[0]!.top)).toBeLessThanOrEqual(4); }
  await openView(page, "Archive");
  await expect(rows(page).first()).toContainText("Old invoice");
  await expect(page.getByTestId("mail-more").getByRole("button")).toHaveText("Archive");
  await openView(page, "Inbox");
  await expect(row(page, "Offsite planning")).toBeVisible();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(side(page)).toBeHidden();

  // Dialoge passen ins Fenster: die Aktionszeile ist ohne Rollen erreichbar, die Felder rollen
  await pickAccount(page, "Add account");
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
    const d = (await page.locator(".mail-fill").boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(d.y + d.height - 8);
  };
  await inside("Connect");
  await inside("Cancel");
  // Fehler am Server-Feld: steht dort, die Einstellungen bleiben offen
  await account.getByRole("textbox", { name: "IMAP server" }).fill("imap.nowhere.example");
  await account.getByLabel("Password", { exact: true }).fill("secret");
  await account.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByTestId("mail-server-settings").getByText("The IMAP server could not be reached.")).toBeVisible();
  // Getipptes geht nicht mit dem ersten Escape verloren
  await page.keyboard.press("Escape");
  await expect(account.getByText("Not saved yet. Press Esc again to discard.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(account).toHaveCount(0);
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
      // gekürzt wird mit Ellipse; im breiten Fenster darf der Betreff mit 150 Zeichen ganz dastehen, das Wort mit 200 nie
      const cut = await subject.evaluate((e) => ({ over: e.scrollWidth > e.clientWidth, ellipsis: getComputedStyle(e).textOverflow === "ellipsis" }));
      expect(cut.ellipsis).toBe(true);
      if (who === "Donaudampf" || size.width < 1728) expect(cut.over).toBe(true);
      expect((await subject.getAttribute("data-tip"))!.length).toBeGreaterThanOrEqual(150);
    }
    // Zeit und Anzahl sind nie gekürzt
    for (const t of await rows(page).locator(".mail-row-time").evaluateAll((els) => els.map((e) => e.scrollWidth <= e.clientWidth + 1))) expect(t).toBe(true);
    // Dauerhaft sichtbare Beschriftungen im Kopf (Reiter, Konto, Filter, Compose) sind nicht gekürzt
    for (const fits of await page.locator(".mail-head button, .mail-bar button, .mail-bar [role=tab]").evaluateAll((els) => els.map((e) => e.scrollWidth <= e.clientWidth + 1))) expect(fits).toBe(true);

    // Lesefläche: 150 Zeichen Betreff auf höchstens zwei Zeilen, ein Wort mit 200 Zeichen bricht um
    await row(page, "Donaudampf").click();
    const reader = page.getByTestId("mail-reader");
    await expect(reader.getByTestId("mail-text")).toContainText("That was one word.");
    const r = (await reader.boundingBox())!;
    for (const sel of [".mail-reader-subject", ".mail-text", ".mail-message", ".mail-reader-tools", ".mail-reader-col"]) {
      const b = (await reader.locator(sel).first().boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(r.x + r.width + 1);
      expect(b.x).toBeGreaterThanOrEqual(r.x - 1);
    }
    const subject = reader.locator(".mail-reader-subject");
    expect(await subject.evaluate((e) => e.getBoundingClientRect().height <= parseFloat(getComputedStyle(e).lineHeight) * 2 + 6)).toBe(true);
    expect((await subject.getAttribute("data-tip"))!.length).toBe(200);
    expect(await reader.locator(".mail-reader-scroll").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    // Die Leiste der Lesefläche steht über dem Betreff; Position und Werkzeuge überlappen nicht
    const tools = (await reader.locator(".mail-reader-tools").boundingBox())!;
    const sb = (await subject.boundingBox())!;
    const next = (await page.getByTestId("mail-next").boundingBox())!;
    expect(tools.y + tools.height).toBeLessThanOrEqual(sb.y + 1);
    expect(next.x + next.width).toBeLessThanOrEqual(tools.x + 1);
    // Die Lesespalte bleibt schmal und steht in der Mitte, auch im breiten Fenster
    const col = (await reader.locator(".mail-reader-col").boundingBox())!;
    expect(col.width).toBeLessThanOrEqual(46 * 16 + 1);
    expect(Math.abs(col.x - r.x - (r.x + r.width - col.x - col.width))).toBeLessThanOrEqual(18);
    await page.keyboard.press("Escape");
  }
});

test("Mail: Feinschliff – Kanten, Höhen, Klickflächen, Tastenkürzel in der Übersicht", async ({ page }) => {
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("based.showAreaKeys", "true"); });
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
  // „Compose“ steht im Kopf des Bereichs; darunter Titel, Filter und Suchfeld auf einer Linie, alles md = 32
  const field = await box(".mail-search .astryx-text-input"), compose = (await page.getByRole("button", { name: "Compose" }).boundingBox())!;
  expect(Math.round(field.height)).toBe(32);
  expect(Math.round(compose.height)).toBe(32);
  const topbar = (await page.getByTestId("area-topbar").boundingBox())!;
  expect(compose.y + compose.height).toBeLessThanOrEqual(topbar.y + topbar.height);
  // Ansichten und Konten stehen in der Leiste (Zeilen 32 px)
  const sw = await box("[data-testid=mail-filter]");
  expect(Math.round(sw.height)).toBe(32);
  expect(Math.abs(field.y - sw.y)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("mail-views")).toHaveCount(0);
  await expect(page.getByTestId("mail-account-menu")).toHaveCount(0);
  for (const h of await side(page).getByRole("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBe(32);
  // Die Ansicht steht im Kopf des Bereichs, nicht noch einmal über der Liste (Elija 01.01.2027)
  await expect(page.getByTestId("area-topbar").getByRole("heading", { level: 1 })).toHaveText("Inbox");
  await expect(page.getByTestId("mail-list").getByRole("heading", { name: "Inbox" })).toHaveCount(0);
  // Eine Kante: Filter, Gruppenüberschrift, und Absender beginnen an derselben Stelle
  const edge = sw.x;
  for (const sel of [".mail-group .t-meta", ".mail-row-names"]) expect(Math.abs((await box(sel)).x - edge)).toBeLessThanOrEqual(1);
  // Der Punkt „ungelesen“ steht mittig neben dem Absender, in seiner eigenen Spalte links davon
  const dot = await box(".mail-row[data-unread] .mail-row-dot"), from = await box(".mail-row[data-unread] .mail-row-names");
  expect(Math.abs(dot.y + dot.height / 2 - (from.y + from.height / 2))).toBeLessThanOrEqual(2);
  expect(dot.x + dot.width).toBeLessThanOrEqual(from.x);
  // Zeit in Tabellenziffern
  expect(await page.locator(".mail-row-time").first().evaluate((e) => getComputedStyle(e).fontVariantNumeric)).toContain("tabular-nums");
  // Tastenhinweise am Fuß der Fläche, als Tastenkappen (Halten von ⌘: e2e/action-keys.spec.ts)
  await expect(page.getByTestId("mail-keys")).toHaveText(/J\s*K\s*move.*(?:Enter|↩)\s*open.*E\s*archive.*N\s*compose/);
  expect(await page.getByTestId("mail-keys").locator(".keycap").count()).toBe(7);

  await row(page, "Offsite planning").click();
  const reader = page.getByTestId("mail-reader");
  await expect(reader.getByTestId("mail-message")).toHaveCount(6);
  // Betreff und Text der Nachrichten auf einer linken Kante
  const subject = await box(".mail-reader-subject"), sender = await box(".mail-message[data-open=true] .mail-message-from");
  expect(Math.abs(subject.x - sender.x)).toBeLessThanOrEqual(1);
  // „Details“ ist nie gekürzt, die Empfängerzeile nutzt den Platz bis dorthin
  expect(await reader.getByRole("button", { name: "Details" }).evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  // Icon-Knöpfe: Name, Tooltip mit Kürzel, mindestens 24 px
  for (const [id, tip] of [["mail-archive", "Archive (E)"], ["mail-trash", "Move to Trash (⌫)"], ["mail-unread", "Mark as unread (U)"], ["mail-flag", "Flag (L)"]] as const) {
    const b = page.getByTestId(id);
    expect((await b.boundingBox())!.width).toBeGreaterThanOrEqual(24);
    expect(await b.getAttribute("aria-label")).toBeTruthy();
    await b.hover();
    await expect(page.getByRole("tooltip").filter({ hasText: tip }).or(page.locator(".nf-tip", { hasText: tip })).first()).toBeVisible();
  }
  await page.mouse.move(1, 1);

  // Antwort: „Cc/Bcc“ steht auf der Höhe des Feldes „To“, nicht der Beschriftung
  await page.keyboard.press("Shift+r");
  const composer = page.getByTestId("mail-composer");
  await expect(composer).toHaveAttribute("data-mode", "replyAll");
  await expect(composer.getByRole("group", { name: "To", exact: true })).toContainText(/Tomás Ortega.*Mara Lindqvist.*Lena Hoffmann/);
  const toField = await box(".mail-composer-to .astryx-token"), cc = (await composer.getByRole("button", { name: "Add Cc/Bcc" }).boundingBox())!;
  expect(Math.abs(toField.y + toField.height / 2 - (cc.y + cc.height / 2))).toBeLessThanOrEqual(2);
  // Die Einfügemarke steht am Anfang, über dem Zitat
  expect(await composer.getByLabel("Message").evaluate((e) => (e as HTMLTextAreaElement).selectionStart)).toBe(0);
  // eine primäre Aktion: Send
  const primaries = () => page.locator(":is([data-testid=mail-screen], [data-testid=area-topbar]) button").evaluateAll((els) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--button)";
    document.body.append(probe);
    const ink = getComputedStyle(probe).color;
    probe.remove();
    return els.filter((e) => e.checkVisibility({ visibilityProperty: true }) && getComputedStyle(e).backgroundColor === ink).map((e) => (e as HTMLElement).innerText.trim());
  });
  expect(await primaries()).toEqual(["Send"]);
  // Schreiben als Blatt: eine Fläche, „To“ und „Subject“ als Zeilen mit leiser Beschriftung davor, ohne eigene Fläche und ohne Rahmen
  const sheet = await box(".mail-sheet");
  for (const name of ["To", "Subject"]) {
    const input = composer.getByRole(name === "To" ? "combobox" : "textbox", { name, exact: true });
    const label = composer.locator(".mail-line label", { hasText: name });
    const ib = (await input.boundingBox())!, lb = (await label.boundingBox())!;
    expect(lb.x + lb.width).toBeLessThanOrEqual(ib.x);
    expect(Math.abs(lb.y + lb.height / 2 - (ib.y + ib.height / 2))).toBeLessThanOrEqual(2);
    expect(ib.x).toBeGreaterThan(sheet.x);
    await input.focus();
    expect(await input.evaluate((e) => { const w = e.closest(".astryx-text-input, .astryx-tokenizer")!; const cs = getComputedStyle(w); return [cs.backgroundColor, cs.boxShadow]; })).toEqual(["rgba(0, 0, 0, 0)", "none"]);
  }
  await expect(composer.locator(".mail-composer-send .keycap")).toHaveCount(1);
  await page.keyboard.press("Escape");
  // In der Liste gibt es keine gefüllte Fläche: „Compose“ steht umrandet in der Kopfzeile
  await back(page);
  expect(await primaries()).toEqual([]);
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "Compose" })).toBeVisible();
  await row(page, "Offsite planning").focus();

  // Übersicht der Tastenkürzel nennt den Abschnitt „Mail“
  await page.keyboard.press(`${MOD}+Shift+/`);
  const overview = page.getByRole("dialog").filter({ hasText: "Keyboard shortcuts" });
  // die gemeinsamen Listen-Tasten stehen unter „Lists“, nicht noch einmal unter „Mail“
  await expect(overview.getByText("Next or previous conversation")).toHaveCount(0);
  await expect(overview.getByText("Next or previous row").first()).toBeVisible();
  await expect(overview.getByText("Reply, reply all, forward")).toBeVisible();
  await expect(overview.getByText("Move to Trash", { exact: true })).toBeVisible();
});

test("Mail-Liste: eine Zeile je Unterhaltung – gleiche Höhe, Zeit auf einer Kante, nichts verschiebt sich", async ({ page }) => {
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("based.showAreaKeys", "true"); });
  // breit genug, dass neben der Spalte des Bereichs der Absender seine volle Breite hat
  await page.setViewportSize({ width: 1728, height: 1000 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  // Die VirtualList tauscht beim Verkleinern Zeilen aus. Im selben DOM-Durchlauf
  // die aktuellen Zeilen finden und samt Uhrzeit messen.
  const geometry = () => page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("[data-testid=mail-row]"), (e) => {
    const edges = (el: Element) => {
      const b = el.getBoundingClientRect();
      return { left: Math.round(b.left * 2) / 2, right: Math.round(b.right * 2) / 2, top: Math.round(b.top * 2) / 2 };
    };
    const b = e.getBoundingClientRect();
    const subject = edges(e.querySelector(".mail-row-subject")!);
    const time = e.querySelector(".mail-row-time")!;
    return {
      id: e.dataset.thread!, height: b.height, top: b.top,
      names: edges(e.querySelector(".mail-row-names")!).left, subject: subject.left, subjectTop: subject.top,
      time: edges(time).right, timeFits: time.scrollWidth <= time.clientWidth + 1, end: edges(e.querySelector(".mail-row-end")!),
    };
  }));
  // Das erste Bild der VirtualList zeigt nur das Fenster, ihr Vorrat von acht Zeilen kommt danach. Erst mit ihm steht
  // fest, welche Zeilen es gibt; eine angeschnittene Zeile am unteren Rand kann ihn um eine verkürzen.
  const reserve = () => page.locator(".mail-rows").evaluate((list) => {
    const last = list.firstElementChild!.lastElementChild!.getBoundingClientRect();
    return (last.bottom - list.getBoundingClientRect().bottom) / last.height;
  });
  await expect.poll(reserve).toBeGreaterThanOrEqual(7);
  const before = await geometry();
  expect(before.length).toBeGreaterThan(10);
  // jede Zeile so hoch wie `control-lg`, Absender, Betreff und Zeit je auf einer Kante
  for (const key of ["height", "names", "subject", "time"] as const) expect(new Set(before.map((b) => b[key])).size, key).toBe(1);
  expect(before[0]!.height).toBe(40);
  // eine Zeile: Absender, Betreff, Vorschau und Zeit stehen auf derselben Grundlinie
  const first = rows(page).first();
  const tops = await first.evaluate((e) => [".mail-row-names", ".mail-row-subject", ".mail-row-snippet"].map((s) => { const b = e.querySelector(s)!.getBoundingClientRect(); return Math.round(b.top + b.height / 2); }));
  expect(new Set(tops).size).toBe(1);
  // ungelesen: Absender und Betreff kräftiger, gelesen normal; die Vorschau immer leise
  const weight = (r: ReturnType<typeof row>, sel: string) => r.locator(sel).evaluate((e) => getComputedStyle(e).fontWeight);
  expect([await weight(first, ".mail-row-names"), await weight(first, ".mail-row-subject"), await weight(first, ".mail-row-snippet")]).toEqual(["650", "650", "400"]);
  expect([await weight(rows(page).nth(1), ".mail-row-names"), await weight(rows(page).nth(1), ".mail-row-subject")]).toEqual(["400", "400"]);

  // Überfahren: die Werkzeuge stehen auf dem Platz der Zeit, nichts wird breiter, höher oder rückt
  const target = row(page, "Offsite planning");
  await target.hover();
  await expect(target.getByTestId("mail-row-actions")).toBeVisible();
  await expect.poll(() => target.getByTestId("mail-row-actions").evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
  expect(await target.locator(".mail-row-time").evaluate((e) => getComputedStyle(e).visibility)).toBe("hidden");
  expect(await geometry()).toEqual(before);
  const end = (await target.locator(".mail-row-end").boundingBox())!;
  for (const b of await target.getByTestId("mail-row-actions").getByRole("button").all()) {
    const box = (await b.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(end.x - 0.5);
    expect(box.x + box.width).toBeLessThanOrEqual(end.x + end.width + 0.5);
    expect(box.width).toBeGreaterThanOrEqual(24);
  }
  // Werkzeuge gibt es nur an der Zeile unter dem Zeiger (und der mit dem Tastatur-Zeiger): Tab läuft nicht durch alle Zeilen
  expect(await page.getByTestId("mail-row-actions").count()).toBe(1);
  await page.mouse.move(1, 1);
  await expect(page.getByTestId("mail-row-actions")).toHaveCount(0);

  // gelesen ↔ ungelesen: nur das Gewicht ändert sich, keine Kante
  await page.keyboard.press("j");
  await expect.poll(() => focusedThread(page)).toBe(before[0]!.id);
  await page.keyboard.press("u");
  await expect(first).not.toHaveAttribute("data-unread", "");
  await page.mouse.move(1, 1);
  const read = await geometry();
  expect(read.map(({ id, height, top, names, subject, subjectTop, end: e }) => ({ id, height, top, names, subject, subjectTop, e }))).toEqual(before.map(({ id, height, top, names, subject, subjectTop, end: e }) => ({ id, height, top, names, subject, subjectTop, e })));
  expect(await weight(first, ".mail-row-names")).toBe("400");
  await page.keyboard.press("u");
  await expect(first).toHaveAttribute("data-unread", "");

  // Tastenhinweise: in jeder Breite da, in einer leeren Liste nur Schreiben und Suchen
  await expect(page.getByTestId("mail-keys")).toBeVisible();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.getByTestId("mail-keys")).toBeVisible();
  // … dort bleibt die Zeile einzeilig, der Absender wird schmaler
  const narrow = await geometry();
  expect(narrow.length).toBeGreaterThan(10);
  for (const b of narrow) expect(b.height, b.id).toBe(40);
  expect(narrow[0]!.subject - narrow[0]!.names).toBeLessThan(before[0]!.subject - before[0]!.names);
  // (die Hülle hält 900 px ein; schmaler wird der Bereich erst mit einer breiteren Seitenleiste – hier nachgestellt)
  await screen(page).evaluate((e) => { e.style.maxWidth = "30rem"; });
  await expect(rows(page).first().locator(".mail-row-snippet")).toBeHidden();
  const compact = await geometry();
  expect(compact.length).toBeGreaterThan(10);
  for (const b of compact) {
    expect(b.height, b.id).toBe(40);
    expect(b.timeFits, b.id).toBe(true);
  }
  expect(await noSideScroll(page)).toBe(true);
  await screen(page).evaluate((e) => { e.style.maxWidth = ""; });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.getByRole("searchbox", { name: "Search mail" }).fill("no such mail anywhere");
  await expect(page.getByTestId("mail-list-empty")).toContainText("No matches");
  await expect(page.getByTestId("mail-keys")).not.toContainText("archive");
});

// 24.12.2026: neben der Lesefläche war die Überschrift so hoch wie eine dreizeilige Unterhaltung, über „Today“ stand eine Lücke.
test("Mail list beside the reader: the first date heading sits right under the search field", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2, extra: 40 }, { layout: "split" });
  await expect(rows(page).first()).toBeVisible();
  const list = (await page.locator(".mail-rows").boundingBox())!;
  const today = (await page.getByTestId("mail-group").first().locator(".t-meta").boundingBox())!;
  const first = (await rows(page).first().boundingBox())!;
  expect(today.y).toBeGreaterThanOrEqual(list.y);
  expect(today.y - list.y).toBeLessThan(20);
  expect(first.y).toBeGreaterThanOrEqual(today.y + today.height);
  // Bis ans Ende rollen und mit den Pfeilen zurück: die Rechnung stimmt an beiden Enden.
  // Zeilen, die zum ersten Mal erscheinen, werden erst dann gemessen: danach geht es noch ein Stück weiter.
  await expect(async () => {
    await page.locator(".mail-rows").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(rows(page).last()).toBeInViewport({ ratio: 0.9, timeout: 500 });
  }).toPass({ timeout: 10_000 });
});

test("Mail-Liste: Datumsgruppen Today, Yesterday, This week, Last week, dann der Monat", async ({ page }) => {
  // Freitag, 11. Dezember 2026, 15 Uhr: die Attrappe verteilt ihre Mails von dort rückwärts bis in den November.
  await page.clock.setFixedTime(new Date(2026, 11, 11, 15, 0));
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2, extra: 40 });
  await expect(rows(page).first()).toBeVisible();
  // die erste Überschrift steht über der ersten Zeile
  const firstGroup = (await page.getByTestId("mail-group").first().boundingBox())!, firstRow = (await rows(page).first().boundingBox())!;
  await expect(page.getByTestId("mail-group").first()).toHaveText("Today");
  expect(firstGroup.y + firstGroup.height).toBeLessThanOrEqual(firstRow.y + 1);
  // Gruppenüberschrift in `meta` (12 px, muted), nicht anklickbar
  expect(await page.getByTestId("mail-group").first().locator(".t-meta").evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBe(12);
  // unter jeder Überschrift die passenden Tage
  const seen: string[] = [];
  const under: Record<string, Set<string>> = {};
  for (let i = 0; i < 14; i++) {
    const items = await page.locator(".mail-rows [data-testid=mail-group], .mail-rows [data-testid=mail-row]").evaluateAll((els) => els.map((e) => ({ group: (e as HTMLElement).dataset.testid === "mail-group", text: e.textContent ?? "", top: e.getBoundingClientRect().top, day: e.querySelector("time")?.dateTime.slice(0, 10) ?? "" })).sort((a, b) => a.top - b.top));
    let current: string | undefined;
    for (const it of items) {
      if (it.group) { current = it.text; if (!seen.includes(current)) seen.push(current); } else if (current) (under[current] ??= new Set()).add(it.day);
    }
    await page.locator(".mail-rows").evaluate((el) => { el.scrollTop += el.clientHeight - 80; });
    await page.waitForTimeout(150);
  }
  expect(seen).toEqual(["Today", "Yesterday", "This week", "Last week", "November"]);
  const local = (iso: string) => new Date(iso);
  expect([...under.Today!]).toEqual(["2026-12-11"]);
  expect([...under.Yesterday!]).toEqual(["2026-12-10"]);
  for (const d of under["This week"]!) { expect(local(d) >= local("2026-12-07")).toBe(true); expect(local(d) <= local("2026-12-09")).toBe(true); }
  for (const d of under["Last week"]!) { expect(local(d) >= local("2026-11-30")).toBe(true); expect(local(d) <= local("2026-12-06")).toBe(true); }
  for (const d of under.November!) expect(d < "2026-11-30").toBe(true);
  // j/k überspringen die Überschriften
  await page.locator(".mail-rows").evaluate((el) => { el.scrollTop = 0; });
  // warten, bis die Liste wieder oben steht (WebKit zeichnet die Zeilen nach dem Rollen später)
  await expect(page.getByTestId("mail-group").first()).toHaveText("Today");
  await expect(rows(page).first()).toHaveAttribute("data-thread", "t-numbers");
  const ids = await rows(page).evaluateAll((els) => els.slice(0, 9).map((e) => (e as HTMLElement).dataset.thread!));
  for (const id of ids) { await page.keyboard.press("j"); await expect.poll(() => focusedThread(page)).toBe(id); }
});

test("Mail-Liste: Werkzeuge an der Zeile – archivieren, löschen, gelesen, markieren, ohne zu öffnen", async ({ page, browserName }) => {
  const nextControl = process.platform === "darwin" && browserName === "webkit" ? "Alt+Tab" : "Tab";
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  const contract = row(page, "Contract draft v3");
  await contract.hover();
  const tools = contract.getByTestId("mail-row-actions");
  await expect(tools.getByRole("button")).toHaveCount(4);
  // Name und Tooltip mit Taste
  for (const [id, name, tip] of [["mail-row-archive", "Archive", "Archive (E)"], ["mail-row-trash", "Move to Trash", "Move to Trash (⌫)"], ["mail-row-unread", "Mark as unread", "Mark as unread (U)"], ["mail-row-flag", "Remove flag", "Remove flag (L)"]] as const) {
    const b = contract.getByTestId(id);
    await expect(b).toHaveAttribute("aria-label", name);
    await b.hover();
    await expect(page.getByRole("tooltip").filter({ hasText: tip }).or(page.locator(".nf-tip", { hasText: tip })).first()).toBeVisible();
  }
  // gelesen ↔ ungelesen und Markierung: die Unterhaltung bleibt zu
  await contract.getByTestId("mail-row-unread").click();
  await expect(contract).toHaveAttribute("data-unread", "");
  await expect(contract.getByTestId("mail-row-unread")).toHaveAttribute("aria-label", "Mark as read");
  await contract.getByTestId("mail-row-unread").click();
  await expect(contract).not.toHaveAttribute("data-unread", "");
  await contract.getByTestId("mail-row-flag").click();
  await expect(contract.locator("[data-glyph=flag]")).toHaveCount(0);
  await contract.getByTestId("mail-row-flag").click();
  await expect(contract.locator("[data-glyph=flag]")).toHaveCount(1);
  await expect(pane(page)).toHaveCount(0);
  // archivieren und löschen: die Zeile ist weg, die Liste bleibt, Undo holt sie zurück
  await contract.getByTestId("mail-row-archive").click();
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  await expect(page.getByTestId("mail-toast")).toContainText("Archived");
  await expect(pane(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#mail$/);
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Contract draft v3")).toBeVisible();
  await row(page, "Contract draft v3").hover();
  await row(page, "Contract draft v3").getByTestId("mail-row-trash").click();
  await expect(page.getByTestId("mail-toast")).toContainText("Moved to Trash");
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Contract draft v3")).toBeVisible();
  // Tastatur: von der Zeile führt Tab zu ihren Werkzeugen; Enter löst dort das Werkzeug aus und öffnet nicht
  await page.mouse.move(1, 1);
  await row(page, "Contract draft v3").focus();
  await page.keyboard.press(nextControl);
  const select = row(page, "Contract draft v3").getByTestId("mail-row-select");
  await expect(select).toBeFocused();
  await expect(select).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press(nextControl);
  await expect(row(page, "Contract draft v3").getByTestId("mail-row-archive")).toBeFocused();
  expect(await page.evaluate(() => document.querySelectorAll(":focus-visible").length)).toBe(1);
  await page.keyboard.press("Enter");
  await expect(row(page, "Contract draft v3")).toHaveCount(0);
  await expect(pane(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Mail: Bilder laden von selbst über den Based-Server, das Gerät fragt nie beim Absender an; abschaltbar unter More", async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  const requests: string[] = [];
  page.on("request", (r) => { if (/weeklybrief\.example/.test(r.url())) requests.push(r.url()); });
  await start(page, { accounts: 2, imageProxy: true });
  await row(page, "The Weekly Brief").click();
  const reader = pane(page);
  const frame = reader.getByTestId("mail-frame");
  const inside = page.frameLocator("[data-testid=mail-frame]");
  // Die Bilder stehen ohne Rückfrage da, als Daten vom Server; der Hinweis entfällt
  await expect(inside.getByAltText("The Weekly Brief")).toHaveAttribute("src", /^data:image\/gif;base64,/);
  await expect(reader.getByTestId("mail-images-banner")).toHaveCount(0);
  expect(await frame.getAttribute("srcdoc")).toContain("img-src data:;");
  // Das Zählpixel wurde nicht geholt, auch nicht über den Server
  const asked = (await calls(page, "images")).flatMap((a) => a[0] as string[]);
  expect(asked).toEqual(["https://weeklybrief.example/head.png", "https://weeklybrief.example/photo.jpg"]);
  expect(await frame.getAttribute("srcdoc")).toContain("data-blocked-src=\"https://weeklybrief.example/open.gif?u=8841\"");
  await page.waitForTimeout(300);
  expect(requests).toEqual([]);
  // Abschalten: der Hinweis steht wieder da, „Load images“ holt sie weiter über den Server
  await back(page);
  await areaMore(page, /Ask before loading images/);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await row(page, "The Weekly Brief").click();
  const banner = reader.getByTestId("mail-images-banner");
  await expect(banner).toContainText("Images are blocked");
  expect(await calls(page, "images")).toEqual([]);
  await banner.getByRole("button", { name: "Load images" }).click();
  await expect(inside.getByAltText("A desk by a window")).toHaveAttribute("src", /^data:image\/gif;base64,/);
  await expect(banner).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test("Mail: hinter einem langen Betreff bleibt kein Stummel vom Textanfang stehen", async ({ page }) => {
  for (const width of [1280, 900, 700]) {
    await page.setViewportSize({ width, height: 820 });
    await start(page, { accounts: 2 });
    await expect(rows(page).first()).toBeVisible();
    const stubs = await page.locator(".mail-row-snippet").evaluateAll((all) => all.flatMap((el) => {
      const box = el.getBoundingClientRect(), line = el.parentElement!.getBoundingClientRect();
      const shown = box.width > 0 && box.top < line.bottom - 1;
      return shown && box.width < 70 && el.textContent ? [`${el.textContent.slice(0, 20)}: ${Math.round(box.width)}`] : [];
    }));
    expect(stubs, `${width} px`).toEqual([]);
    // Der Betreff bleibt auf seiner Zeile sichtbar
    await expect(row(page, "The Weekly Brief").locator(".mail-row-subject")).toBeVisible();
  }
});

test("Mail: Höhen in vh lassen den Rahmen nicht endlos wachsen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  // Newsletter mit Höhe in vh: jede gemeldete Höhe machte den Inhalt wieder höher
  await page.evaluate(() => {
    const api = (window as unknown as { __based: { mailApi: { thread(id: string): Promise<{ messages: { html?: string }[] }> } } }).__based.mailApi;
    const thread = api.thread.bind(api);
    api.thread = async (id) => { const t = await thread(id); for (const m of t.messages) if (m.html) m.html = `<div style="height:110vh;padding:20px">${m.html}</div>`; return t; };
  });
  await row(page, "The Weekly Brief").click();
  const frame = pane(page).getByTestId("mail-frame");
  await expect(frame).toHaveAttribute("data-fit", "");
  const height = async () => Math.round((await frame.boundingBox())!.height);
  await page.waitForTimeout(1500);
  const settled = await height();
  expect(settled).toBeLessThan(4000);
  await page.waitForTimeout(700);
  expect(await height()).toBe(settled);
});

test("Mail: nach einem Klick in den Text einer HTML-Mail gelten die Tasten der Lesefläche weiter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await row(page, "The Weekly Brief").click();
  await page.frameLocator("[data-testid=mail-frame]").getByRole("heading", { name: "Five ideas for calmer mornings" }).click();
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await expect(row(page, "The Weekly Brief")).toBeVisible();
});

test("Mail: ⌘ halten zeigt die Tasten auch nach einem Klick in den Text einer HTML-Mail", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await row(page, "The Weekly Brief").click();
  await page.frameLocator("[data-testid=mail-frame]").getByRole("heading", { name: "Five ideas for calmer mornings" }).click();
  const apple = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent));
  const key = apple ? "Meta" : "Control";
  const cap = pane(page).locator("[data-mail-compose=reply] .keycap").first();
  await expect(cap).toBeHidden();
  await page.keyboard.down(key);
  await expect(page.locator(":root[data-show-keys]")).toHaveCount(1);
  await expect(cap).toBeVisible();
  await page.keyboard.up(key);
  await expect(page.locator(":root[data-show-keys]")).toHaveCount(0);
  await expect(cap).toBeHidden();
});

test("Mail-Liste: die Auswahl steht über der Liste, als Kästchen und ruhige Fläche ohne Rahmen je Zeile", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await rows(page).nth(0).click({ modifiers: ["ControlOrMeta"] });
  await rows(page).nth(1).click({ modifiers: ["ControlOrMeta"] });
  const bar = page.getByTestId("mail-picked");
  // elements.md, Ordnung der Knöpfe: Aktionen einer Auswahl stehen über der Liste, nie darunter; eine Zeile, nichts umgebrochen
  const [barBox, first] = [await bar.boundingBox(), await rows(page).first().boundingBox()];
  expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(first!.y);
  expect(barBox!.height).toBeLessThanOrEqual(48);
  // im kleinen Fenster: oben Anzahl und „Clear“, darunter alle Aktionen in einer Zeile
  await page.setViewportSize({ width: 900, height: 600 });
  await expect.poll(async () => (await bar.boundingBox())!.height).toBeLessThanOrEqual(80);
  const ys = async (name: string | RegExp) => Math.round((await bar.getByRole("button", { name }).boundingBox())!.y);
  expect(await ys("Archive")).toBe(await ys(/Export/));
  expect(await ys("Clear")).toBeLessThan(await ys("Archive"));
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(page.locator(".mail-foot [data-testid=mail-picked]")).toHaveCount(0);
  expect(await rows(page).first().evaluate((e) => getComputedStyle(e).boxShadow)).toBe("none");
  await expect(rows(page).first().locator(".mail-check[data-on]")).toBeVisible();
  await expect(rows(page).nth(2).locator(".mail-check[data-on]")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) test(`Mail neben der Lesefläche: die Auswahl steht rechts an der Stelle der Mail, die Liste verschiebt sich nicht (${theme})`, async ({ page, browserName }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 }, { theme, layout: "split" });
  await expect(rows(page).first()).toBeVisible();
  const top = (await rows(page).first().boundingBox())!.y;
  await rows(page).nth(0).click({ modifiers: ["ControlOrMeta"] });
  await rows(page).nth(2).click({ modifiers: ["Shift"] });
  const side = page.getByTestId("mail-reader-picked");
  await expect(side).toContainText("3 conversations selected");
  await expect(page.getByTestId("mail-picked-count")).toHaveText("3 selected");
  expect((await rows(page).first().boundingBox())!.y).toBe(top);
  // Die Aktionen stehen rechts von der Liste, keine in ihrem Fuß
  const [bar, list] = [await side.getByTestId("mail-picked").boundingBox(), await page.locator(".mail-rows").boundingBox()];
  expect(bar!.x).toBeGreaterThanOrEqual(list!.x + list!.width);
  await expect(page.locator(".mail-list [data-testid=mail-picked]")).toHaveCount(0);
  await page.mouse.move(1, 1);
  const axe = await new AxeBuilder({ page }).include("[data-testid=mail-screen]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.flatMap((v) => v.nodes.map((n) => `${v.id} – ${n.target.join(" ")}`))).toEqual([]);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") for (const size of [SIZES[0], SIZES[2]]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/screens/web-mail-split-picked-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
  // Archivieren gilt für alle drei; danach steht rechts wieder der leere Platz der Lesefläche
  await side.getByRole("button", { name: "Archive" }).click();
  await expect(page.getByTestId("mail-toast")).toContainText("Archived 3 conversations");
  await expect(side).toHaveCount(0);
  // Bei offener Mail: ⌘-Klick auf eine zweite Zeile zeigt die Auswahl, Esc leert sie und die Mail steht wieder da
  await rows(page).nth(0).click();
  await expect(pane(page)).toBeVisible();
  await rows(page).nth(1).click({ modifiers: ["ControlOrMeta"] });
  await expect(side).toBeVisible();
  await expect(pane(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(side).toHaveCount(0);
  await expect(pane(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test("Mail-Liste: Mehrfachauswahl – x, ⌘-Klick, ⇧-Klick; Sammelaktionen mit einem Undo, Esc leert", async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 });
  await expect(rows(page).first()).toBeVisible();
  const picked = page.getByTestId("mail-picked");
  // x nimmt die Zeile mit dem Zeiger, j geht weiter, x nimmt die nächste
  await rows(page).first().focus();
  await page.keyboard.press("x");
  await expect(rows(page).nth(0)).toHaveAttribute("data-picked", "");
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  await expect(picked).toContainText("2 selected");
  await expect(page.getByTestId("mail-keys")).toHaveCount(0);
  await expect(pane(page)).toHaveCount(0);
  // Esc leert die Auswahl, die Hinweise stehen wieder (mit „X select“)
  await page.keyboard.press("Escape");
  await expect(picked).toHaveCount(0);
  await expect(page.getByTestId("mail-keys")).toContainText("select");
  // ⌘-Klick und ⇧-Klick: auswählen statt öffnen
  await rows(page).nth(0).click({ modifiers: ["ControlOrMeta"] });
  await rows(page).nth(2).click({ modifiers: ["Shift"] });
  await expect(picked).toContainText("3 selected");
  await expect(pane(page)).toHaveCount(0);
  const subjects = await page.locator(".mail-row[data-picked] .mail-row-subject").allTextContents();
  expect(subjects).toHaveLength(3);
  // gelesen für alle, dann e archiviert alle drei mit einem Hinweis; ein Undo holt alle zurück
  await picked.getByRole("button", { name: /Mark (read|unread)/ }).click();
  await page.keyboard.press("e");
  await expect(page.getByTestId("mail-toast")).toContainText("Archived 3 conversations");
  for (const t of subjects) await expect(row(page, t)).toHaveCount(0);
  await expect(picked).toHaveCount(0);
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  for (const t of subjects) await expect(row(page, t)).toBeVisible();
  expect((await calls(page, "move")).filter((a) => a[1] === "archive")).toHaveLength(3);
  // ⌘A wählt alle geladenen, „Clear“ leert
  await rows(page).first().focus();
  await page.keyboard.press("ControlOrMeta+a");
  const all = await page.locator(".mail-rows").getAttribute("aria-label");
  await expect(picked).toContainText(`${/(\d+) conversations/.exec(all ?? "")?.[1]} selected`);
  await picked.getByRole("button", { name: "Clear" }).click();
  await expect(picked).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Mail: die Lesefläche ersetzt die Liste – Position, Blättern, Adresse; „Back“ stellt Rollposition und Zeile wieder her", async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2, extra: 40 });
  await expect(rows(page).first()).toBeVisible();
  const list = page.locator(".mail-rows");
  await list.evaluate((el) => { el.scrollTop = 620; });
  await page.waitForTimeout(150);
  // eine Zeile mitten im sichtbaren Teil
  const pick = await rows(page).evaluateAll((els) => { const box = document.querySelector(".mail-rows")!.getBoundingClientRect(); const e = els.find((x) => x.getBoundingClientRect().top > box.top + 200)! as HTMLElement; return { id: e.dataset.thread!, subject: e.querySelector(".mail-row-subject")!.textContent! }; });
  const index = await page.evaluate((id) => (globalThis as unknown as { __mailFake: { calls: { method: string }[] } }).__mailFake && [...document.querySelectorAll("[data-testid=mail-row]")].findIndex((e) => (e as HTMLElement).dataset.thread === id), pick.id);
  expect(index).toBeGreaterThanOrEqual(0);
  const scrolled = await list.evaluate((el) => el.scrollTop);
  await page.locator(`[data-thread="${pick.id}"]`).click();

  // Lesefläche: Liste weg, Spalte in der Mitte, Leiste mit Back, Position, Blättern und den vier Werkzeugen
  const r = pane(page);
  await expect(r.getByRole("heading", { name: pick.subject, exact: true })).toBeVisible();
  await expect(page.getByTestId("mail-list")).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`#mail/${pick.id}$`));
  const position = page.getByTestId("mail-position");
  await expect(position).toHaveText(/^\d+ of 50\+$/);
  const at = Number((await position.textContent())!.split(" ")[0]);
  for (const id of ["mail-back", "mail-prev", "mail-next", "mail-archive", "mail-trash", "mail-unread", "mail-flag"]) await expect(page.getByTestId(id)).toBeVisible();
  // Die letzte Nachricht ist offen; die Antwort-Knöpfe stehen direkt darunter
  const message = (await r.getByTestId("mail-message").last().boundingBox())!, replyBar = (await page.getByTestId("mail-reply").boundingBox())!;
  expect(replyBar.y - (message.y + message.height)).toBeLessThanOrEqual(24);
  expect(replyBar.y).toBeGreaterThanOrEqual(message.y + message.height);

  // Blättern mit den Knöpfen und mit J/K: Position, Betreff und Adresse gehen mit
  await page.getByTestId("mail-next").click();
  await expect(position).toHaveText(`${at + 1} of 50+`);
  await expect(r.getByRole("heading", { name: pick.subject, exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(new RegExp(`#mail/${pick.id}$`));
  await expect(page.getByTestId("mail-next")).toBeFocused();
  await page.keyboard.press("k");
  await expect(position).toHaveText(`${at} of 50+`);
  await page.getByTestId("mail-prev").click();
  await expect(position).toHaveText(`${at - 1} of 50+`);
  await page.keyboard.press("j");
  await expect(position).toHaveText(`${at} of 50+`);
  await expect(r.getByRole("heading", { name: pick.subject, exact: true })).toBeVisible();

  // Back: die Liste steht, wo sie stand, und die Zeile hat Fokus und Auswahl
  await back(page);
  await expect(page.getByTestId("mail-list")).toBeVisible();
  await expect.poll(() => focusedThread(page)).toBe(pick.id);
  expect(Math.abs((await list.evaluate((el) => el.scrollTop)) - scrolled)).toBeLessThanOrEqual(1);
  await expect(page.locator(`[data-thread="${pick.id}"]`)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-testid=mail-row][aria-selected=true]")).toHaveCount(1);
  await expect(page).toHaveURL(/#mail$/);

  // „Zurück“ des Browsers schließt die Unterhaltung, „Vor“ öffnet sie wieder
  await page.keyboard.press("Enter");
  await expect(r).toBeVisible();
  await page.goBack();
  await expect(r).toHaveCount(0);
  await expect(page.getByTestId("mail-list")).toBeVisible();
  expect(Math.abs((await list.evaluate((el) => el.scrollTop)) - scrolled)).toBeLessThanOrEqual(1);
  await page.goForward();
  await expect(r.getByRole("heading", { name: pick.subject, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(r).toHaveCount(0);

  // Erste Unterhaltung: „Previous“ ist aus
  await list.evaluate((el) => { el.scrollTop = 0; });
  await row(page, "Quarterly numbers are in").click();
  await expect(position).toHaveText("1 of 50+");
  await expect(page.getByTestId("mail-prev")).toBeDisabled();
  await expect(page.getByTestId("mail-next")).toBeEnabled();
  await back(page);

  // Liste erschöpft: nach dem Archivieren der einzigen Unterhaltung steht wieder die Liste
  await openView(page, "Flagged");
  await expect(rows(page)).toHaveCount(1);
  await rows(page).first().click();
  await expect(position).toHaveText("1 of 1");
  await expect(page.getByTestId("mail-next")).toBeDisabled();
  await page.keyboard.press("e");
  await expect(r).toHaveCount(0);
  await expect(page.getByTestId("mail-list-empty")).toContainText("Nothing in Flagged");
  await expect(page).toHaveURL(/#mail~flagged$/);
  await page.keyboard.press(`${MOD}+z`);
  await expect(rows(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("Mail: Adresse mit Unterhaltung öffnet sie direkt; Esc führt in die Liste", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 }, { hash: "#mail/t-offsite" });
  await expect(pane(page).getByRole("heading", { name: "Offsite planning" })).toBeVisible();
  await expect(page.getByTestId("mail-message")).toHaveCount(6);
  await expect(page.getByTestId("mail-position")).toHaveText("3 of 40");
  await expect(page).toHaveURL(/#mail\/t-offsite$/);
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#mail$/);
  await expect.poll(() => focusedThread(page)).toBe("t-offsite");
});

test("Mail: nimmt die Zeile den Fokus nach Esc nicht gleich an, bekommt sie ihn im nächsten Bild", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 2 }, { hash: "#mail/t-offsite" });
  await expect(page.getByTestId("mail-message")).toHaveCount(6);
  await page.evaluate(() => {
    const focus = HTMLElement.prototype.focus;
    let refused = 0;
    HTMLElement.prototype.focus = function (options) { if (this.matches(".mail-row") && refused++ < 2) return; focus.call(this, options); };
  });
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await expect.poll(() => focusedThread(page)).toBe("t-offsite");
});

test("Mail: leere und wartende Zustände – alles gelesen, keine Treffer, Platzhalter in Zeilenform", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page, { accounts: 1, inboxZero: true });
  // Posteingang leer: Figur, ein Satz, eine leise Zeile, in der Mitte der Liste; Kopf und Reiter bleiben stehen
  const empty = page.getByTestId("mail-list-empty");
  await expect(empty).toContainText("You're all caught up");
  await expect(empty.locator(".based-empty-desk")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Compose" })).toBeVisible();
  await expect(sideRow(page, "mail-view-inbox")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("mail-keys")).not.toContainText("archive");
  const e = (await empty.getByText("You're all caught up").boundingBox())!, l = (await page.getByTestId("mail-list").boundingBox())!;
  expect(Math.abs(e.x + e.width / 2 - (l.x + l.width / 2))).toBeLessThanOrEqual(16);
  await page.getByTestId("mail-filter").getByText("Unread").click();
  await expect(empty).toContainText("Nothing unread");
  // Ein Filter ist kein leerer Bereich: Zeichen statt Figur
  await expect(empty.locator(".based-empty-desk")).toHaveCount(0);
  await expect(empty.locator("svg")).toHaveCount(1);
  await page.getByTestId("mail-filter").getByText("All", { exact: true }).click();
  await openView(page, "Drafts");
  await expect(empty).toContainText("Nothing in Drafts");

  // Laden: Platzhalter in der Form der Zeilen, kein Spinner; die erste Zeile landet dort, wo der erste Platzhalter stand
  await control(page, ({ c }) => { c.delay = 900; }, null);
  await openView(page, "Archive");
  const loading = page.getByTestId("mail-list-loading");
  await expect(loading).toBeVisible();
  const skeleton = page.getByTestId("mail-row-skeleton");
  expect(await skeleton.count()).toBeGreaterThan(5);
  const sk = (await skeleton.first().boundingBox())!;
  expect(sk.height).toBe(40);
  await expect(loading.locator("[role=progressbar], .astryx-spinner")).toHaveCount(0);
  await expect(rows(page).first()).toBeVisible();
  const real = (await rows(page).first().boundingBox())!;
  expect(Math.abs(real.y - sk.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(real.x - sk.x)).toBeLessThanOrEqual(1);
  await control(page, ({ c }) => { c.delay = 0; }, null);
  // Suche ohne Treffer
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search mail" })).toBeFocused();
  await page.keyboard.type("zzz nothing");
  await expect(empty).toContainText("No matches");
  await expect(empty.locator(".t-desc")).toHaveCount(0);
  // Die Filter der Suche stehen in einem Menü: einer setzt sein Wort ein, der Zeiger steht wieder im Feld
  const filters = page.getByRole("button", { name: "Add filter" });
  await filters.click();
  await expect(page.getByRole("menuitem")).toHaveText(["From", "To", "Subject", "Before", "Attachment", "Unread", "Or another word", "Exclude a word"]);
  await page.getByRole("menuitem", { name: "From" }).click();
  await expect(page.getByRole("searchbox", { name: "Search mail" })).toBeFocused();
  await expect(page.getByRole("searchbox", { name: "Search mail" })).toHaveValue("zzz nothing from:");
  await filters.click();
  await expect(page.getByRole("menuitem")).toHaveText(["To", "Subject", "Before", "Attachment", "Unread", "Or another word", "Exclude a word"]);
  // Verbinden und Ausschließen ohne Zeiger und ohne die Schreibweise zu kennen: nichts davon steht nur in einem Tooltip.
  const field = page.getByRole("searchbox", { name: "Search mail" });
  await expect(page.locator(".mail-search")).not.toHaveAttribute("title");
  await page.getByRole("menuitem", { name: "Or another word" }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("zzz nothing from: OR ");
  await page.keyboard.type("receipt");
  await filters.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Exclude a word" }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("zzz nothing from: OR receipt -");
  // Wo gesucht wird, steht im leeren Feld und bei einer Suche ohne Treffer.
  await expect(empty).toContainText("No matches in Archive");
  await field.fill("");
  await expect(field).toHaveAttribute("placeholder", "Search Archive");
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
    await page.mouse.move(1, 1);
    found.push(...await scan("thread"));
    await page.keyboard.press("r");
    await expect(page.getByTestId("mail-composer")).toBeVisible();
    found.push(...await scan("reply"));
    await page.keyboard.press("Escape");
    await back(page);
    await row(page, "The Weekly Brief").click();
    await expect(page.getByTestId("mail-frame")).toBeVisible();
    found.push(...await scan("newsletter"));
    await back(page);
    // Zeile mit Werkzeugen (Zeiger und Fokus), leere Liste, neue Mail als Dialog
    await row(page, "Contract draft v3").hover();
    await expect(row(page, "Contract draft v3").getByTestId("mail-row-actions")).toBeVisible();
    await page.keyboard.press("j");
    found.push(...(await new AxeBuilder({ page }).include("[data-testid=mail-screen]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()).violations.flatMap((v) => v.nodes.map((n) => `row tools: ${v.id} – ${n.target.join(" ")}`)));
    await openView(page, "Trash");
    await expect(page.getByTestId("mail-list-empty")).toBeVisible();
    found.push(...await scan("empty list"));
    await openView(page, "Inbox");
    await page.getByRole("button", { name: "Compose" }).click();
    await expect(page.getByTestId("mail-compose-dialog")).toBeVisible();
    const compose = await new AxeBuilder({ page }).include("[data-testid=mail-compose-dialog]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    found.push(...compose.violations.flatMap((v) => v.nodes.map((n) => `compose: ${v.id} – ${n.target.join(" ")}`)));
    await page.keyboard.press("Escape");
    await pickAccount(page, "Add account");
    await page.getByTestId("mail-account-dialog").getByLabel("Email address").fill("ann@icloud.com");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("mail-preset-note")).toBeVisible();
    const dialog = await new AxeBuilder({ page }).include("[data-testid=mail-account-dialog]").exclude("[data-testid=mail-frame]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    found.push(...dialog.violations.flatMap((v) => v.nodes.map((n) => `account: ${v.id} – ${n.target.join(" ")}`)));
    // Signatur: Dialog mit HTML-Vorschau und das Schreibfenster mit der Signatur darunter (die Rahmen bleiben außen vor)
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape"); // erst die Rückfrage, dann zu
    await expect(page.getByTestId("mail-account-dialog")).toHaveCount(0);
    await pickAccount(page, "Work signature…");
    const signature = page.getByTestId("mail-signature-dialog");
    await signature.getByRole("radio", { name: "HTML" }).click();
    await signature.getByLabel("HTML code").fill(SIGNATURE_HTML);
    await expect(page.getByTestId("mail-signature-preview")).toBeVisible();
    const sig = await new AxeBuilder({ page }).include("[data-testid=mail-signature-dialog]").exclude("[data-testid=mail-signature-preview]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    found.push(...sig.violations.flatMap((v) => v.nodes.map((n) => `signature: ${v.id} – ${n.target.join(" ")}`)));
    await signature.getByRole("button", { name: "Save" }).click();
    await expect(signature).toBeHidden();
    await page.getByRole("button", { name: "Compose" }).click();
    await expect(page.getByTestId("mail-composer-signature-frame")).toBeVisible();
    const signed = await new AxeBuilder({ page }).include("[data-testid=mail-compose-dialog]").exclude("[data-testid=mail-composer-signature-frame]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    found.push(...signed.violations.flatMap((v) => v.nodes.map((n) => `compose with signature: ${v.id} – ${n.target.join(" ")}`)));
    expect(found).toEqual([]);
  });
}

test("Reply review keeps the edited text and waits for individual confirmation", async ({ page }) => {
  await start(page, { accounts: 1, replyReview: true });
  await page.getByRole("button", { name: "Review replies" }).click();
  const dialog = page.getByTestId("mail-reply-review");
  await expect(dialog).toContainText("When are you free?");
  await dialog.getByLabel("Reply to leon@example.org").fill("Would Monday work?");
  await dialog.getByRole("button", { name: "Send reply…" }).click();
  expect(await calls(page, "sendReviewed")).toEqual([]);
  await page.getByRole("button", { name: "Send this reply" }).click();
  await expect(dialog).toContainText("Sent to leon@example.org");
  expect(await calls(page, "sendReviewed")).toEqual([[{ messageId: "review-1", text: "Would Monday work?", signature: "none" }]]);
  expect(await calls(page, "send")).toEqual([]);
});

test("Home opens pending mail review in place and removes its cue after dismissal", async ({ page }) => {
  await start(page, { accounts: 1, replyReview: true }, { hash: "#home" });
  const cue = page.getByTestId("home-review-replies");
  await expect(cue).toContainText("1 email draft to review");
  await cue.click();
  const panel = page.getByTestId("mail-reply-review");
  await expect(panel).toContainText("When are you free?");
  await panel.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(panel).toContainText("Suggestion dismissed");
  await page.keyboard.press("Escape");
  await expect(cue).toHaveCount(0);
  expect(await calls(page, "sendReviewed")).toEqual([]);
  expect(await calls(page, "send")).toEqual([]);
});

test("adding a local attachment waits for Save draft, then .eml exports an original message", async ({ page }) => {
  await start(page, { accounts: 1 });
  await page.getByRole("button", { name: /^Compose/ }).click();
  const dialog = page.getByTestId("mail-compose-dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "minutes.txt", mimeType: "text/plain", buffer: Buffer.from("Minutes") });
  await expect(dialog).toContainText("minutes.txt");
  expect(await calls(page, "saveDraft")).toEqual([]);
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(dialog).toBeHidden();
  expect((await calls(page, "saveDraft"))[0]?.[0]).toMatchObject({ attachments: [{ filename: "minutes.txt", base64: Buffer.from("Minutes").toString("base64") }] });
  expect(await calls(page, "send")).toEqual([]);
  await row(page, "Quarterly numbers").click();
  await page.getByRole("button", { name: "Details", exact: true }).last().click();
  const [result] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .eml" }).click()]);
  expect(result.suggestedFilename()).toMatch(/\.eml$/);
});

test("j während ein Ordner lädt: nach dem Laden steht der Zeiger auf der ersten Zeile, der Fokus verlässt die Leiste", async ({ page }) => {
  await start(page, { accounts: 1 });
  await expect(page.getByTestId("mail-row").first()).toBeVisible();
  // Ab jetzt antwortet der Server langsam: die Taste kommt, bevor die Zeilen da sind.
  await page.evaluate(() => { (globalThis as unknown as { __mailFake: { delay: number } }).__mailFake.delay = 600; });
  await page.getByTestId("mail-view-archive").click();
  await expect(page.getByTestId("mail-row")).toHaveCount(0);
  await page.keyboard.press("j");
  const first = page.getByTestId("mail-row").first();
  await expect(first).toBeVisible();
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute("aria-selected", "true");
});

for (const theme of ["light", "dark"] as const) test(`Formatierter Text: Leiste, fett, Liste, Link; gesendet wird HTML mit lesbarer Textfassung, das Zitat bleibt (${theme})`, async ({ page, browserName }) => {
  await start(page, { accounts: 1 }, { theme });
  await page.getByTestId("mail-row").filter({ hasText: "Quarterly numbers are in" }).click();
  await page.getByTestId("mail-reader").getByRole("button", { name: "Reply", exact: true }).click();
  const composer = page.getByTestId("mail-composer");
  await expect(composer.getByLabel("Message")).toBeFocused();
  // Ohne „Format“ bleibt es beim Textfeld; der Schalter stellt um und zurück, der Text bleibt.
  await page.keyboard.type("Hi Lena,");
  await composer.getByTestId("mail-format-toggle").click();
  const rich = composer.getByRole("textbox", { name: "Message" });
  await expect(rich).toBeFocused();
  await expect(rich).toContainText("Hi Lena,");
  await expect(composer.getByTestId("mail-rich-quoted")).toContainText("wrote:");
  await expect(composer.getByRole("toolbar", { name: "Format" })).toBeVisible();

  // Fett per Taste, Liste per Knopf, Link über die Zeile unter der Leiste.
  await moveCaretToEdge(rich, "end");
  await page.keyboard.press("Enter");
  await page.keyboard.press(`${MOD}+b`);
  await expect(composer.getByTestId("mail-format-bold")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.type("Page 3");
  await page.keyboard.press(`${MOD}+b`);
  await page.keyboard.type(" looks right.");
  await page.keyboard.press("Enter");
  await composer.getByTestId("mail-format-insertUnorderedList").click();
  await page.keyboard.type("numbers");
  await page.keyboard.press("Enter");
  await page.keyboard.type("chart");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Source: ");
  await composer.getByTestId("mail-format-link").click();
  const address = composer.getByLabel("Link address");
  await expect(address).toBeFocused();
  await address.fill("java script:alert(1)");
  await address.press("Enter");
  await expect(composer.getByTestId("mail-format-link-row")).toContainText("Use a web address");
  await address.fill("example.org/q4");
  await address.press("Enter");
  await expect(rich.getByRole("link", { name: "example.org/q4" })).toHaveAttribute("href", "https://example.org/q4");
  await expect(rich.locator("b, strong")).toHaveText("Page 3");
  await expect(rich.locator("li")).toHaveText(["numbers", "chart"]);

  await page.mouse.move(1, 1);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  // Listenpunkte sind zu sehen (der Reset der App nimmt sie Listen sonst weg).
  expect(await rich.locator("ul").evaluate((el) => getComputedStyle(el).listStyleType)).toBe("disc");
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
  const axe = await new AxeBuilder({ page }).include("[data-testid=mail-composer]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.flatMap((v) => v.nodes.map((n) => `${v.id} – ${n.target.join(" ")}`))).toEqual([]);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/screens/web-mail-format-${theme}-${size.width}.png` });
    }
  }

  await page.keyboard.press(`${MOD}+Enter`);
  await expect(page.getByTestId("mail-toast")).toHaveText("Sent");
  const sent = await control(page, ({ c }) => c.sent as { text: string; html?: string }[], null);
  expect(sent).toHaveLength(1);
  const { text, html } = sent[0]!;
  expect(text.startsWith("Hi Lena,\nPage 3 looks right.\n- numbers\n- chart\nSource: example.org/q4 (https://example.org/q4)")).toBe(true);
  expect(text).toContain("wrote:\n> ");
  expect(html).toContain("<b>Page 3</b>");
  expect(html).toContain("<ul><li>numbers</li><li>chart</li></ul>");
  expect(html).toContain(`<a href="https://example.org/q4">example.org/q4</a>`);
  expect(html).toContain("<blockquote>");
  expect(html).not.toMatch(/style=|<span|<script/);
});

test("Formatierter Text: Einfügen wird bereinigt, „Format“ aus lässt den Text stehen und sendet ohne HTML", async ({ page }) => {
  await start(page, { accounts: 1 });
  await page.keyboard.press("c");
  const composer = page.getByTestId("mail-composer");
  await composer.getByRole("combobox", { name: "To", exact: true }).fill("lena@northwind.example,");
  await composer.getByLabel("Subject").fill("Paste");
  await composer.getByTestId("mail-format-toggle").click();
  const rich = composer.getByRole("textbox", { name: "Message" });
  await rich.click();
  await rich.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/html", `<p style="color:red" onclick="x()">Hello <b>there</b><img src="https://tracker.example/p.gif"><script>alert(1)</script></p>`);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(rich.locator("b")).toHaveText("there");
  expect(await rich.evaluate((el) => el.innerHTML)).not.toMatch(/style|onclick|img|script/);
  await composer.getByTestId("mail-format-toggle").click();
  await expect(composer.getByLabel("Message")).toHaveValue("Hello there");
  await expect(composer.getByLabel("Message")).toBeFocused();
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(page.getByTestId("mail-toast")).toHaveText("Sent");
  const sent = await control(page, ({ c }) => c.sent as { text: string; html?: string }[], null);
  expect(sent[0]).toMatchObject({ text: "Hello there" });
  expect(sent[0]!.html).toBeUndefined();
});

for (const theme of ["light", "dark"] as const) test(`Formatierter Text: Größe, Farbe und Bild im Text; der gespeicherte Entwurf öffnet wieder formatiert (${theme})`, async ({ page, browserName }) => {
  await start(page, { accounts: 1 }, { theme });
  await page.keyboard.press("c");
  const composer = page.getByTestId("mail-composer");
  await composer.getByRole("combobox", { name: "To", exact: true }).fill("lena@northwind.example,");
  await composer.getByLabel("Subject").fill("Colours");
  await composer.getByTestId("mail-format-toggle").click();
  const rich = composer.getByRole("textbox", { name: "Message" });
  await rich.click();
  await page.keyboard.type("Plan");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+ArrowLeft" : "Shift+Home");
  const pick = async (menu: string, entry: string) => {
    await composer.getByRole("button", { name: menu }).click();
    await page.getByRole("menuitem", { name: entry }).click();
  };
  await pick("Text size", "Large");
  await pick("Text color", "Red");
  await expect(rich.locator("font[color]")).toHaveText("Plan");
  // „Default“ nimmt die Farbe ganz weg (kein festes Schwarz, das dunkel verschwände).
  await pick("Text color", "Default");
  await expect(rich.locator("font[color]")).toHaveCount(0);
  await pick("Text color", "Red");
  await expect(rich.locator("font[color]")).toHaveText("Plan");
  await expect(rich.locator("font[size='4']")).toHaveText("Plan");
  await rich.focus();
  await moveCaretToEdge(rich, "end");
  await page.keyboard.press("Enter");
  // Ein Bild, größer als es in der Mail steht: es wird klein gerechnet und landet an der Einfügemarke.
  const png = Buffer.from(await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 1600; c.height = 500;
    const g = c.getContext("2d")!; g.fillStyle = "teal"; g.fillRect(0, 0, 1600, 500);
    return c.toDataURL("image/png").split(",")[1]!;
  }), "base64");
  await composer.getByLabel("Choose images for the text").setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: png });
  const image = rich.getByRole("img", { name: "plan.png" });
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute("width", "600");
  expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1200);
  await page.mouse.move(1, 1);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/screens/web-mail-format-image-${theme}-${size.width}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 820 });
  }
  await composer.getByLabel("Choose images for the text").setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("no image") });
  await expect(composer.getByRole("alert")).toContainText("can’t be placed in the text");
  await composer.getByLabel("Choose images for the text").setInputFiles([]);

  await composer.getByRole("button", { name: "Save draft" }).click();
  await page.getByTestId("mail-view-drafts").click();
  await page.getByTestId("mail-row").filter({ hasText: "Colours" }).click();
  await page.getByRole("button", { name: "Edit draft" }).click();
  await expect(rich.locator("font[color='#d44c47']")).toHaveText("Plan");
  await expect(image).toBeVisible();
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(page.getByTestId("mail-toast")).toHaveText("Sent");
  const sent = await control(page, ({ c }) => c.sent as { text: string; html?: string }[], null);
  expect(sent[0]!.text).toBe("Plan\n[plan.png]");
  expect(sent[0]!.html).toMatch(/<font color="#d44c47"/);
  expect(sent[0]!.html).toMatch(/<img src="data:image\/(png|jpeg);base64,/);
});

// Elija 22.12.2026: weniger Fenster. Neue Nachricht, Konto, Signatur und Ordnername stehen anstelle der Liste.
test("Mail ohne Fenster: Compose, Ordnername, Signatur und Konto stehen auf der Seite, Esc führt zur Liste zurück", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await page.goto("/#mail");
  await expect(page.getByTestId("mail-row").first()).toBeVisible();
  const fill = page.locator(".mail-fill");
  const noWindow = async () => { await expect(fill).toBeVisible(); await expect(page.locator("dialog[open]")).toHaveCount(0); await expect(page.locator(".mail-main")).toBeHidden(); };
  await page.keyboard.press("c");
  await noWindow();
  // Der Nachrichtentext beginnt an derselben Kante wie „Subject“ (stand in der Beschriftungsspalte des Formulars eingerückt).
  const left = async (l: Locator) => Math.round((await l.boundingBox())!.x);
  expect(Math.abs(await left(fill.locator(".mail-body textarea")) - await left(fill.locator(".mail-sheet")))).toBeLessThanOrEqual(2);
  await page.keyboard.press("Escape");
  await expect(fill).toBeHidden();
  await expect(page.getByTestId("mail-row").first()).toBeVisible();
  // Konto mit Servereinstellungen: „Port“ ist ein Feld mit Breite (im Formular auf der Seite war es 0 px breit).
  await accountOption(page, "Add account");
  await fill.getByLabel("Email address").fill("a@unknown-host.example");
  await page.keyboard.press("Enter");
  await expect(fill.getByLabel("Password")).toBeVisible();
  for (const port of await fill.getByLabel("Port").all()) expect((await port.boundingBox())!.width).toBeGreaterThanOrEqual(40);
  await page.keyboard.press("Escape");
  await expect(fill).toContainText("Not saved yet. Press Esc again to discard.");
  await page.keyboard.press("Escape");
  await expect(fill).toBeHidden();
  for (const name of ["Signature…", "Add account"]) {
    await accountOption(page, name);
    await noWindow();
    await page.keyboard.press("Escape");
    await expect(fill).toBeHidden();
  }
  await page.getByTestId("mail-new-mailbox").click();
  await noWindow();
  await expect(fill.getByLabel("Name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(fill).toBeHidden();
});

test("Eine Antwort als Entwurf: steht nicht in der Unterhaltung und lässt sich aus Drafts fortsetzen", async ({ page }) => {
  await start(page, { accounts: 1 });
  await row(page, "Offsite planning").click();
  await expect(page.getByTestId("mail-message")).toHaveCount(6);
  await page.keyboard.press("r");
  const composer = page.getByTestId("mail-composer");
  await expect(composer.getByLabel("Message")).toBeFocused();
  await page.keyboard.insertText("Half an answer");
  await composer.getByRole("button", { name: "Save draft" }).click();
  await expect(composer).toHaveCount(0);
  await expect(page.getByTestId("mail-message")).toHaveCount(6);
  await back(page);
  await openView(page, "Drafts");
  await row(page, "Offsite planning").click();
  await page.getByRole("button", { name: "Edit draft" }).first().click();
  await expect(page.getByTestId("mail-composer").getByLabel("Message")).toContainText("Half an answer");
});

for (const theme of ["light", "dark"] as const) {
  test(`Entwurf unter anderer eigener Adresse: „Edit draft“ steht oben, Doppelklick und Enter öffnen ihn auch (${theme})`, async ({ page, browserName }) => {
    await start(page, { accounts: 1, otherAddress: true }, { theme, layout: "split" });
    await openView(page, "Drafts");
    await row(page, "Workshop in spring").click();
    const edit = page.getByTestId("mail-edit-draft");
    await expect(edit).toBeInViewport();
    // Ein Entwurf wird geschrieben, nicht beantwortet.
    await expect(pane(page).getByRole("button", { name: "Reply", exact: true })).toHaveCount(0);
    const shots = async (name: string) => {
      if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/screens/web-mail-${name}-${theme}-${size.width}.png` });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    };
    await shots("draft-read");
    await edit.click();
    const composer = page.getByTestId("mail-composer");
    await expect(composer.getByLabel("Message")).toHaveValue(/^Hello,/);
    await expect(composer.getByTestId("mail-composer-from")).toContainText("ann@own.example");
    await shots("draft-edit");
    // Der angefangene Text bleibt; weiter geht es mit Doppelklick und mit Enter öffnen.
    await composer.getByLabel("Message").fill("Hello,\n\nnew words");
    await openView(page, "Inbox");
    await openView(page, "Drafts");
    await row(page, "Workshop in spring").dblclick();
    await expect(composer.getByLabel("Message")).toHaveValue("Hello,\n\nnew words");
    await composer.getByRole("button", { name: "Save draft" }).click();
    await expect(composer).toHaveCount(0);
    await expect(rows(page).filter({ hasText: "Workshop in spring" })).toHaveCount(1);
    expect(await control(page, ({ c }) => (c.drafts[0] as { from?: unknown }).from, null)).toEqual({ name: "Ann", address: "ann@own.example" });
    await row(page, "Workshop in spring").focus();
    await page.keyboard.press("Enter");
    await expect(composer.getByLabel("Message")).toHaveValue("Hello,\n\nnew words");
    await composer.getByRole("combobox", { name: "To", exact: true }).fill("dana@example.org");
    await page.keyboard.press("Tab");
    await page.keyboard.press(`${MOD}+Enter`);
    await expect(page.getByTestId("mail-toast")).toHaveText("Sent");
    expect(await control(page, ({ c }) => (c.sent[0] as { from?: unknown }).from, null)).toEqual({ name: "Ann", address: "ann@own.example" });
  });
}

test("Entwurf mit unfertiger Adresse: sagt, warum er sich nicht bearbeiten lässt", async ({ page }) => {
  await start(page, { accounts: 1, otherAddress: true });
  await openView(page, "Drafts");
  await row(page, "Unfinished address").click();
  await expect(page.getByTestId("mail-draft-locked")).toBeVisible();
  await expect(page.getByTestId("mail-edit-draft")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`Rechtsklick auf eine Mail: antworten, verschieben, markieren, Junk; auf einer Auswahl für alle (${theme})`, async ({ page, browserName }) => {
    await start(page, { accounts: 1, marks: true }, { theme, layout: "split" });
    const menu = page.getByRole("menu");
    const item = (name: string | RegExp) => menu.getByRole("menuitem", { name });
    const planning = row(page, "Offsite planning");
    await planning.click({ button: "right" });
    for (const name of [/^Open/, /^Reply(?! all)/, /^Reply all/, /^Forward/, /^Archive/, /^Move to Trash/, /^Move to…/, /^Move to Junk/, /^Mark as/, /^(Flag|Remove flag)(?! color)/, /^Flag color/, /^Remind me/, /^Mute/, /^Connected/]) await expect(item(name)).toHaveCount(1);
    // Alles auf einen Blick: Das Menü scrollt nicht, solange das Fenster reicht.
    expect(await menu.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.keyboard.press("Escape");
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await planning.click({ button: "right" });
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/screens/web-mail-row-menu-${theme}-${size.width}.png` });
      }
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 1280, height: 820 });
      await planning.click({ button: "right" });
    }
    await item(/^Reply(?! all)/).click();
    await expect(page.getByTestId("mail-composer")).toHaveAttribute("data-mode", "reply");
    await expect(pane(page).locator(".mail-reader-subject")).toHaveText("Offsite planning");

    // In Junk heißt der Eintrag „Not junk“ und führt zurück in den Posteingang.
    await planning.click({ button: "right" });
    await item(/^Move to Junk/).click();
    await expect(planning).toHaveCount(0);
    await side(page).getByRole("button", { name: /^Junk/ }).click();
    await planning.click({ button: "right" });
    await item(/^Not junk/).click();
    await expect(planning).toHaveCount(0);
    await openView(page, "Inbox");
    await expect(planning).toBeVisible();

    await planning.click({ button: "right" });
    await item(/^Move to…/).click();
    await item("Newsletters").click();
    await expect(planning).toHaveCount(0);

    // Zwei gewählte Zeilen: ein Rechtsklick auf eine davon archiviert beide.
    const ids = await rows(page).evaluateAll((els) => els.slice(0, 2).map((e) => (e as HTMLElement).dataset.thread!));
    for (const id of ids) await page.locator(`.mail-row[data-thread="${id}"]`).click({ modifiers: ["ControlOrMeta"] });
    await rows(page).first().click({ button: "right" });
    await expect(item(/^Reply/)).toHaveCount(0);
    await item(/^Archive/).click();
    await expect(page.getByTestId("mail-toast")).toContainText("Archived 2 conversations");
    for (const id of ids) await expect(page.locator(`.mail-row[data-thread="${id}"]`)).toHaveCount(0);
  });
}
