import { expect, test, type Page, type Route } from "@playwright/test";
import { blockEditor } from "./editor-helpers.js";
import { smallWorld, uid, IDS, type World } from "../../../packages/core/test/fixtures/hybrid-world.js";

// BSD-317: Hybrid-Notion-Import im Browser – Export-ZIP wählen, Struktur zuerst, Inhalt im Hintergrund, gesperrte
// Platzhalterseite, Stand in der Seitenleiste, Fortsetzen nach einem Neuladen, Delta-Abgleich, Bericht mit
// Abweichungen. Notion ist dieselbe Fixture-Welt wie im Kern-Test (ZIP + API aus einer Quelle), als Fake-Server.

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS" };
const BASE = "http://notion.test/v1";

interface Fake { world: World; hold?: Promise<void>; children: number }

async function fakeNotion(page: Page, fake: Fake) {
  const transport = fake.world.transport();
  await page.route("http://notion.test/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const json = (status: number, body: string) => route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body });
    if (req.headers()["authorization"] !== "Bearer ntn_test_token") return json(401, JSON.stringify({ code: "unauthorized", message: "API token is invalid." }));
    const u = new URL(req.url());
    if (u.pathname === "/v1/users/me") return json(200, JSON.stringify({ object: "user", name: "Based import", bot: { workspace_name: "Elija" } }));
    if (/\/blocks\/[^/]+\/children$/.test(u.pathname)) { fake.children += 1; if (fake.hold) await fake.hold; }
    const r = await transport.send(req.method(), req.url(), {}, req.postData() ?? undefined);
    return json(r.status, Buffer.from(r.body).toString("utf8"));
  });
}

async function ready(page: Page) {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate((base) => { (globalThis as unknown as { __based: { notionBaseURL?: string } }).__based.notionBaseURL = base; }, BASE);
}

async function openNotionImport(page: Page) {
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByTestId("new-palette").getByRole("option", { name: /Import/ }).click();
  await page.getByRole("button", { name: /Connect Notion directly/ }).click();
  return page.getByRole("dialog", { name: "Import from Notion" });
}

const zipFile = (w: World) => ({ name: "Export-elija.zip", mimeType: "application/zip", buffer: Buffer.from(w.zip()) });

test("Hybrid-Import: Struktur zuerst, gesperrte Platzhalterseite, Fortsetzen nach Neuladen, Delta", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  const world = smallWorld();
  // „Notes“ fehlt im Export: ihr Inhalt kommt über die API – und die halten wir an, um den Zwischenstand zu sehen.
  world.pages.get(IDS.NOTES)!.inZip = false;
  let release!: () => void;
  const fake: Fake = { world, children: 0, hold: new Promise<void>((r) => (release = r)) };
  await fakeNotion(page, fake);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await ready(page);
  const dialog = await openNotionImport(page);
  await dialog.getByLabel("Integration token").fill("ntn_test_token");
  await dialog.getByTestId("hybrid-zip").setInputFiles(zipFile(world));
  await expect(dialog.locator(".hybrid-zip-name")).toHaveText("Export-elija.zip");
  // Mit Export gibt es keine Link-Liste: importiert wird alles Geteilte.
  await expect(dialog.getByLabel("Notion links")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Import with export" }).click();
  await page.getByTestId("notion-preview").getByRole("button", { name: "Start import" }).click({ timeout: 60_000 });

  // Struktur steht, 9 von 10 Seiten kommen sofort aus dem ZIP, eine wartet auf die (angehaltene) API.
  await expect(page.getByTestId("hybrid-running")).toHaveAttribute("data-phase", "content", { timeout: 60_000 });
  await expect(page.getByTestId("hybrid-progress")).toContainText("9 of 10 pages loaded", { timeout: 60_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("hybrid-pill")).toHaveText("Importing · 9 / 10");
  await expect(page.getByRole("treeitem", { name: "Home", exact: true })).toBeVisible();

  // Die wartende Seite ist da, aber gesperrt.
  await page.getByRole("treeitem", { name: "Home", exact: true }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Home");
  await expect(blockEditor(page)).toContainText("Welcome home");
  await expect(page.getByTestId("import-pending")).toHaveCount(0);
  await blockEditor(page).getByText("Notes", { exact: true }).first().click();
  await expect(page.getByLabel("Page title")).toHaveValue("Notes");
  await expect(page.getByTestId("import-pending")).toBeVisible();
  await expect(page.getByLabel("Page title")).not.toBeEditable();

  // Neuladen mitten im Import: der Stand bleibt, die Seitenleiste bietet das Fortsetzen an.
  // (Neuladen nur in Chromium: WebKit-Testprofile haben kein OPFS, die Datenbank wäre weg. Dort: anhalten.)
  if (browserName === "chromium") {
    await page.reload();
    await ready(page);
  } else {
    await page.getByTestId("hybrid-pill").click();
    await page.getByRole("dialog").getByRole("button", { name: "Pause" }).click();
    await page.keyboard.press("Escape");
  }
  await expect(page.getByTestId("hybrid-pill")).toHaveText("Import paused · 1 page left");
  await expect(page.getByTestId("import-pending")).toBeVisible();
  release();
  fake.hold = undefined;
  await page.getByTestId("hybrid-pill").click();
  const again = page.getByRole("dialog", { name: "Import from Notion" });
  await expect(again.getByTestId("hybrid-paused")).toContainText("1 page is still waiting for content");
  await again.getByLabel("Integration token").fill("ntn_test_token");
  await again.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("hybrid-summary")).toContainText("Imported 6 pages, 4 rows, 2 databases.", { timeout: 60_000 });
  await expect(page.getByTestId("hybrid-report")).toContainText("1 page is in Notion but not in the export");
  await expect(page.getByTestId("hybrid-report")).not.toContainText("ntn_test_token");
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("hybrid-pill")).toHaveCount(0);
  expect(world.get("comments")).toBe(0);
  // Die Seite ist entsperrt und hat ihren Inhalt; genau eine Inhaltsanfrage ging an Notion.
  await expect(page.getByTestId("import-pending")).toHaveCount(0);
  await expect(blockEditor(page)).toContainText("Notes body");
  // Inhaltsanfragen gab es nur für diese eine Seite (die vor dem Neuladen angehaltene zählt mit).
  const contentRequests = world.get("children");
  expect(contentRequests).toBeGreaterThanOrEqual(1);
  expect(contentRequests).toBeLessThanOrEqual(2);

  // Delta: in Notion ändert sich eine Seite; „Update from Notion“ holt nur sie.
  const spec = world.pages.get(IDS.SPEC)!;
  spec.body = [{ t: "p", id: uid(0xb, 10), text: "Spec body, changed in Notion" }, { t: "sub", id: IDS.DEEP }];
  spec.edited = new Date(Date.now() + 60_000).toISOString();
  const third = await openNotionImport(page);
  await third.getByLabel("Integration token").fill("ntn_test_token");
  await third.getByTestId("hybrid-update").getByRole("button", { name: "Update from Notion" }).click();
  await expect(page.getByTestId("hybrid-summary")).toContainText("Updated from Notion", { timeout: 60_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  expect(world.get("children")).toBe(contentRequests + 1);
  await page.getByRole("treeitem", { name: "Home", exact: true }).click();
  await blockEditor(page).getByText("Spec", { exact: true }).first().click();
  await expect(page.getByLabel("Page title")).toHaveValue("Spec");
  await expect(blockEditor(page)).toContainText("Spec body, changed in Notion");
});

// BSD-565: Notion liefert große Exporte in Teilen; einzeln geladen werden alle zusammen gewählt.
test("Hybrid-Import: einzeln geladene Teil-ZIPs zusammen wählen", async ({ page }) => {
  test.setTimeout(120_000);
  const world = smallWorld();
  await fakeNotion(page, { world, children: 0 });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await ready(page);
  const dialog = await openNotionImport(page);
  await dialog.getByLabel("Integration token").fill("ntn_test_token");
  const { writeZip } = await import("../../../packages/core/src/interop/zip.js");
  const files = world.files().map((f) => ({ path: "Export/" + f.path, data: f.data }));
  const half = Math.ceil(files.length / 2);
  const part = (n: number, list: typeof files) => ({ name: `Export-elija-Part-${n}.zip`, mimeType: "application/zip", buffer: Buffer.from(writeZip(list, world.exportedAt)) });
  await dialog.getByTestId("hybrid-zip").setInputFiles([part(2, files.slice(half)), part(1, files.slice(0, half))]);
  await expect(dialog.locator(".hybrid-zip-name")).toHaveText("Export-elija-Part-1.zip + 1 more");
  await dialog.getByRole("button", { name: "Import with export" }).click();
  await page.getByTestId("notion-preview").getByRole("button", { name: "Start import" }).click({ timeout: 60_000 });
  await expect(page.getByTestId("hybrid-summary")).toContainText("Imported 6 pages, 4 rows, 2 databases.", { timeout: 60_000 });
  await expect(page.getByTestId("hybrid-report")).not.toContainText("in Notion but not in the export");
  // Inhalt kam aus den Teilen, nicht über die API.
  expect(world.get("children")).toBe(0);
});

test("Hybrid-Import: Markdown-Export wird erklärt statt halb importiert", async ({ page }) => {
  const world = smallWorld();
  await fakeNotion(page, { world, children: 0 });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await ready(page);
  const dialog = await openNotionImport(page);
  await dialog.getByLabel("Integration token").fill("ntn_test_token");
  const { writeZip } = await import("../../../packages/core/src/interop/zip.js");
  const md = writeZip([{ path: "Export/Home 11111111111111111111111111111111.md", data: new TextEncoder().encode("# Home\n") }]);
  await dialog.getByTestId("hybrid-zip").setInputFiles({ name: "Export-md.zip", mimeType: "application/zip", buffer: Buffer.from(md) });
  await dialog.getByRole("button", { name: "Import with export" }).click();
  await expect(page.getByTestId("hybrid-error")).toContainText("needs the HTML export");
  await expect(page.getByRole("treeitem", { name: "Home", exact: true })).toHaveCount(0);
});

// #900: eigene Phase nach dem Import, fehlendes Recht sichtbar und dort fortsetzbar, Herkunft am Kommentar.
test("Hybrid-Import: offene Kommentare, erst ohne Leserecht, dann fortgesetzt", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  const shot = async (name: string) => {
    if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
    for (const scheme of ["light", "dark"] as const) for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [375, 812]] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `test-results/screens/notion-comments-${name}-${scheme}-${width}.png`, animations: "disabled" });
    }
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1280, height: 820 });
  };
  const world = smallWorld();
  world.comment(IDS.HOME, uid(0xc, 1), uid(0xc, 2), "Is this still current?");
  world.comment(IDS.HOME, uid(0xc, 3), uid(0xc, 2), "Yes, since May.", { by: "Jo" });
  world.canReadComments = false;
  await fakeNotion(page, { world, children: 0 });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await ready(page);
  const dialog = await openNotionImport(page);
  await dialog.getByLabel("Integration token").fill("ntn_test_token");
  await dialog.getByText("Options", { exact: true }).click();
  await dialog.getByTestId("hybrid-zip").setInputFiles(zipFile(world));
  await dialog.getByRole("checkbox", { name: "Open comments" }).check();
  await dialog.getByRole("checkbox", { name: "Open comments" }).scrollIntoViewIfNeeded();
  await shot("options");
  // Am Handy endet die Zeile mit der Export-Datei am selben Rand wie der Knopf zum Starten.
  await page.setViewportSize({ width: 375, height: 812 });
  const edge = async (name: string) => { const box = (await dialog.getByRole("button", { name }).boundingBox())!; return box.x + box.width; };
  await expect.poll(async () => await edge("Change…") - await edge("Import with export")).toBeLessThanOrEqual(1);
  expect(await edge("Import with export")).toBeLessThanOrEqual(340);
  await page.setViewportSize({ width: 1280, height: 820 });
  await dialog.getByRole("button", { name: "Import with export" }).click();
  await page.getByTestId("notion-preview").getByRole("button", { name: "Start import" }).click({ timeout: 60_000 });
  await expect(page.getByTestId("hybrid-summary")).toBeVisible({ timeout: 60_000 });
  const note = page.getByTestId("notion-comments");
  await expect(note).toHaveAttribute("data-state", "blocked", { timeout: 30_000 });
  await expect(note).toContainText("Turn on “Read comments”");
  expect(world.get("comments")).toBe(1);
  await note.scrollIntoViewIfNeeded();
  await shot("blocked");

  world.canReadComments = true;
  await note.getByRole("button", { name: "Continue comments" }).click();
  await expect(note).toHaveAttribute("data-state", "done", { timeout: 30_000 });
  await expect(note).toContainText("2 comments added");
  await shot("done");
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await page.getByRole("treeitem", { name: "Home", exact: true }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Home");
  await page.getByRole("button", { name: "Page comments, 2" }).click();
  const first = page.getByTestId("page-comment").first();
  await expect(first).toContainText("Mira");
  await expect(first).toContainText("from Notion");
  await expect(page.getByTestId("page-comment").nth(1)).toContainText("Yes, since May.");
  await shot("page");
});
