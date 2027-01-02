// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá 22.12.2026: „fühlt sich buggy an“, „Funktionen und Buttons oft sehr random“, „zurück mit Wischen geht immer in die
// zuletzt geöffnete Seite hinein“. Die Fehler aus dem Durchgang durch die täglichen Abläufe.
import { installMailFake, type MailFakeOptions } from "./mail-fake.js";
import { expect, test, type Page } from "@playwright/test";
// WebKit hat OPFS nur in einem dauerhaften Profil: was ein Neuladen überstehen muss, läuft dort.
import { test as stored } from "./replay/fixture.js";
import { fullShell } from "./full-shell.js";

const create = (page: Page, title: string) =>
  page.evaluate((t) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: t }), title);

async function start(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

test("Wer nach Home zurückkehrt, landet mit Zurück nicht wieder in der eben geöffneten Seite", async ({ page }) => {
  await start(page);
  const id = await create(page, "Opened last");
  await go(page, "#home");
  await expect(page.locator(".home")).toBeVisible();
  await go(page, "#page-" + id);
  await expect(page.getByLabel("Page title")).toHaveValue("Opened last");
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: /^Home/ }).first().click();
  await expect(page.locator(".home")).toBeVisible();
  await page.evaluate(() => { const h = (globalThis as unknown as { __based: { history: { canBack: boolean; back: () => void } } }).__based.history; if (h.canBack) h.back(); });
  await expect(page.getByLabel("Page title")).toHaveCount(0);
});

test("Tippen in einem offenen Dialog löst hinter ihm nichts aus, auch wenn kein Feld den Fokus hat", async ({ page }) => {
  await start(page);
  await go(page, "#calendar");
  await page.getByRole("button", { name: "New event" }).first().click();
  const dialog = page.getByTestId("event-dialog");
  await expect(dialog.getByLabel(/^Title/)).toBeFocused();
  await dialog.getByRole("heading", { name: "New event" }).evaluate((h: HTMLElement) => h.focus());
  await page.keyboard.type("cge");
  await expect(page).toHaveURL(/#calendar$/);
  await expect(dialog).toBeVisible();
  await expect(page.locator("dialog[open], [role=dialog]")).toHaveCount(0);
});

test("„Copy link“ im Seitenmenü sagt, dass kopiert wurde, und gibt die based-Adresse", async ({ page }) => {
  await start(page);
  const id = await create(page, "Copy me");
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { w.__copied.push(t); } } });
  });
  await go(page, "#page-" + id);
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByTestId("copy-toast")).toHaveText("Link copied.");
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([`based://page/${id}`]);
});

test("⌘L kopiert den internen Link zu dem, was offen ist; im Browser bleibt es die Adresszeile", async ({ page }) => {
  await start(page);
  const id = await create(page, "Copy me by key");
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[]; __kept: boolean[] };
    w.__copied = []; w.__kept = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { w.__copied.push(t); } } });
    window.addEventListener("keydown", (e) => { if (e.key === "l") w.__kept.push(!e.defaultPrevented); });
  });
  const seen = () => page.evaluate(() => { const w = window as unknown as { __copied: string[]; __kept: boolean[] }; return { copied: w.__copied, kept: w.__kept }; });
  await go(page, "#page-" + id);
  await expect(page.getByRole("button", { name: "Page menu" })).toBeVisible();
  const press = () => page.evaluate(() => { const mac = /Mac/.test(navigator.platform); (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true })); });
  await press();
  expect(await seen()).toEqual({ copied: [], kept: [true] });
  // Als eigenes Fenster (Mac-App, installierte Web-App) gibt es keine Adresszeile
  await page.evaluate(() => { const real = window.matchMedia.bind(window); window.matchMedia = (q) => q === "(display-mode: standalone)" ? { ...real("all"), matches: true } as MediaQueryList : real(q); });
  await press();
  await expect(page.getByTestId("copy-toast")).toHaveText("Link copied.");
  expect(await seen()).toEqual({ copied: [`based://page/${id}`], kept: [true, false] });
});

test("Ein falsches Token bleibt nicht als Verbindung stehen, und der Zustand zeigt keinen Protokolltext", async ({ page, context }) => {
  await start(page);
  let allow = false;
  const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
  await context.route(/^https:\/\/based\.example\//, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (!allow) return route.fulfill({ status: 401, json: { error: "unauthorized" }, headers });
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({ headers, json: path.endsWith("/pull") ? { records: [], deletions: [], next: 0, more: false } : path.endsWith("/push") ? { newer: [], deleted: [], seq: 0 } : { seq: 0, oldestSeq: 0 } });
  });
  await go(page, "#prefs-sync");
  const section = page.getByTestId("settings-section-sync-server");
  const connect = async (token: string) => {
    await page.getByLabel("Server URL").fill("https://based.example");
    await section.getByLabel("Token", { exact: true }).fill(token);
    await section.getByRole("button", { name: "Connect", exact: true }).click();
  };
  await connect("wrong");
  await expect(section).toContainText("Access denied. Check your device token.");
  await expect(section.getByRole("button", { name: "Disconnect" })).toHaveCount(0);
  await expect(section).not.toContainText("HTTP 401");
  allow = true;
  await connect("right");
  await expect(page.getByTestId("sync-settings-status")).toHaveText(/^(Synced|Not saved.*)$/);
  await expect(section).not.toContainText("Saved in this browser.");
  await expect(section).not.toContainText("Sync resumes when the server is online.");
});

test("Ein angefangener Text zieht vom Chat-Panel auf die Vollseite und zurück mit", async ({ page }) => {
  await start(page);
  await page.keyboard.press("ControlOrMeta+j");
  await page.getByTestId("chat-panel").getByLabel("Ask Based").fill("Half a thought");
  await page.getByTestId("chat-panel").getByRole("button", { name: "Open full size" }).click();
  await expect(page.getByTestId("chat-page").getByLabel("Ask Based")).toHaveValue("Half a thought");
  await page.getByTestId("chat-page").getByRole("button", { name: "Open as side panel" }).click();
  await expect(page.getByTestId("chat-panel").getByLabel("Ask Based")).toHaveValue("Half a thought");
});

test("„Delete forever“ auf einer Seite im Papierkorb fragt nach, wie im Papierkorb selbst", async ({ page }) => {
  await start(page);
  const id = await create(page, "Old notes");
  await page.evaluate((i) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<unknown> } } }).__based.client.command({ op: "trash", ids: [i] }), id);
  await go(page, "#page-" + id);
  const banner = page.locator(".trash-banner");
  await banner.getByRole("button", { name: "Delete forever" }).click();
  await expect(page.getByRole("button", { name: "Delete this page forever" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(banner.getByRole("button", { name: "Restore" })).toBeVisible();
  await banner.getByRole("button", { name: "Delete forever" }).click();
  await banner.getByRole("button", { name: "Delete this page forever" }).click();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
});

// MARK: Personen, Aufnahmen, Dateien (22.12.2026)

const objects = <T,>(page: Page, area: "agents" | "calls" | "customers", q: unknown) => page.evaluate(([a, x]) =>
  (globalThis as unknown as { __based: { client: Record<string, (q: unknown) => Promise<unknown>> } }).__based.client[a as string]!(x), [area, q] as const) as Promise<T>;

test("Person: Speichern springt nicht, die Pipeline von hier nimmt Personen, Löschen geht mit ⌘Z zurück", async ({ page }) => {
  await start(page);
  await page.setViewportSize({ width: 1280, height: 600 });
  const { id } = await objects<{ id: string }>(page, "customers", { op: "createContact", name: "Anna Berger", email: "anna@gmail.com" });
  await go(page, "#customer-" + id);
  await expect(page.getByTestId("customer-name")).toHaveText("Anna Berger");

  // Speichern: kein „Loading…“ dazwischen, die Stelle auf der Seite bleibt
  const phone = page.getByTestId("customer-phone"), add = page.getByTestId("customer-details").getByRole("button", { name: "Add detail" });
  await add.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const w = globalThis as unknown as { __gone: boolean };
    w.__gone = false;
    new MutationObserver(() => { if (!document.querySelector("[data-testid=customer-details]")) w.__gone = true; }).observe(document.body, { childList: true, subtree: true });
  });
  await add.click();
  await page.getByRole("menuitem", { name: "Phone" }).click();
  await phone.getByRole("textbox").fill("+43 1 234");
  await page.keyboard.press("Enter");
  await expect(phone.getByRole("button")).toHaveText("+43 1 234");
  expect(await page.evaluate(() => (globalThis as unknown as { __gone: boolean }).__gone)).toBe(false);

  // Pipeline für Personen: die Person steht danach darin
  await page.getByRole("button", { name: "Add to pipeline" }).click();
  await page.getByRole("menuitem", { name: /New pipeline/ }).click();
  const dialog = page.getByTestId("customers-new-pipeline");
  await expect(dialog).toContainText("New pipeline for people");
  await dialog.getByRole("textbox").first().fill("Hiring");
  await dialog.getByRole("button", { name: /^Create/ }).click();
  await expect(page.getByTestId("customer-pipelines")).toContainText("Hiring");

  await page.locator("main").getByRole("button", { name: /^More/ }).click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Delete" }).click();
  const list = page.getByTestId("customers-screen").getByRole("link", { name: /Anna Berger/ });
  await expect(page.getByTestId("trash-toast")).toBeVisible();
  await expect(list).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(list).toHaveCount(1);
});

test("Sprachnotiz: umbenannte Seite, gleicher Name in Calls; Löschen geht zurück; kaputte Datei wird gemeldet", async ({ page }) => {
  await start(page);
  const note = await objects<{ id: string; pageID: string }>(page, "calls", { op: "create", voiceNote: true });
  await go(page, "#page-" + note.pageID);
  await page.getByLabel("Page title").fill("Newsletter idea");
  await go(page, "#voice-notes");
  const row = page.getByTestId("calls-row").filter({ hasText: "Newsletter idea" });
  await expect(row).toHaveCount(1);

  await row.click();
  await page.locator("main").getByRole("button", { name: /^More/ }).click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("trash-toast")).toContainText("Deleted “Newsletter idea”");
  await page.keyboard.press("ControlOrMeta+z");
  await go(page, "#voice-notes");
  await expect(row).toHaveCount(1);

  await page.locator("[data-testid=calls-screen] input[type=file]").setInputFiles({ name: "broken.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("no audio") });
  await expect(page.getByRole("alert").filter({ hasText: "broken.mp3" })).toContainText("can’t be read as audio");
  await expect(page.getByTestId("calls-row")).toHaveCount(1);
});

test("Datei: aus der Ansicht in den Papierkorb und mit ⌘Z zurück; genauer Name steht in Quick Find vorn", async ({ page }) => {
  await start(page);
  await create(page, "Offer notes");
  await go(page, "#drive");
  await page.locator("[data-testid=drive-screen] input[type=file]").first().setInputFiles({ name: "offer.txt", mimeType: "text/plain", buffer: Buffer.from("") });
  const row = page.locator("[data-drive-row]").filter({ hasText: "offer" });
  await expect(row).toHaveCount(1);

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog", { name: "Quick Find" }).getByRole("combobox").fill("offer.txt");
  await expect(page.locator("[role=option]").first()).toContainText("offer.txt");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("drive-file")).toContainText("This file is empty.");

  await page.getByRole("button", { name: "Actions for offer.txt" }).click();
  await page.getByRole("menuitem", { name: /Move to Trash/ }).click();
  await expect(page.getByTestId("trash-toast")).toContainText("offer.txt");
  await page.keyboard.press("ControlOrMeta+z");
  await go(page, "#drive");
  await expect(row).toHaveCount(1);
});

test("„Email“ an einer Person schreibt mit dem Mailkonto in Based, ein angefangener Text bleibt", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 } satisfies MailFakeOptions as MailFakeOptions);
  await start(page);
  const { id } = await objects<{ id: string }>(page, "customers", { op: "createContact", name: "Anna Berger", email: "anna@berger.example" });
  const email = page.getByRole("button", { name: "Email Anna Berger" });
  await go(page, "#customer-" + id);
  await email.click();
  const composer = page.getByTestId("mail-composer");
  await expect(composer.getByRole("group", { name: "To", exact: true })).toContainText("anna@berger.example");
  await composer.getByLabel("Message", { exact: true }).fill("Hello Anna");
  await go(page, "#customer-" + id);
  await email.click();
  await expect(page.getByText("Finish the current message first.")).toBeVisible();
  await expect(composer.getByLabel("Message", { exact: true })).toHaveValue("Hello Anna");
});

test("Termin ziehen und löschen: beides lässt sich zurücknehmen, auch ein einzelner Termin einer Serie", async ({ page }) => {
  await start(page);
  await go(page, "#calendar");
  await page.getByTestId("area-topbar").getByRole("button", { name: "New event" }).click();
  const dialog = page.getByTestId("event-dialog");
  // Der Kalender beginnt heute und zeigt sieben Tage: morgen bis übermorgen liegt immer im Bild.
  const day = (n: number) => page.evaluate((d) => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; }, n);
  await dialog.getByLabel("Title").fill("Standup");
  await dialog.getByLabel("Date", { exact: true }).fill(await day(1));
  await dialog.getByLabel("Start", { exact: true }).fill("12:00");
  await dialog.getByRole("button", { name: /^Repeat/ }).click();
  await page.getByRole("menuitem", { name: "Daily" }).click();
  await dialog.getByLabel("Last date").fill(await day(3));
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  const events = page.locator(".cal-event");
  const atNoon = page.getByRole("button", { name: /^12:00 – 13:00 · Standup/ });
  await expect(atNoon).toHaveCount(3);
  const undo = page.getByRole("button", { name: "Undo", exact: true });

  // In die Mitte: der Kalender öffnet bei der aktuellen Stunde, morgens läge das Ziel zwei Stunden tiefer sonst unter dem Rand.
  await atNoon.first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  const from = (await atNoon.first().boundingBox())!;
  const area = (await page.getByTestId("calendar-screen").boundingBox())!;
  await atNoon.first().dragTo(page.getByTestId("calendar-screen"), {
    sourcePosition: { x: 40, y: 6 }, targetPosition: { x: from.x + 40 - area.x, y: from.y + 6 + 2 * from.height - area.y },
  });
  await expect(atNoon).toHaveCount(2);
  await expect(events).toHaveCount(3);
  await undo.click();
  await expect(atNoon).toHaveCount(3);

  for (const [scope, left] of [["This occurrence", 2], ["Entire series", 0]] as const) {
    await atNoon.first().dblclick();
    await dialog.getByText(scope, { exact: true }).click();
    await dialog.getByRole("button", { name: /^Delete/ }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: /^Delete/ }).click();
    await expect(events).toHaveCount(left);
    await undo.click();
    await expect(atNoon).toHaveCount(3);
  }
});

// MARK: Suchen, Schreiben, zwei Fenster (22.12.2026)

const field = (page: Page, n = 0) => page.getByTestId("block-editor").locator("[data-editable-id]").nth(n);
async function writePage(page: Page, title: string) {
  const id = await create(page, title);
  await go(page, "#page-" + id);
  await expect(page.getByLabel("Page title")).toHaveValue(title);
  await page.getByTestId("block-editor-tail").click({ position: { x: 40, y: 12 } });
  await expect(field(page)).toBeFocused();
  return id;
}

test("Strg-Klick auf eine Person in Quick Find öffnet einen Tab, und der trägt ihren Namen", async ({ page }) => {
  await start(page);
  await objects(page, "customers", { op: "createContact", name: "Jürgen Müller", email: "jm@gmail.com" });
  await go(page, "#home");
  await page.keyboard.press("ControlOrMeta+k");
  // Umlaut weggelassen und vertippt
  await page.keyboard.type("jurgen muler");
  const hit = page.getByRole("dialog", { name: "Quick Find" }).getByRole("option", { name: /Jürgen Müller/ }).first();
  await expect(hit).toBeVisible();
  await hit.click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByRole("tab", { name: /Jürgen Müller/ })).toBeVisible();
  await expect(page.locator(".home")).toBeVisible();
});

test("Alles rückgängig bis zur leeren Seite lässt sich wiederholen; eine eingefügte Adresse wird ein Link", async ({ page }) => {
  await start(page);
  await writePage(page, "Redo");
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await expect(field(page, 1)).toHaveText("two");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ControlOrMeta+z");
  await expect(field(page)).toHaveCount(0);
  for (let i = 0; i < 6; i++) await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(field(page, 1)).toHaveText("two");
  await field(page, 1).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" see ");
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "https://example.com/a");
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(field(page, 1).locator('[href="https://example.com/a"], [data-link="https://example.com/a"], [data-href="https://example.com/a"]')).toHaveText("https://example.com/a");
});

test("Nach einem Dialog schreibt man dort weiter, wo die Schreibmarke stand", async ({ page }) => {
  await start(page);
  await writePage(page, "Caret");
  await page.keyboard.type("hallo welt");
  for (const keys of ["ControlOrMeta+Shift+/", "ControlOrMeta+k"]) {
    await page.keyboard.press(keys);
    await expect(page.getByRole("dialog").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(field(page)).toBeFocused();
    await page.keyboard.type("!");
  }
  await expect(field(page)).toHaveText("hallo welt!!");
});

stored("Einfache Tabelle: erste Zelle bereit, Tab ohne Verlust, gespeichert ohne Verlassen, mit Enter hinaus", async ({ page }) => {
  await start(page);
  await writePage(page, "Table");
  await page.keyboard.type("/simple table");
  await expect(page.getByTestId("slash-menu")).toBeVisible();
  await page.keyboard.press("Enter");
  const table = page.locator('.bx2-block[data-type="table"]');
  await expect(table).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-type="table"]'))).toBe(true);
  await page.keyboard.type("eins");
  await page.keyboard.press("Tab");
  await page.keyboard.type("zwei");
  await expect(table).toContainText("zwei");
  await page.waitForTimeout(300);
  await page.reload();
  await expect(table).toContainText("eins");
  await expect(table).toContainText("zwei");
  await table.locator("[contenteditable]").last().click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("danach");
  await expect(field(page)).toHaveText("danach");
});

test("Mehrere Dateien einfügen: jede bekommt ihren Block; neben der Seite abgelegt passiert nichts", async ({ page }) => {
  await start(page);
  await writePage(page, "Files");
  const prevented = await page.evaluate(() => {
    const data = new DataTransfer();
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    data.items.add(new File([png], "dot.png", { type: "image/png" }));
    data.items.add(new File(["hallo"], "Rechnung.txt", { type: "text/plain" }));
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    const drop = new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
    document.querySelector("nav")!.dispatchEvent(drop);
    return drop.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await expect(page.locator('.bx2-block[data-type="image"] img')).toBeVisible();
  await expect(page.locator('.bx2-block[data-type="file"]')).toContainText("Rechnung.txt");
  await page.keyboard.press("Enter");
  await page.keyboard.type("darunter");
  await expect(field(page)).toHaveText("darunter");
});

test("Seite duplizieren öffnet die Kopie; beim Export stehen die Knöpfe im Bild", async ({ page }) => {
  await start(page);
  await writePage(page, "Plan");
  await page.keyboard.type("Inhalt");
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitem", { name: "Export…" }).click();
  const dialog = page.getByRole("dialog", { name: "Export page" });
  await expect(dialog.getByRole("button", { name: "Export", exact: true })).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByTestId("export-result")).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Plan (1)");
  await expect(field(page)).toHaveText("Inhalt");
});

stored("Zwei Fenster im selben Absatz: kein Buchstabe geht verloren, auch nicht offline", async ({ page }) => {
  const context = page.context();
  await fullShell(context);
  await start(page);
  const id = await writePage(page, "Two windows");
  await page.keyboard.type("mitte");
  const other = await context.newPage();
  await other.goto("/#page-" + id);
  await expect(field(other)).toHaveText("mitte");
  await field(other).click();
  await other.keyboard.press("End");
  await field(page).click();
  await page.keyboard.press("Home");
  await Promise.all([page.keyboard.type("AAAA ", { delay: 40 }), other.keyboard.type(" BBBB", { delay: 40 })]);
  for (const p of [page, other]) await expect(field(p)).toHaveText("AAAA mitte BBBB");
  await context.setOffline(true);
  await other.keyboard.type(" weiter", { delay: 20 });
  await context.setOffline(false);
  for (const p of [page, other]) await expect(field(p)).toHaveText("AAAA mitte BBBB weiter");
  await page.reload();
  await expect(field(page)).toHaveText("AAAA mitte BBBB weiter");
});

// Tasten (22.12.2026): was die App als Kürzel zeigt, tut genau das – und nichts löst aus Versehen aus.
type AgentClient = { agents<T>(a: unknown): Promise<T>; agentSnapshot(): Promise<{ runs: { id: string; data: { title: string; status: string } }[] }>; command(c: unknown): Promise<string> };
const askThree = (page: Page) => page.evaluate(async () => {
  const c = (globalThis as unknown as { __based: { client: AgentClient } }).__based.client;
  const ids: string[] = [];
  for (const n of [1, 2, 3]) {
    const r = await c.agents<{ id: string }>({ op: "assign", to: { agentID: "00000000-0000-4000-8000-0000000a6e17" }, task: "Ask " + n });
    await c.agents({ op: "updateRun", id: r.id, patch: { status: "needsYou", approval: { callID: "c" + n, name: "create_page", arguments: { title: "P" + n } } } });
    ids.push(r.id);
  }
  return ids;
});
const waiting = (page: Page) => page.evaluate(async () => (await (globalThis as unknown as { __based: { client: AgentClient } }).__based.client.agentSnapshot()).runs.filter((r) => r.data.status === "needsYou").length);

test("A und D beantworten keine Freigabe hinter einem offenen Dialog", async ({ page }) => {
  await start(page);
  const [id] = await askThree(page);
  await go(page, "#agent-" + id);
  await expect(page.getByTestId("run-approval")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+/");
  await expect(page.locator("dialog[open]")).toBeVisible();
  await page.locator("dialog[open]").getByRole("heading").first().evaluate((h: HTMLElement) => { h.tabIndex = -1; h.focus(); });
  await page.keyboard.press("d");
  await page.keyboard.press("y");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByTestId("run-approval").getByRole("button", { name: /^Allow/ }).first()).toBeEnabled();
  expect(await waiting(page)).toBe(3);
  await page.keyboard.press("d");
  await expect.poll(() => waiting(page)).toBe(2);
});

test("Home: Pfeile und D gelten sofort nach dem Wechsel hierher", async ({ page }) => {
  await start(page);
  await askThree(page);
  await go(page, "#calendar");
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("h");
  await expect(page.locator(".home")).toBeVisible();
  await expect(page.getByTestId("home-row").filter({ hasText: "Ask 1" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("home-approval")).toBeVisible();
  await page.keyboard.press("d");
  await expect.poll(() => waiting(page)).toBe(2);
});

test("Calendar: die Pfeile blättern sofort nach dem Öffnen", async ({ page }) => {
  await start(page);
  await go(page, "#calendar");
  // Den Zeitraum nennt bei offener Spalte der Kopf der Fläche; hier bleibt er für Vorleser.
  const head = page.getByTestId("calendar-screen").locator(".cal-period");
  await page.keyboard.press("d");
  const today = await head.innerText();
  await go(page, "#home");
  await expect(page.locator(".home")).toBeVisible();
  await go(page, "#calendar");
  await expect(head).toHaveText(today);
  await page.keyboard.press("ArrowRight");
  await expect(head).not.toHaveText(today);
});

test("Tasks: W gilt auf der Tabelle, E behält auf dem Board den Fokus, die Rückkehr öffnet kein Feld", async ({ page }) => {
  await start(page);
  await go(page, "#tasks");
  const grid = page.getByTestId("tasks-tracker").getByRole("grid");
  await expect(grid).toBeFocused();
  await page.keyboard.press("n");
  await page.keyboard.type("Ship it");
  await page.keyboard.press("Enter");
  await expect(grid).toBeFocused();
  await page.keyboard.press("w");
  await expect(page.getByTestId("tasks-workflow-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tasks-workflow-dialog")).toHaveCount(0);
  await expect(grid).toBeFocused();
  await page.keyboard.press("2");
  const card = page.locator(".dbui-card-open", { hasText: "Ship it" });
  await expect(card).toBeFocused();
  await page.keyboard.press("e");
  await expect(page.locator("[data-row-id]", { has: card })).toBeVisible();
  await expect(card).toBeFocused();
  await page.keyboard.press("1");
  await expect(grid).toBeFocused();
  await page.waitForTimeout(300);
  await expect(grid).toBeFocused();
});

test("Datenbank: nach dem Zeilenmenü (Shift+F10, Escape) gelten die Tasten der Tabelle wieder", async ({ page }) => {
  await start(page);
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: AgentClient } }).__based.client.command({ op: "createDatabase", rows: 3, title: "Rows" }));
  await go(page, "#page-" + id);
  const grid = page.getByTestId("database-view").getByRole("grid");
  await grid.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+F10");
  await expect(page.locator(".dbui-popover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".dbui-popover")).toHaveCount(0);
  await expect(grid).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("row-peek")).toBeVisible();
});

test("Mail: nach Löschen und ⌘Z steht der Fokus wieder auf der Zeile, gehaltenes E räumt nur eine weg", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 } satisfies MailFakeOptions as MailFakeOptions);
  await start(page);
  await go(page, "#mail");
  const focused = page.locator(".mail-rows [role=row]:focus");
  await expect(page.locator(".mail-rows [role=row]").first()).toBeVisible();
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect(focused).toHaveCount(1);
  await page.keyboard.press("#");
  await expect(page.getByTestId("mail-toast")).toContainText("Moved to Trash");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("mail-toast")).toContainText("Moved back");
  await expect(focused).toHaveCount(1);
  const archived = () => page.evaluate(() => (globalThis as unknown as { __mailFake: { calls: { method: string }[] } }).__mailFake.calls.filter((c) => !/^(list|threads|thread|accounts|folders|wait|events|poll|get|search|status|deliver)/i.test(c.method)).length);
  const before = await archived();
  await page.keyboard.down("e");
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(60); await page.keyboard.down("e"); }
  await page.keyboard.up("e");
  await expect(page.getByTestId("mail-toast")).toContainText("Archived");
  await page.waitForTimeout(300);
  expect(await archived() - before).toBe(1);
});

// MARK: Wohin ein Treffer oder eine Meldung führt (22.12.2026)

test("Termin aus Quick Find: der Kalender geht dort auf und öffnet ihn, eine Änderung im Dialog geht zurück", async ({ page }) => {
  await start(page);
  await go(page, "#calendar");
  const startMs = await page.evaluate(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 7, 12, 10).getTime(); });
  await objects(page, "agents", { op: "calendarChange", change: { kind: "create", fields: { title: "Harbor kickoff", startMs, endMs: startMs + 3_600_000, allDay: false } } });
  await go(page, "#library");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog", { name: "Quick Find" }).getByRole("combobox").fill("harbor");
  await expect(page.locator("[role=option]").first()).toContainText("Harbor kickoff");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("event-dialog");
  await expect(dialog.getByLabel("Title")).toHaveValue("Harbor kickoff");
  await expect(page).toHaveURL(/#calendar$/);

  await dialog.getByLabel("Title").fill("Harbor review");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const event = (name: string) => page.locator(".cal-event").filter({ hasText: name });
  await expect(event("Harbor review")).toBeInViewport();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(event("Harbor kickoff")).toBeInViewport();

  await go(page, "#calendar/workspace%3Agone");
  await expect(page.getByTestId("calendar-toast")).toContainText("no longer on your calendar");
});

test("„Open task“ schlägt den Auftrag unter Requests auf", async ({ page }) => {
  await start(page);
  await go(page, "#home");
  const ids: string[] = [];
  for (let i = 0; i < 9; i += 1) ids.push((await objects<{ id: string }>(page, "agents", { op: "createTask", input: `Request number ${i}` })).id);
  await go(page, "#tasks/" + ids[0]);
  const card = page.getByTestId("task-card").filter({ hasText: "Request number 0" });
  await expect(card).toBeInViewport();
  await expect(card).toBeFocused();
  await expect(page.locator("[data-testid=task-card][data-target]")).toHaveCount(1);
});

test("Texttreffer in Quick Find öffnet die Seite an der Stelle, ein Titeltreffer oben", async ({ page }) => {
  await start(page);
  const id = await writePage(page, "Long notes");
  for (let i = 0; i < 30; i += 1) { await page.keyboard.type(`line ${i}`); await page.keyboard.press("Enter"); }
  await page.keyboard.type("lighthouse at the end");
  await go(page, "#library");
  const find = async (q: string) => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog", { name: "Quick Find" }).getByRole("combobox").fill(q);
    await expect(page.locator("[role=option]").first()).toContainText("Long notes", { timeout: 20_000 });
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Page title")).toHaveValue("Long notes");
  };
  await find("lighthouse");
  await expect(page).toHaveURL(new RegExp(`#page-${id}/`));
  await expect(page.getByText("lighthouse at the end")).toBeInViewport();
  await go(page, "#library");
  await find("long notes");
  await expect(page).toHaveURL(new RegExp(`#page-${id}$`));
});

test("Offenes Chat-Panel: beim Bereichswechsel bleibt der Fokus im Bereich, mit ⌘J geöffnet im Eingabefeld", async ({ page }) => {
  await start(page);
  await create(page, "Listed page");
  await page.keyboard.press("ControlOrMeta+j");
  const input = page.getByTestId("chat-panel").getByLabel("Ask Based");
  await expect(input).toBeFocused();
  await go(page, "#chat");
  await expect(page.getByTestId("chat-page")).toBeVisible();
  await go(page, "#library");
  await expect(input).toBeVisible();
  await page.waitForTimeout(400);
  await expect(input).not.toBeFocused();
  await page.keyboard.type("jj");
  await expect(input).toHaveValue("");
});

stored("Zurück zu Person, Firma und Aufnahme landet, wo man war, auch nach dem Neuladen", async ({ page }) => {
  await start(page);
  const { id } = await objects<{ id: string }>(page, "customers", { op: "createContact", name: "Anna Berger", email: "anna@gmail.com" });
  const [call] = await objects<string[]>(page, "calls", { op: "seed", count: 1 });
  // Schmal: Zusammenfassung und Transkript sind Reiter statt zwei Spalten.
  await page.setViewportSize({ width: 900, height: 600 });
  const back = () => page.evaluate(() => (globalThis as unknown as { __based: { history: { back: () => void } } }).__based.history.back());
  // Person und Firma sind eine Seite ohne Reiter: dort ist es der Abschnitt, aus dem man etwas geöffnet hat.
  for (const [hash, there] of [["customer-" + id, "timeline"], ["call-" + call, "transcript"]] as const) {
    await go(page, "#library");
    await go(page, "#" + hash);
    const timeline = page.getByTestId("customer-timeline").getByText("Added to People"), radio = page.locator("main").getByRole("radio", { name: "Transcript", exact: true });
    const sameSpot = () => (there === "timeline" ? expect(timeline).toBeInViewport() : expect(radio).toBeChecked());
    await (there === "timeline" ? timeline : radio).click();
    await expect(page).toHaveURL(new RegExp(`#${hash}/${there}$`));
    await go(page, "#calendar");
    await back();
    await sameSpot();
    await page.reload();
    await sameSpot();
    // Das ist kein eigener Schritt: Zurück führt aus der Person hinaus.
    await back();
    await expect(page).toHaveURL(/#library$/);
  }
});

test("Doppelklick auf eine Datei öffnet sie, ohne in der Vorschau ein Wort zu markieren", async ({ page }) => {
  await start(page);
  await go(page, "#drive");
  await page.locator("[data-testid=drive-screen] input[type=file]").first().setInputFiles({ name: "words.txt", mimeType: "text/plain", buffer: Buffer.from("many words here ".repeat(4000)) });
  const row = page.locator("[data-drive-row]").filter({ hasText: "words" });
  await expect(row).toHaveCount(1);
  // Auf den Namen: die Mitte der Zeile liegt neben der Spalte des Bereichs auf „Kind“, das öffnet nichts.
  await row.locator(".drive-open").dblclick({ delay: 60 });
  await expect(page.getByTestId("drive-text")).toBeVisible();
  expect(await page.evaluate(() => String(getSelection()).length)).toBe(0);
});
