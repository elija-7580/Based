// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Maßstab Apple Mail (Elija, 22.12.2026) und Abnahme Runde 2, Abschnitt 2 – gegen den echten Based-Server mit
// nachgestelltem IMAP und SMTP (apps/server/test/real-stack.ts), Fenster von 30 Köpfen: ältere Mails sind erreichbar
// (Blättern, Suche auf dem Mailserver), Sent nennt Empfänger, eine gescheiterte Zustellung steht mit „Retry“ und „Edit“
// da, das Verbindungs-Banner hat „Retry“, und eine Unterhaltung lässt sich sichtbar verbinden und zur Aufgabe machen.
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { areaMore } from "./area-more.js";

interface Stack { server: string; token: string; imap: number; smtp: number; control: string; user: string; password: string }

let child: ChildProcess | undefined;
let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ baseURL }) => {
  child = fork("test/real-stack.ts", ["--web", baseURL!, "--mails", "90", "--inbox-limit", "30"], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
  });
  stack = await new Promise<Stack>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Stack));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
});
test.afterAll(() => { child?.kill(); });

const auth = () => ({ Authorization: `Bearer ${stack.token}` });
const api = (page: Page, path: string, data: unknown) => page.request.post(stack.server + path, { headers: auth(), data });
const control = (page: Page, path: string, data: unknown) => page.request.post(stack.control + path, { data });

async function connect(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(stack.server);
  await page.getByLabel("Token").fill(stack.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.keyboard.press("Escape");
}

async function withAccount(page: Page) {
  await connect(page);
  const have = await (await page.request.get(stack.server + "/mail/v1/accounts", { headers: auth() })).json() as { accounts: unknown[] };
  if (!have.accounts.length) {
    const added = await api(page, "/mail/v1/accounts", {
      email: stack.user, password: stack.password,
      imap: { host: "127.0.0.1", port: stack.imap, secure: true }, smtp: { host: "127.0.0.1", port: stack.smtp, secure: true },
    });
    expect(added.ok(), await added.text()).toBe(true);
  }
  await page.goto("/#mail");
  await expect(page.getByTestId("mail-row").first()).toBeVisible({ timeout: 30_000 });
}

test("ältere Mails: Blättern lädt über das Fenster hinaus nach, die Suche findet sie auf dem Mailserver", async ({ page }) => {
  test.setTimeout(150_000);
  await withAccount(page);
  // Die älteste Mail des Postfachs liegt weit außerhalb der 30 abgeglichenen Köpfe.
  const oldest = "Train tickets for January (8)";
  await expect(page.getByTestId("mail-list")).not.toContainText(oldest);

  // Suche: der Mailserver sucht mit, der Treffer lässt sich öffnen und lesen.
  await page.keyboard.press("/");
  const search = page.getByRole("searchbox", { name: "Search mail" });
  await expect(search).toBeFocused();
  await page.keyboard.type(`"${oldest}"`);
  const hit = page.getByTestId("mail-row").filter({ hasText: oldest });
  await expect(hit).toHaveCount(1, { timeout: 30_000 });
  await hit.click();
  await expect(page.getByTestId("mail-reader")).toContainText("just a short note about", { timeout: 20_000 });
  await page.keyboard.press("Escape");
  await search.fill("");

  // Blättern bis ans Ende des Postfachs: „Load more“ holt ältere Köpfe vom Mailserver, bis nichts mehr kommt.
  const more = page.getByRole("button", { name: "Load more" });
  for (let i = 0; i < 12 && await more.isVisible().catch(() => false); i++) {
    await more.click();
    await expect(page.getByRole("button", { name: "Loading…" })).toHaveCount(0, { timeout: 20_000 });
  }
  await expect(more).toHaveCount(0);
  const list = await (await page.request.get(stack.server + "/mail/v1/threads?limit=100", { headers: auth() })).json() as { threads: { subject: string }[]; more: boolean };
  expect(list.threads.some((t) => t.subject === oldest)).toBe(true);
  expect(list.threads.length).toBeGreaterThan(80);
});

test("Sent nennt die Empfänger; gescheitertes Senden steht mit Retry und Edit da", async ({ page }) => {
  test.setTimeout(150_000);
  await withAccount(page);
  const account = ((await (await page.request.get(stack.server + "/mail/v1/accounts", { headers: auth() })).json()) as { accounts: { id: string }[] }).accounts[0]!.id;
  const sent = await api(page, "/mail/v1/send", { accountId: account, to: [{ name: "Jonas Weber", address: "jonas.weber@atelier.test" }, { address: "mara@northwind.test" }], subject: "Draft v4 is ready", text: "Please have a look." });
  expect(sent.ok(), await sent.text()).toBe(true);
  await page.getByTestId("mail-view-sent").click();
  const row = page.getByTestId("mail-row").filter({ hasText: "Draft v4 is ready" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.locator(".mail-row-names")).toHaveText("To: Jonas Weber, mara");
  await page.getByTestId("mail-view-inbox").click();

  // Empfänger mit vollem Postfach: nach den Sekunden zum Abbrechen lehnt der Mailserver ab.
  const queued = await api(page, "/mail/v1/delivery", { id: crypto.randomUUID(), timing: { delay: 10, zone: "Europe/Vienna" }, input: { accountId: account, to: [{ address: "full@northwind.test" }], subject: "Does this reach you?", text: "Your mailbox seems to be full." } });
  expect(queued.ok(), await queued.text()).toBe(true);
  const issue = page.getByTestId("mail-delivery-issue");
  await expect(issue).toBeVisible({ timeout: 40_000 });
  await expect(issue).toContainText("Not sent: “Does this reach you?” to full@northwind.test.");
  await expect(issue).toContainText("The mailbox of full@northwind.test is full");
  await expect(issue.getByRole("button", { name: "Retry" })).toBeVisible();

  // „Edit“ bringt den Text als Entwurf zurück und erledigt den Hinweis.
  await issue.getByRole("button", { name: "Edit" }).click();
  const dialog = page.locator(".mail-fill");
  await expect(dialog.getByLabel("Subject")).toHaveValue("Does this reach you?");
  await expect(dialog.getByRole("group", { name: "To", exact: true })).toContainText("full@northwind.test");
  await expect(issue).toHaveCount(0, { timeout: 15_000 });
});

test("Verbindungs-Banner hat Retry: nach dem Ausfall verbindet ein Klick sofort wieder", async ({ page }) => {
  test.setTimeout(150_000);
  await withAccount(page);
  await control(page, "/imap", { up: false });
  const banner = page.getByTestId("mail-reconnect");
  await expect(banner).toBeVisible({ timeout: 60_000 });
  await control(page, "/imap", { up: true });
  await banner.getByRole("button", { name: /^Retry/ }).click();
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("mail-toast")).toContainText("Connected again");
  await expect(page.getByTestId("mail-row").first()).toBeVisible({ timeout: 30_000 });
});

test("Unterhaltung sichtbar verbinden und zur Aufgabe machen", async ({ page }) => {
  test.setTimeout(150_000);
  await withAccount(page);
  const row = page.getByTestId("mail-row").filter({ hasText: "Contract draft v3" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  const reader = page.getByTestId("mail-reader");
  await expect(reader).toContainText("Clause 7", { timeout: 20_000 });
  const connected = page.getByTestId("mail-connected");
  // Ohne Verbindung steht unter der Mail nichts, auch keine Linie (Elija 24. 12. 2026: „schaut weird aus“).
  await expect(connected.getByTestId("connected")).toHaveAttribute("data-empty", "");
  expect(await connected.evaluate((el) => [getComputedStyle(el).display, el.textContent])).toEqual(["contents", ""]);

  // Knopf in der Leiste der Lesefläche öffnet dieselbe Suche wie „Link…“.
  await page.getByTestId("mail-link").click();
  const picker = page.getByTestId("connected-link-dialog");
  await picker.getByRole("searchbox").fill("Welcome to Based");
  await picker.getByTestId("object-picker-hit").first().click();
  // Der Dialog liegt in `connected` und nennt den Titel selbst: Erst wenn er zu ist, steht dort die Verbindung.
  await expect(picker).toHaveCount(0, { timeout: 15_000 });
  await expect(connected).toContainText("Welcome to Based", { timeout: 15_000 });

  // „T“ legt eine Aufgabe an; der Betreff ist der Vorschlag für den Titel.
  await reader.locator(".mail-reader-subject").focus();
  await page.keyboard.press("t");
  const task = page.getByRole("form", { name: "Create linked task" });
  await expect(task.getByLabel("Task title")).toHaveValue("Contract draft v3");
  await task.getByLabel("Due date").fill("2027-02-30");
  await expect(task.getByRole("button", { name: /^Create/ })).toBeDisabled();
  await task.getByLabel("Due date").fill("2027-02-12");
  await task.getByRole("button", { name: /Priority/ }).click();
  await page.getByRole("menuitem", { name: "High" }).click();
  await task.getByLabel("Task title").fill("Review clause 7");
  if (process.env.BASED_SCREENSHOTS === "1") await task.screenshot({ path: test.info().outputPath("task.png") });
  const request = page.waitForRequest(r => new URL(r.url()).pathname === "/mail/v1/task");
  await page.keyboard.press("Enter");
  expect((await request).postDataJSON()).toMatchObject({ title: "Review clause 7", due: "2027-02-12", priority: "High" });
  await expect(page.getByRole("form", { name: "Task linked" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Done" }).click();
  await expect(connected).toContainText("Review clause 7", { timeout: 15_000 });

  // Die Aufgabe steht im Bereich Tasks und zeigt zurück auf die Unterhaltung.
  await page.goto("/#tasks");
  await expect(page.getByText("Review clause 7").first()).toBeVisible({ timeout: 20_000 });
});

test("Empfänger: Vorschläge beim Tippen, jede Adresse ein Chip, Komma übernimmt", async ({ page }) => {
  test.setTimeout(150_000);
  await withAccount(page);
  await page.getByRole("button", { name: "Compose" }).click();
  const dialog = page.locator(".mail-fill");
  const to = dialog.getByRole("combobox", { name: "To" });
  await expect(to).toBeFocused();
  // Wem schon geschrieben wurde oder wer geschrieben hat, wird nach Namensanfang vorgeschlagen.
  await page.keyboard.type("jon");
  const option = page.getByRole("option").filter({ hasText: "Jonas Weber" });
  await expect(option).toBeVisible({ timeout: 15_000 });
  await expect(option).toContainText("jonas.weber@atelier.test");
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-mail-recipients-suggest-light-1280.png" });
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("Jonas Weber", { exact: true })).toBeVisible();
  await expect(to).toHaveValue("");
  // Die Zeile sieht aus wie „Subject“ darunter: keine eigene Kante im Formular, kein zweiter Fokusrahmen.
  expect(await to.evaluate((el) => { const box = el.closest(".astryx-tokenizer")!; const cs = getComputedStyle(box); return [cs.boxShadow, cs.borderTopWidth === "0px" || cs.borderTopColor === "rgba(0, 0, 0, 0)"]; })).toEqual(["none", true]);
  // Eine neue Adresse: das Komma macht sie zum Chip.
  await page.keyboard.type("new.person@harbour.test,");
  await expect(dialog.getByText("new.person@harbour.test", { exact: true })).toBeVisible();
  await expect(to).toHaveValue("");
  // Rücktaste im leeren Feld nimmt den letzten Chip wieder weg.
  await page.keyboard.press("Backspace");
  await expect(dialog.getByText("new.person@harbour.test", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Jonas Weber", { exact: true })).toBeVisible();
  // Getipptes ohne Komma geht beim Senden trotzdem mit.
  await page.keyboard.type("mara@northwind.test");
  await dialog.getByLabel("Subject").fill("Chips and suggestions");
  await dialog.locator(".mail-body textarea").fill("Hello both.");
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-mail-recipients-chips-light-1280.png" });
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => {
    const state = await (await page.request.get(stack.control + "/state")).json() as { sent?: { to: string[]; subject: string }[] };
    return state.sent?.find((m) => m.subject === "Chips and suggestions")?.to?.slice().sort();
  }, { timeout: 40_000 }).toEqual(["jonas.weber@atelier.test", "mara@northwind.test"]);
});

for (const theme of ["light", "dark"] as const) test(`Ordner verwalten: anlegen, umbenennen, doppelter Name, löschen mit Rückfrage (${theme})`, async ({ page, browserName }) => {
  test.setTimeout(150_000);
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await withAccount(page);
  const shot = async (name: string) => {
    if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/screens/web-mail-mailbox-${name}-${theme}-${size.width}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 820 });
  };
  // Ein abgebrochener früherer Durchlauf (Wiederholung) darf keine Ordner hinterlassen haben.
  const { accounts } = await (await page.request.get(stack.server + "/mail/v1/accounts", { headers: auth() })).json() as { accounts: { id: string }[] };
  for (const path of ["Invoices", "Bills"]) await api(page, "/mail/v1/folders/delete", { accountId: accounts[0]!.id, path });
  await page.reload();
  await expect(page.getByTestId("mail-row").first()).toBeVisible({ timeout: 30_000 });
  const dialog = page.getByTestId("mail-mailbox-dialog");
  const field = dialog.getByRole("textbox", { name: "Name" });
  const folders = page.getByTestId("mail-folder");

  // Anlegen über das „+“ der Leiste: leerer Name wird am Feld gemeldet, Enter legt an und zeigt den Ordner.
  await page.getByTestId("mail-new-mailbox").click();
  await expect(field).toBeFocused();
  await field.press("Enter");
  await expect(dialog).toContainText("Give the mailbox a name.");
  await field.fill("Invoices");
  await shot("new");
  await field.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(folders.filter({ hasText: "Invoices" })).toHaveAttribute("aria-current", "page");

  // Umbenennen über More: der alte Name steht markiert im Feld.
  await areaMore(page, /Rename mailbox/);
  await expect(field).toHaveValue("Invoices");
  await field.fill("Bills");
  await field.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(folders.filter({ hasText: "Bills" })).toHaveAttribute("aria-current", "page");
  await expect(folders.filter({ hasText: "Invoices" })).toHaveCount(0);

  // Derselbe Name noch einmal: der Mailserver wird nicht gefragt, die Meldung steht am Feld, nichts schließt.
  await areaMore(page, /New mailbox/);
  await field.fill("bills");
  await field.press("Enter");
  await expect(dialog).toContainText("already");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Feste Ordner bieten weder Umbenennen noch Löschen an.
  await page.getByTestId("mail-view-inbox").click();
  await areaMore(page);
  await expect(page.getByRole("menuitem", { name: /New mailbox/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Delete mailbox/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Löschen fragt nach und sagt, wo gelöscht wird; danach steht der Posteingang da.
  await folders.filter({ hasText: "Bills" }).click();
  await areaMore(page, /Delete mailbox/);
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Delete “Bills”?");
  await expect(confirm).toContainText("on the mail server");
  await shot("delete");
  await confirm.getByRole("button", { name: "Delete mailbox" }).click();
  await expect(confirm).toBeHidden();
  await expect(folders.filter({ hasText: "Bills" })).toHaveCount(0);
  await expect(page.getByTestId("mail-view-inbox")).toHaveAttribute("aria-current", "page");
});

test("Ziehen: eine Mail auf einen Ordner der Leiste legen verschiebt sie, Undo holt sie zurück", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await withAccount(page);
  // Den Betreff gibt es im Postfach mehrmals („… (2)“): rückt die nächste nach, wäre die Zeile am Text nicht zu erkennen.
  const thread = await page.getByTestId("mail-row").filter({ hasText: "Your appointment on Monday" }).first().getAttribute("data-thread");
  const row = page.locator(`[data-testid="mail-row"][data-thread="${thread}"]`);
  const target = page.getByTestId("mail-folder").filter({ hasText: "Receipts" });
  await expect(row).toBeVisible();
  // Während des Ziehens zeigt die Zeile der Leiste, dass sie das Ziel ist.
  const data = await page.evaluateHandle(() => new DataTransfer());
  await row.dispatchEvent("dragstart", { dataTransfer: data });
  await target.dispatchEvent("dragover", { dataTransfer: data });
  await expect(target).toHaveAttribute("data-drop", "");
  await target.dispatchEvent("drop", { dataTransfer: data });
  await expect(target).not.toHaveAttribute("data-drop", "");
  await expect(page.getByTestId("mail-toast")).toContainText("Moved 1 to Receipts");
  await expect(row).toHaveCount(0);
  await target.click();
  await expect(row).toBeVisible({ timeout: 20_000 });
  // Zurück in den Posteingang, wieder per Ziehen.
  const back = await page.evaluateHandle(() => new DataTransfer());
  await row.dispatchEvent("dragstart", { dataTransfer: back });
  await page.getByTestId("mail-view-inbox").dispatchEvent("drop", { dataTransfer: back });
  await expect(page.getByTestId("mail-toast")).toContainText("Moved 1 to Inbox");
  await page.getByTestId("mail-view-inbox").click();
  await expect(row).toBeVisible({ timeout: 20_000 });
  // Flagged, Drafts und Sent sind kein Ziel.
  const none = await page.evaluateHandle(() => new DataTransfer());
  await row.dispatchEvent("dragstart", { dataTransfer: none });
  await page.getByTestId("mail-view-sent").dispatchEvent("dragover", { dataTransfer: none });
  await expect(page.getByTestId("mail-view-sent")).not.toHaveAttribute("data-drop", "");
});

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

/** Nichts läuft waagrecht heraus, und kein Knopf des Bereichs ist abgeschnitten. */
async function fits(page: Page, scope: string) {
  const bad = await page.evaluate((sel) => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth) out.push("waagrechter Rollbalken");
    for (const b of document.querySelectorAll<HTMLElement>(sel + " button")) {
      const r = b.getBoundingClientRect();
      if (!r.width) continue;
      if (r.right > window.innerWidth || r.left < 0) out.push("Knopf außerhalb: " + (b.getAttribute("aria-label") ?? b.textContent));
      if (b.scrollWidth > b.clientWidth + 1) out.push("Knopf gekürzt: " + (b.getAttribute("aria-label") ?? b.textContent));
    }
    return out;
  }, scope);
  expect(bad).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test(`Feinschliff: Hinweis, Sent und verbundene Unterhaltung passen in drei Größen (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(180_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await withAccount(page);
    const account = ((await (await page.request.get(stack.server + "/mail/v1/accounts", { headers: auth() })).json()) as { accounts: { id: string }[] }).accounts[0]!.id;
    const issue = page.getByTestId("mail-delivery-issue");
    if (theme === "light") {
      const queued = await api(page, "/mail/v1/delivery", { id: crypto.randomUUID(), timing: { delay: 10, zone: "Europe/Vienna" }, input: { accountId: account, to: [{ address: "full@northwind.test" }], subject: "Quarterly numbers for the board meeting on Thursday", text: "Attached." } });
      expect(queued.ok(), await queued.text()).toBe(true);
      // Der Ausfall im Test davor hat den nachgestellten Mailserver neu gestartet: Sent ist dort wieder leer.
      const sent = await api(page, "/mail/v1/send", { accountId: account, to: [{ name: "Jonas Weber", address: "jonas.weber@atelier.test" }, { address: "mara@northwind.test" }], subject: "Draft v4 is ready", text: "Please have a look." });
      expect(sent.ok(), await sent.text()).toBe(true);
    }
    await expect(issue).toBeVisible({ timeout: 40_000 });
    const shots = process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium";
    const each = async (name: string, scope: string) => {
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.mouse.move(0, 0);
        await page.waitForTimeout(300);
        await fits(page, scope);
        if (shots) await page.screenshot({ path: `test-results/screens/web-mail-${name}-${theme}-${size.width}.png` });
      }
      await page.setViewportSize(SIZES[0]!);
    };
    await each("delivery-issue", "[data-testid=mail-delivery-issue]");

    await page.getByTestId("mail-view-sent").click();
    await expect(page.getByTestId("mail-row").filter({ hasText: "Draft v4 is ready" })).toBeVisible({ timeout: 30_000 });
    await each("sent-recipients", "[data-testid=mail-delivery-issue]");

    await page.getByTestId("mail-view-inbox").click();
    await page.getByTestId("mail-row").filter({ hasText: "Contract draft v3" }).click();
    const connected = page.getByTestId("mail-connected");
    await expect(connected).toContainText("Review clause 7", { timeout: 20_000 });
    await connected.scrollIntoViewIfNeeded();
    await each("linked", "[data-testid=mail-reader]");
  });
}

for (const theme of ["light", "dark"] as const) test(`Liste neben der Lesefläche: Wahl im Menü, Zeile öffnet rechts, die Liste bleibt bedienbar (${theme})`, async ({ page, browserName }) => {
  test.setTimeout(150_000);
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1728, height: 1000 });
  await withAccount(page);
  const screen = page.getByTestId("mail-screen");
  // Standard in breiten Fenstern; „Show list only“ stellt um, „Show list next to message“ zurück.
  await expect(screen).toHaveAttribute("data-layout", "split");
  await areaMore(page, /Show list only/);
  await expect(screen).toHaveAttribute("data-layout", "list");
  await areaMore(page, /Show list next to message/);
  await expect(screen).toHaveAttribute("data-layout", "split");
  await expect(page.getByTestId("mail-reader-none")).toContainText("No conversation selected");
  // Öffnen zeigt die Mail rechts; die Liste bleibt sichtbar und bedienbar.
  await page.getByTestId("mail-row").filter({ hasText: "Contract draft v3" }).click();
  const reader = page.getByTestId("mail-reader");
  await expect(reader).toContainText("Clause 7", { timeout: 20_000 });
  const list = page.getByTestId("mail-list");
  await expect(list).toBeVisible();
  await expect(list).not.toHaveAttribute("aria-hidden", "true");
  const lb = (await list.boundingBox())!, rb = (await reader.boundingBox())!;
  expect(lb.x + lb.width).toBeLessThanOrEqual(rb.x + 1);
  expect(lb.width).toBeLessThanOrEqual(400);
  await fits(page, "[data-testid=mail-screen]");
  await page.mouse.move(1, 1);
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
  const axe = await new AxeBuilder({ page }).include("[data-testid=mail-screen]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.flatMap((v) => v.nodes.map((n) => `${v.id} – ${n.target.join(" ")}`))).toEqual([]);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    for (const size of [{ width: 1728, height: 1000 }, { width: 1280, height: 820 }]) {
      await page.setViewportSize(size);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/screens/web-mail-split-${theme}-${size.width}.png` });
    }
    await page.setViewportSize({ width: 1728, height: 1000 });
  }
  // Ein Klick auf eine andere Zeile wechselt die Mail, ohne zurückzugehen.
  await page.getByTestId("mail-row").filter({ hasText: "Quarterly numbers are in" }).click();
  await expect(reader).toContainText("Q4 numbers", { timeout: 20_000 });
  // Schmal fällt die Ansicht von selbst auf eine Fläche zurück; die Wahl bleibt gemerkt.
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(screen).toHaveAttribute("data-layout", "list");
  await page.setViewportSize({ width: 1728, height: 1000 });
  await expect(screen).toHaveAttribute("data-layout", "split");
  await page.reload();
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-layout", "split", { timeout: 30_000 });
  // Erst wenn die Liste geladen ist: solange sie lädt, kommen Einträge ins Menü „More“ dazu („Select loaded
  // conversations“, Nachfassen) und schieben „Show list only“ nach unten. WebKit traf so den Eintrag darüber.
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await expect(page.getByTestId("mail-row").first()).toBeVisible({ timeout: 30_000 });
  await areaMore(page, /Show list only/);
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-layout", "list");
  await page.reload();
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-layout", "list", { timeout: 30_000 });
});

test("Same subject in another account opens an independent task form with AI off", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem("based.ai", "false"));
  await withAccount(page);
  const added = await api(page, "/mail/v1/accounts", {
    email: "studio@example.org", user: stack.user, password: stack.password,
    imap: { host: "127.0.0.1", port: stack.imap, secure: true }, smtp: { host: "127.0.0.1", port: stack.smtp, secure: true },
  });
  expect(added.ok()).toBe(true);
  const { account } = await added.json() as { account: { id: string } };
  const threads = async () => {
    const response = await page.request.get(stack.server + "/mail/v1/threads?limit=100&account=" + account.id, { headers: auth() });
    const data = await response.json() as { threads: { id: string; accountId: string; subject: string }[] };
    return data.threads.filter(t => t.subject === "Contract draft v3");
  };
  await expect.poll(async () => (await threads()).length, { timeout: 12_000 }).toBe(1);
  const second = (await threads()).find(t => t.accountId === account.id)!;
  await page.goto("/#mail/" + encodeURIComponent(second.id));
  const form = page.getByRole("form", { name: "Create linked task" });
  await page.getByTestId("mail-task").click();
  await form.getByLabel("Due date").fill("2027-01-08");
  await form.getByRole("button", { name: "Cancel" }).click();
  await page.getByTestId("mail-task").click();
  await expect(form.getByLabel("Due date")).toHaveValue("");
  const request = page.waitForRequest(r => new URL(r.url()).pathname === "/mail/v1/task");
  await form.getByLabel("Task title").press("Enter");
  const input = (await request).postDataJSON();
  expect(input).toEqual({ title: "Contract draft v3", accountID: account.id, threadID: second.id });
  await expect(page.getByRole("form", { name: "Task linked" })).toBeVisible();
});
