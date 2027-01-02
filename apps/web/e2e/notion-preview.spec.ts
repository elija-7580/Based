// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #898: Vorschau vor dem Schreiben (API und Hybrid), Abbrechen ohne Records, Bericht mit Zielen, zweiter Import ohne
// Duplikate und mit geschützten lokalen Änderungen. Notion ist die Fixture-Welt des Kern-Tests mit einer Ansicht, die Based
// nicht kennt, einer Schaltfläche, Relationen, einem Bild und einer Datei, die Notion nicht mehr hergibt.
import { randomBytes } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";
import { blockEditor } from "./editor-helpers.js";
import { test as stored } from "./replay/fixture.js"; // WebKit braucht für OPFS ein dauerhaftes Profil (BSD-416).
import { IDS, smallWorld, uid, type World } from "../../../packages/core/test/fixtures/hybrid-world.js";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS" };
const BASE = "http://notion.test/v1";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

function lossyWorld(): World {
  const w = smallWorld(), tasks = w.databases.get(IDS.TASKS)!, home = w.pages.get(IDS.HOME)!;
  tasks.properties.Go = { id: "go", name: "Go", type: "button", button: {} };
  tasks.views.push({ object: "view", id: uid(0x99, 60), name: "Feed view", type: "feed", data_source_id: tasks.ds, parent: { type: "database_id", database_id: tasks.id }, filter: null, sorts: [], configuration: { type: "feed" } });
  const image = (n: number, name: string) => ({ t: "raw" as const, id: uid(0xb, n), type: "image", body: { type: "file", file: { url: `https://files.example.com/${name}` }, caption: [] } });
  home.body = [...home.body, image(50, "here.png"), image(51, "gone.png")];
  return w;
}

async function open(page: Page, world: World) {
  const transport = world.transport();
  // Eigene Bytes je Aufruf: Based legt gleiche Inhalte nur einmal ab, und WebKit teilt OPFS je Port über alle Profile und Läufe.
  const png = Buffer.concat([PNG, randomBytes(8)]);
  await page.route("http://notion.test/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.headers()["authorization"] !== "Bearer ntn_test_token") return route.fulfill({ status: 401, headers: CORS, contentType: "application/json", body: JSON.stringify({ code: "unauthorized", message: "API token is invalid." }) });
    const r = await transport.send(req.method(), req.url(), {}, req.postData() ?? undefined);
    return route.fulfill({ status: r.status, headers: { ...CORS, "content-type": "application/json" }, body: Buffer.from(r.body).toString("utf8") });
  });
  await page.route("https://files.example.com/**", (route) => route.request().url().endsWith("here.png")
    ? route.fulfill({ status: 200, headers: { ...CORS, "content-type": "image/png" }, body: png }) : route.fulfill({ status: 404, headers: CORS }));
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate((base) => {
    Object.assign((globalThis as unknown as { __based: object }).__based, { notionBaseURL: base, notionRequestsPerSecond: 50 });
  }, BASE);
}

async function begin(page: Page, world: World, path: "api" | "hybrid", token = "ntn_test_token") {
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByTestId("new-palette").getByRole("option", { name: /Import/ }).click();
  await page.getByRole("button", { name: /Connect Notion directly/ }).click();
  const dialog = page.getByRole("dialog", { name: "Import from Notion" });
  await dialog.getByLabel("Integration token").fill(token);
  if (path === "hybrid") await dialog.getByTestId("hybrid-zip").setInputFiles({ name: "Export-test.zip", mimeType: "application/zip", buffer: Buffer.from(world.zip()) });
  await dialog.getByRole("button", { name: path === "hybrid" ? "Import with export" : "Import everything shared" }).click();
}

async function read(page: Page, world: World, path: "api" | "hybrid") {
  await begin(page, world, path);
  const preview = page.getByTestId("notion-preview");
  await expect(preview).toBeVisible({ timeout: 60_000 });
  return preview;
}

/** Kurz nach „Cancel“ gilt der Dialog noch als beschäftigt und lässt Escape liegen. */
const closeDialog = (page: Page) => expect(async () => {
  if (await page.getByRole("dialog").count() > 0) await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 1000 });
}).toPass({ timeout: 15_000 });

async function shots(page: Page, name: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || test.info().project.name !== "chromium") return;
  for (const scheme of ["light", "dark"] as const) for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [375, 812]] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `test-results/screens/notion-preview-${name}-${scheme}-${width}.png`, animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const path of ["api", "hybrid"] as const) {
  test(`Vorschau (${path}): abbrechen schreibt nichts, der Bericht führt zu den Zielen, erneut nichts doppelt`, async ({ page }) => {
    test.setTimeout(150_000);
    const world = lossyWorld(), home = page.getByRole("treeitem", { name: "Home", exact: true });
    await open(page, world);

    const preview = await read(page, world, path);
    await expect(preview).toContainText(path === "hybrid" ? "Export-test.zip" : "Everything shared with the integration");
    await expect(preview).toContainText("6 pages, 4 rows, 2 databases");
    await expect(preview).toContainText("Home, Other tree");
    await expect(preview).toContainText("“Feed view” is a feed view in Notion");
    await expect(preview).toContainText("Button actions ignored");
    await shots(page, path);
    await expect(home).toHaveCount(0);
    await preview.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Integration token")).toBeVisible();
    await expect(page.getByTestId("hybrid-pill")).toHaveCount(0);
    await expect(home).toHaveCount(0);
    await closeDialog(page);

    await (await read(page, world, path)).getByRole("button", { name: "Start import" }).click();
    const summary = page.getByTestId(path === "hybrid" ? "hybrid-summary" : "import-summary");
    await expect(summary).toContainText("Imported 6 pages", { timeout: 60_000 });
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("notion-copy-report")).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Feed view" })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Feed view" })).toHaveCSS("text-decoration-line", "underline");
    await shots(page, `${path}-report`);
    await dialog.getByRole("link", { name: "Tasks / Go" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByLabel("Page title")).toHaveValue("Tasks");
    await expect(page.getByRole("tab", { name: "Feed view", exact: true }).first()).toBeVisible();
    await expect(page.getByText("Ada", { exact: true }).first()).toBeVisible();

    // Lokal geändert, dann noch einmal importiert.
    await home.click();
    await expect(page.getByLabel("Page title")).toHaveValue("Home");
    await expect(blockEditor(page)).toContainText("Welcome home");
    await page.getByLabel("Page title").fill("Home, mine");
    await page.getByLabel("Page title").press("Tab");
    const mine = page.getByRole("treeitem", { name: "Home, mine", exact: true });
    await expect(mine).toBeVisible();
    await (await read(page, world, path)).getByRole("button", { name: "Start import" }).click();
    await expect(summary).toBeVisible({ timeout: 60_000 });
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await expect(mine).toHaveCount(1);
    await expect(home).toHaveCount(0);
    await expect(page.getByRole("treeitem", { name: "Other tree", exact: true })).toHaveCount(1);
  });
}

test("Vorschau: eine nicht ladbare Datei steht im Bericht mit ihrer Seite", async ({ page }) => {
  test.setTimeout(90_000);
  const world = lossyWorld();
  await open(page, world);
  await (await read(page, world, "api")).getByRole("button", { name: "Start import" }).click();
  await expect(page.getByTestId("import-summary")).toContainText("1 attached file", { timeout: 60_000 });
  const line = page.getByRole("dialog").getByRole("listitem").filter({ hasText: "gone.png" });
  await line.getByRole("link", { name: "Home" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Home");
});

test("Hybrid mit ungültigem Token: der Bericht gehört zu diesem Lauf, erst ohne und dann mit früherem Import", async ({ page }) => {
  test.setTimeout(120_000);
  const world = lossyWorld(), stopped = page.getByTestId("hybrid-error");
  await open(page, world);
  const refused = async () => {
    await begin(page, world, "hybrid", "ntn_wrong");
    await expect(stopped).toContainText("token", { timeout: 30_000 });
    await expect(stopped.getByTestId("notion-copy-report")).toBeVisible();
    await expect(stopped).not.toContainText("Nothing is lost");
    await expect(stopped.getByRole("button", { name: "Continue" })).toHaveCount(0);
    await stopped.getByRole("button", { name: "Hide" }).click();
    await expect(stopped).toHaveCount(0);
  };
  await refused();
  await expect(page.getByTestId("hybrid-update")).toHaveCount(0);
  await closeDialog(page);
  await (await read(page, world, "hybrid")).getByRole("button", { name: "Start import" }).click();
  await expect(page.getByTestId("hybrid-summary")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await refused();
  const update = page.getByTestId("hybrid-update").getByRole("button", { name: "Update from Notion" });
  // „Update from Notion“ selbst scheitert am Token: der fertige Stand bleibt, der Knopf auch nach dem Neuladen.
  await page.getByLabel("Integration token").fill("ntn_wrong");
  await update.click();
  await expect(stopped).toContainText("token", { timeout: 30_000 });
  await expect(update).toBeVisible();
  await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem("based:notion-hybrid:v2") ?? "{}") as { phase?: string }).phase)).toBe("done");
  // Auf dem Handy steht der Knopf unter dem Text, nicht neben einer schmalen Spalte.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => (await page.getByTestId("hybrid-update").locator("p").boundingBox())?.width ?? 0).toBeGreaterThan(200);
});

/** Abgelegte Dateien (OPFS) aller Importe auf diesem Gerät. */
const storedFiles = (page: Page) => page.evaluate(async () => {
  type Dir = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> };
  const count = async (dir: Dir): Promise<number> => {
    let n = 0;
    for await (const [, h] of dir.entries()) n += h.kind === "file" ? 1 : await count(h as Dir);
    return n;
  };
  let n = 0;
  for await (const [name, h] of (await navigator.storage.getDirectory() as Dir).entries()) if (h.kind === "directory" && /assets/.test(name)) n += await count(h as Dir);
  return n;
});

function covered(): World {
  const world = lossyWorld();
  world.pages.get(IDS.HOME)!.cover = { type: "file", file: { url: "https://files.example.com/cover-here.png" } };
  return world;
}

stored("Hybrid: Symbole und Titelbilder liegen erst nach „Start import“ auf dem Gerät, nicht nach einem Abbruch", async ({ page }) => {
  stored.setTimeout(120_000);
  const world = covered();
  await open(page, world);
  const before = await storedFiles(page);
  await (await read(page, world, "hybrid")).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Integration token")).toBeVisible();
  expect(await storedFiles(page)).toBe(before);
  await closeDialog(page);
  await (await read(page, world, "hybrid")).getByRole("button", { name: "Start import" }).click();
  await expect(page.getByTestId("hybrid-summary")).toBeVisible({ timeout: 60_000 });
  expect(await storedFiles(page)).toBeGreaterThan(before);
});

// Nach dem Neuladen fragt der Test Notion nicht mehr: WebKit umgeht dann im dauerhaften Profil `page.route`.
stored("Hybrid: während der Vorschau geschlossen, danach liegt keine Datei auf dem Gerät", async ({ page }) => {
  stored.setTimeout(90_000);
  const world = covered();
  await open(page, world);
  const before = await storedFiles(page);
  await read(page, world, "hybrid");
  expect(await storedFiles(page)).toBe(before);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  expect(await storedFiles(page)).toBe(before);
  await expect(page.getByTestId("hybrid-pill")).toHaveCount(0);
});
