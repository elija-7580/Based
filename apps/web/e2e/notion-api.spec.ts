import { expect, test, type Page, type Route } from "@playwright/test";
import { blockEditor } from "./editor-helpers.js";
import { readFileSync } from "node:fs";

// BSD-217 Teil 2: Import direkt aus Notion über die API – Dialog, Token prüfen, Fortschritt, Bericht; gegen die
// Routen der Golden Fixtures (fixtures/import/notion-api.utc.json, dieselben wie im Kern-Test), als Fake-Server über
// page.route. Geprüft wird, dass Struktur ankommt: Seiten, Spalten mit Breite, Datenbank mit ihren Ansichten, Bild.

interface Api { routes: Record<string, unknown>; failFirst?: Record<string, number>; files?: Record<string, string> }
const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/import/notion-api.utc.json", import.meta.url), "utf8")) as { cases: { input: { api: Api; targets: string[] } }[] };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS" };
const BASE = "http://notion.test/v1";

async function fakeNotion(page: Page, api: Api, seen: { auth: Set<string>; count: number; comments?: number }) {
  const fail = { ...(api.failFirst ?? {}) };
  await page.route("http://notion.test/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const u = new URL(req.url());
    let key = `${req.method()} ${u.pathname.replace(/^\/v1\//, "")}`;
    const db = u.searchParams.get("database_id");
    if (db !== null) key += `?database_id=${db}`;
    seen.count += 1;
    seen.auth.add(req.headers()["authorization"] ?? "");
    if (key === "GET comments") seen.comments = (seen.comments ?? 0) + 1;
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      route.fulfill({ status, headers: { ...CORS, "content-type": "application/json", "access-control-expose-headers": "retry-after", ...headers }, body: JSON.stringify(body) });
    if (req.headers()["authorization"] !== "Bearer ntn_test_token") return json(401, { code: "unauthorized", message: "API token is invalid." });
    if (key === "GET users/me") return json(200, { object: "user", name: "Based import", bot: { workspace_name: "Elija" } });
    if ((fail[key] ?? 0) > 0) {
      fail[key]! -= 1;
      return json(429, { code: "rate_limited", message: "slow down" }, { "retry-after": "0" });
    }
    // Woran Based nach der Vorschau erkennt, ob sich in Notion etwas geändert hat (#898).
    const r = api.routes[key] ?? (key === "POST search" ? { object: "list", results: [], has_more: false, next_cursor: null } : undefined);
    return r !== undefined ? json(200, r) : json(404, { object: "error", code: "object_not_found", message: `Could not find ${key}` });
  });
  await page.route("https://files.example.com/**", (route) => {
    const f = api.files?.[new URL(route.request().url()).pathname];
    return f !== undefined ? route.fulfill({ status: 200, headers: { ...CORS, "content-type": "image/png" }, body: Buffer.from(f, "base64") }) : route.fulfill({ status: 404, headers: CORS });
  });
}

async function openNotionImport(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate((base) => { (globalThis as unknown as { __based: { notionBaseURL?: string } }).__based.notionBaseURL = base; }, BASE);
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByTestId("new-palette").getByRole("option", { name: /Import/ }).click();
  await page.getByRole("button", { name: /Connect Notion directly/ }).click();
  return page.getByRole("dialog", { name: "Import from Notion" });
}

test("Notion-API-Import: Token prüfen, importieren mit Fortschritt, Struktur und Ansichten kommen an", async ({ page }) => {
  test.setTimeout(90_000);
  const seen = { auth: new Set<string>(), count: 0, comments: 0 };
  const input = fixture.cases[0]!.input;
  await fakeNotion(page, input.api, seen);
  const dialog = await openNotionImport(page);
  // Drei Anfragen je Sekunde gelten für Notion; der Fake-Server hat keine Grenze. Der Abbruch-Test unten läuft im echten Takt.
  await page.evaluate(() => { (globalThis as unknown as { __based: { notionRequestsPerSecond?: number } }).__based.notionRequestsPerSecond = 20; });

  // Falsches Token: verständliche Meldung, kein Import
  await dialog.getByLabel("Integration token").fill("wrong");
  await dialog.getByRole("button", { name: "Check" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Notion rejected the integration token");

  await dialog.getByLabel("Integration token").fill("ntn_test_token");
  await dialog.getByRole("button", { name: "Check" }).click();
  await expect(dialog.getByTestId("notion-verified")).toHaveText("Connected as Based import · Elija");

  await dialog.getByText("Options", { exact: true }).click();
  await dialog.getByLabel("Notion links").fill(input.targets[0]! + "\nnot a link");
  await expect(dialog.getByRole("alert")).toContainText("One line isn’t a Notion link");
  await dialog.getByLabel("Notion links").fill(input.targets[0]!);
  await dialog.getByRole("button", { name: "Import 1 link" }).click();
  await expect(page.getByTestId("notion-progress")).toBeVisible();
  const preview = page.getByTestId("notion-preview");
  await expect(preview).toContainText("At least 1 page", { timeout: 60_000 });
  await expect(preview).toContainText("Project Hub");
  await expect(page.getByRole("treeitem", { name: "Project Hub", exact: true })).toHaveCount(0);
  await preview.getByRole("button", { name: "Start import" }).click();

  const summary = page.getByTestId("import-summary");
  await expect(summary).toHaveText("Imported 2 pages, 2 databases, 3 rows, 1 attached file.", { timeout: 60_000 });
  await expect(page.getByTestId("notion-copy-report")).toBeVisible();
  // Das Token steht nie im Bericht.
  const done = page.getByRole("dialog", { name: "Import" });
  await expect(done).not.toContainText("ntn_test_token");
  await done.getByRole("button", { name: "Open" }).click();

  // Struktur: Seite mit Spalten (30/70), Unterseite, Datenbank mit ihren Ansichten
  await expect(page.getByLabel("Page title")).toHaveValue("Project Hub");
  // Die Seite hat einen Synced Block (im Block-Editor Teil derselben Seite); geprüft wird der Editor der Seite.
  const editor = blockEditor(page);
  await expect(editor).toBeVisible();
  await expect(editor.locator('.bx2-block[data-type="columnList"] .bx2-column').first()).toBeVisible();
  await expect(page.getByRole("treeitem", { name: "Project Hub", exact: true })).toBeVisible();
  for (const name of ["All tasks", "Board"]) await expect(page.getByRole("tab", { name, exact: true }).first()).toBeVisible();
  expect(seen.count).toBeGreaterThan(25);

  // Token gemerkt (verschlüsselt): beim nächsten Öffnen ohne Eingabe nutzbar; erneuter Import legt nichts doppelt an.
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByTestId("new-palette").getByRole("option", { name: /Import/ }).click();
  await page.getByRole("button", { name: /Connect Notion directly/ }).click();
  const again = page.getByRole("dialog", { name: "Import from Notion" });
  await expect(again.getByLabel("Integration token")).toHaveAttribute("placeholder", /Saved on this device/);
  await again.getByText("Options", { exact: true }).click();
  await again.getByLabel("Notion links").fill(input.targets[0]!);
  await again.getByRole("button", { name: "Import 1 link" }).click();
  await page.getByTestId("notion-preview").getByRole("button", { name: "Start import" }).click({ timeout: 60_000 });
  await expect(summary).toBeVisible({ timeout: 60_000 });
  await page.getByRole("dialog", { name: "Import" }).getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("treeitem", { name: "Project Hub", exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("ntn_test_token");
  // #900: ohne „Open comments“ fragt Based nie nach Kommentaren.
  expect(seen.comments).toBe(0);
});

test("Notion-API-Import: Abbrechen beendet den Lauf und schreibt nichts", async ({ page }) => {
  const seen = { auth: new Set<string>(), count: 0 };
  const input = fixture.cases[0]!.input;
  await fakeNotion(page, input.api, seen);
  const dialog = await openNotionImport(page);
  await dialog.getByLabel("Integration token").fill("ntn_test_token");
  await dialog.getByText("Options", { exact: true }).click();
  await dialog.getByLabel("Notion links").fill(input.targets[0]!);
  await dialog.getByRole("button", { name: "Import 1 link" }).click();
  await expect(page.getByTestId("notion-progress")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog.getByLabel("Integration token")).toBeVisible();
  const before = seen.count;
  await page.waitForTimeout(1500);
  expect(seen.count).toBeLessThanOrEqual(before + 3);
  await expect(page.getByRole("treeitem", { name: "Project Hub", exact: true })).toHaveCount(0);
});

test("Notion-API-Import: offene Kommentare als eigene Phase (#900)", async ({ page }) => {
  test.setTimeout(90_000);
  const seen = { auth: new Set<string>(), count: 0 };
  const input = fixture.cases[0]!.input;
  await fakeNotion(page, input.api, seen);
  const asked: string[] = [];
  await page.route("http://notion.test/v1/comments?**", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const on = new URL(route.request().url()).searchParams.get("block_id")!;
    asked.push(on);
    const at = "2026-05-01T10:00:00.000Z";
    const results = asked.length === 1 ? [{ object: "comment", id: "0c000000-0000-4000-8000-000000000001", discussion_id: "0c000000-0000-4000-8000-000000000002", parent: { type: "page_id", page_id: on }, created_time: at, last_edited_time: at, created_by: { object: "user", id: "0c000000-0000-4000-8000-000000000003" }, display_name: { type: "user", resolved_name: "Mira" }, rich_text: [{ type: "text", plain_text: "Is this still current?" }] }] : [];
    return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ object: "list", results, has_more: false, next_cursor: null }) });
  });
  const dialog = await openNotionImport(page);
  await page.evaluate(() => { (globalThis as unknown as { __based: { notionRequestsPerSecond?: number } }).__based.notionRequestsPerSecond = 20; });
  await dialog.getByLabel("Integration token").fill("ntn_test_token");
  await dialog.getByText("Options", { exact: true }).click();
  await dialog.getByLabel("Notion links").fill(input.targets[0]!);
  const wanted = dialog.getByRole("checkbox", { name: "Open comments" });
  await expect(wanted).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "Also comments on text passages" })).toHaveCount(0);
  await wanted.check();
  await expect(dialog.getByRole("checkbox", { name: "Also comments on text passages" })).not.toBeChecked();
  await dialog.getByRole("button", { name: "Import 1 link" }).click();
  await page.getByTestId("notion-preview").getByRole("button", { name: "Start import" }).click({ timeout: 60_000 });
  await expect(page.getByTestId("import-summary")).toHaveText("Imported 2 pages, 2 databases, 3 rows, 1 attached file.", { timeout: 60_000 });
  const note = page.getByTestId("notion-comments");
  await expect(note).toHaveAttribute("data-state", "done", { timeout: 30_000 });
  await expect(note).toContainText("1 comment added");
  await expect(note).toContainText("Comments on 3 database rows were not read");
  expect(asked).toHaveLength(2);
});
