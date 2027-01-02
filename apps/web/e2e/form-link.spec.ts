// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Formular per öffentlichem Link gegen den echten Based-Server hinter dem eingeschränkten Tor (HTTPS wie im Betrieb,
// `real-stack.ts --share`): Der Besitzer teilt, ein Fremder ohne Based antwortet, die Antwort steht als Zeile in der
// Datenbank, „Stop sharing“ schließt die Adresse. Nichts geht nach außen, alles lauscht auf 127.0.0.1.
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

interface Stack { server: string; token: string; share?: string }
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const SHOTS = fileURLToPath(new URL("../test-results/screens/", import.meta.url));
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

let child: ChildProcess | undefined;
let stack: Stack;
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ baseURL }) => {
  child = fork("test/real-stack.ts", ["--web", baseURL!, "--mails", "1", "--share"], { cwd: serverDir, execArgv: ["--import", "tsx"] });
  stack = await new Promise<Stack>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Stack));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
});
test.afterAll(() => { child?.kill(); });

async function shots(page: Page, name: string, sizes = SIZES) {
  if (test.info().project.name !== "chromium") return;
  for (const size of sizes) for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; document.documentElement.style.colorScheme = t; }, theme);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}form-link-${name}-${size.width}-${theme}.png` });
  }
  await page.setViewportSize(sizes[0]!);
}
/** Nichts ragt seitlich hinaus. */
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** Datenbank „Feedback“ mit einem Formular anlegen und öffnen. */
async function seedForm(page: Page) {
  const blockID = await page.evaluate(async () => {
    interface Tx { put(r: unknown): void }
    interface Store { blocks: Map<string, { props?: { databaseID?: string } }>; databases: Map<string, Record<string, unknown>>; views: Map<string, { id: string; blockID: string }>; transact(name: string, f: (tx: Tx) => void): void }
    const b = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } }).__based;
    const blockID = await b.client.command({ op: "createDatabase", rows: 0, title: "Feedback" });
    const { store } = await b.client.openPage(blockID);
    const databaseID = store.blocks.get(blockID)!.props!.databaseID!;
    const db = store.databases.get(databaseID)!;
    const now = (Date.now() - 978_307_200_000) / 1000;
    const properties = [
      { id: "title", name: "Your name", type: "title" }, { id: "mail", name: "Email", type: "email" },
      { id: "team", name: "Which team are you on?", type: "select", options: [{ id: "a", name: "Design", color: "blue" }, { id: "b", name: "Engineering", color: "green" }] },
      { id: "days", name: "Which days suit you?", type: "multiSelect", options: ["Monday", "Tuesday", "Friday"].map((name, i) => ({ id: "d" + i, name, color: "gray" })) },
      { id: "from", name: "Start date", type: "date" }, { id: "note", name: "Anything else?", type: "text" }, { id: "ok", name: "You may contact me", type: "checkbox" },
      { id: "score", name: "Internal score", type: "number" },
    ];
    store.transact("Seed", (tx) => {
      tx.put({ kind: "database", data: { ...db, properties } });
      const view = { databaseID, blockID, createdAt: now, updatedAt: now, stamp: db.stamp };
      tx.put({ kind: "view", data: { ...view, id: "v-form-link", name: "Form", type: "form", sortKey: "0", properties: properties.map((p) => ({ id: p.id, visible: p.id !== "score" })), form: { title: "Team survey", description: "Takes two minutes.", questions: { mail: { required: true, description: "We only use it to reply." } } } } });
    });
    return blockID;
  });
  await page.evaluate((id) => (globalThis as unknown as { __based: { history: { navigate(r: unknown): void } } }).__based.history.navigate({ name: "page", id }), blockID);
  await expect(page.getByTestId("database-view")).toBeVisible();
  await page.getByRole("tab", { name: "Form", exact: true }).click();
  await expect(page.getByTestId("form-view")).toBeVisible();
}

test("Formular teilen: ohne Server steht da, was fehlt; Fremder antwortet; die Zeile ist da; Stop sharing schließt", async ({ browser, page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(SIZES[0]!);
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
  await seedForm(page);
  const panel = page.getByTestId("form-share");
  await page.getByRole("button", { name: "Share form" }).click();
  await expect(panel).toContainText("Sharing needs a Based server");
  await shots(page, "no-server", [SIZES[0]!]);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(stack.server);
  await page.getByLabel("Token").fill(stack.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("form-view")).toBeVisible();
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Share form" }).click();
  await expect(panel.getByRole("button", { name: "Create link" })).toBeVisible({ timeout: 20_000 });
  // Vor dem Teilen steht da, was Fremde sehen: auch Titel und Auswahlwerte.
  await expect(panel).toContainText("Anyone with the link can answer without an account. They see the title, questions and options, never the responses.");
  await shots(page, "create", [SIZES[0]!]);
  await panel.getByRole("button", { name: "Create link" }).click();
  const field = panel.getByLabel("Public link");
  await expect(field).toHaveValue(/\/share\/v1\/form\/[\w-]{32}$/);
  const url = await field.inputValue();
  await shots(page, "owner");

  const guest = await browser.newContext({ ignoreHTTPSErrors: true, viewport: SIZES[0]!, locale: "en-US" });
  const visitor = await guest.newPage();
  const errors: string[] = [];
  visitor.on("pageerror", (e) => errors.push(e.message));
  visitor.on("console", (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); });
  await visitor.goto(url);
  await expect(visitor.getByRole("heading", { name: "Team survey" })).toBeVisible();
  await expect(visitor.getByText("Internal score")).toHaveCount(0);
  await visitor.getByLabel("Your name").fill("Ada Lovelace");
  await visitor.getByRole("button", { name: "Submit" }).click();
  await expect(visitor.getByText("This question is required")).toBeVisible();
  await expect(visitor.getByLabel("Email")).toBeFocused();
  await shots(visitor, "visitor", [...SIZES, { width: 390, height: 844 }, { width: 320, height: 640 }]);
  await visitor.setViewportSize({ width: 320, height: 640 });
  expect(await fits(visitor)).toBe(true);
  await visitor.getByLabel("Email").fill("ada@example.com");
  await expect(visitor.getByText("This question is required")).toHaveCount(0);
  await visitor.getByLabel("Which team are you on?").selectOption({ label: "Engineering" });
  await visitor.getByLabel("Tuesday").check();
  await visitor.getByLabel("Friday").check();
  await visitor.getByLabel("Start date").fill("2027-02-03");
  await visitor.getByLabel("Anything else?").fill("Line one\nLine two");
  await visitor.getByLabel("You may contact me").check();
  // Nur in Chromium, wie `shots`: In WebKit hängt Playwright für ein Bild ein eigenes <style> in die Seite, das deren
  // Content Security Policy zu Recht ablehnt; die Meldung stünde dann unten in `errors`.
  if (test.info().project.name === "chromium") await visitor.screenshot({ path: `${SHOTS}form-link-visitor-full.png`, fullPage: true });
  await visitor.getByRole("button", { name: "Submit" }).click();
  await expect(visitor.getByRole("heading", { name: "Response sent" })).toBeVisible();
  await shots(visitor, "sent", [{ width: 390, height: 844 }]);
  await visitor.getByRole("button", { name: "Submit another response" }).click();
  await expect(visitor.getByLabel("Email")).toHaveValue("");

  // Beim Besitzer: eine Zeile mit allen Antworten, der Zähler am Link steht nach dem erneuten Öffnen auf 1.
  const database = page.getByTestId("database-view");
  await page.getByRole("tab", { name: "Table", exact: true }).click();
  await expect(database.getByText("Ada Lovelace")).toHaveCount(1, { timeout: 20_000 });
  for (const text of ["ada@example.com", "Engineering", "Tuesday", "Friday"]) await expect(database.getByText(text, { exact: true }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Form", exact: true }).click();
  await page.getByRole("button", { name: "Share form" }).click();
  await expect(panel).toContainText("1 response through this link");

  await panel.getByRole("button", { name: "Stop sharing" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Stop sharing" }).click();
  await expect(panel.getByRole("button", { name: "Create link" })).toBeVisible();
  await visitor.getByLabel("Email").fill("late@example.com");
  await visitor.getByRole("button", { name: "Submit" }).click();
  await expect(visitor.getByText("This form is not accepting responses.")).toBeVisible();
  await expect(visitor.getByLabel("Email")).toHaveValue("late@example.com");
  expect((await visitor.goto(url))!.status()).toBe(410);
  await expect(visitor.getByRole("heading", { name: "Form closed" })).toBeVisible();
  await shots(visitor, "closed", [{ width: 390, height: 844 }]);
  expect(errors).toEqual([]);
  await guest.close();
});
