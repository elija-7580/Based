import { expect, test, type Page } from "@playwright/test";
import { openMoreArea } from "./more-areas.js";
import { userSelect } from "./user-select.js";

// Feedback vom 11.11.: (1) die Icon-Zeile im Fuß der Seitenleiste verschwand bei schmaler Leiste, (2) die Seitenleiste
// ließ sich nicht sichtbar ausblenden (nur ⌘\, das es auf deutschen Tastaturen nicht gibt), (3) Home konnte keine Seite
// sein, (4) der Graph baute sich neu auf, sobald eine Seite dazukam.

type Client = { command: (c: Record<string, unknown>) => Promise<unknown> };
const command = <T,>(page: Page, c: Record<string, unknown>) => page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c) as Promise<T>;
const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });

async function ready(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

test("schmale Seitenleiste: Trash und Settings bleiben ganz sichtbar, der Status kürzt", async ({ page }) => {
  // kleinste Breite seit der Icon-Leiste (11.12.2026): 56 px Leiste + 176 px Seitenbaum
  await page.addInitScript(() => localStorage.setItem("based.sidebarWidth", "200"));
  await ready(page);
  const side = (await nav(page).boundingBox())!;
  expect(Math.round(side.width)).toBe(232);
  const tools = nav(page).getByRole("group", { name: "Workspace tools" });
  for (const name of ["Trash", "Settings"]) {
    const b = (await tools.getByRole("button", { name }).boundingBox())!;
    expect(b.width).toBeGreaterThan(20);
    expect(b.x).toBeGreaterThanOrEqual(side.x);
    expect(b.x + b.width).toBeLessThanOrEqual(side.x + side.width);
  }
  // auch mit langem Status (z. B. „· 411 files uploading“) bleibt die Zeile in der Leiste
  await page.evaluate(() => {
    const { client } = (globalThis as unknown as { __based: { client: { getState(): { status: object }; set(patch: object): void } } }).__based;
    client.set({ status: { ...client.getState().status, state: "offline", assets: { uploads: 411, downloads: 0, failed: 0, paused: "offline" } } });
  });
  await expect(page.getByTestId("sync-status")).toHaveText(/411 files/);
  const status = (await page.getByTestId("sync-status").boundingBox())!;
  expect(status.x + status.width).toBeLessThanOrEqual(side.x + side.width);
  await tools.getByRole("button", { name: "Settings" }).click();
  await expect(page).toHaveURL(/#appearance|#settings|#prefs/);
});

test("Seitenleiste ausblenden: Knopf in der Kopfzeile, zurück über „Show sidebar“, Taste an der Stelle von \\", async ({ page }) => {
  await ready(page);
  // seit 11.12.2026: ausgeblendet wird die Leiste des Bereichs, die Icon-Leiste bleibt stehen
  const view = page.locator("nav.sidebar .sidebar-view");
  await page.getByTestId("sidebar-hide").click();
  // Der neue kompakte Kopf setzt „Show sidebar“ direkt unter den Mauszeiger.
  await page.mouse.move(700, 450);
  await expect(view).toBeHidden();
  await expect(page.getByTestId("rail")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(view).toBeHidden();
  await page.getByTestId("sidebar-show").click();
  await expect(view).toBeVisible();
  await expect(page.getByTestId("sidebar-hide")).toBeVisible();
  // Der Zeiger steht noch dort, wo „Show sidebar“ war: am linken Rand zeigt die ausgeblendete Leiste sich schwebend
  // (BSD-203), sobald der Browser nach dem Umbau ein mouseenter nachliefert. Für diesen Test weg vom Rand.
  await page.mouse.move(700, 450);
  // deutsche Belegung: die Taste an der Stelle von \ liefert „#“
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "#", code: "Backslash", metaKey: true, bubbles: true })));
  await expect(view).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", code: "Digit7", metaKey: true, altKey: true, shiftKey: true, bubbles: true })));
  await expect(view).toBeVisible();
});

test("Home kann eine Seite sein: Set as Home, Home öffnet sie, Dashboard bleibt über ⌘K, zurückstellen", async ({ page }) => {
  await ready(page);
  const id = await command<string>(page, { op: "createPage", title: "My start" });
  const row = nav(page).getByRole("treeitem", { name: "My start" });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Set as Home" }).click();
  await nav(page).getByRole("button", { name: "Library" }).click();
  await nav(page).getByRole("button", { name: "Home" }).click();
  await expect(page).toHaveURL(new RegExp(`#page-${id}`));
  await expect(nav(page).getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");

  // neuer Tab startet dort; das Dashboard bleibt erreichbar
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").fill("dashboard");
  await page.getByRole("option", { name: /^Today/ }).click();
  await expect(page).toHaveURL(/#home/);

  // Einstellungen zeigen die Wahl; zurück aufs Dashboard über das Seitenmenü
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Use Today as Home" }).click();
  await nav(page).getByRole("button", { name: "Library" }).click();
  await nav(page).getByRole("button", { name: "Home" }).click();
  await expect(page).toHaveURL(/#home/);

  // gewählte Seite im Papierkorb: Home fällt aufs Dashboard zurück
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Set as Home" }).click();
  await command(page, { op: "trash", ids: [id] });
  await nav(page).getByRole("button", { name: "Library" }).click();
  await nav(page).getByRole("button", { name: "Home" }).click();
  await expect(page).toHaveURL(/#home/);
});

const openGraph = async (page: Page) => {
  await nav(page).getByRole("button", { name: "Library" }).click();
  await openMoreArea(page, "graph");
};
const pos = (page: Page, id: string) => page.getByTestId("graph-canvas").evaluate((el, i) => (el as unknown as { __basedGraph: { layoutPosition(id: string): { x: number; y: number } | undefined } }).__basedGraph.layoutPosition(i), id);

test("Graph: kommt eine Seite dazu, bleibt das Bild stehen – nur die neue sucht sich einen Platz", async ({ page }) => {
  await ready(page);
  const hub = await command<string>(page, { op: "createPage", title: "Hub" });
  const leaves: string[] = [];
  for (const t of ["Leaf one", "Leaf two", "Leaf three", "Leaf four"]) leaves.push(await command<string>(page, { op: "createPage", parent: hub, title: t }));
  await openGraph(page);
  const canvas = page.getByTestId("graph-canvas");
  await expect.poll(async () => Number(await canvas.getAttribute("data-nodes")), { timeout: 15_000 }).toBeGreaterThanOrEqual(6);
  await expect(canvas).toHaveAttribute("data-settled", "", { timeout: 20_000 });
  const before = await Promise.all([hub, ...leaves].map((id) => pos(page, id)));

  // weg, neue Seite anlegen, wieder hin
  await nav(page).getByRole("button", { name: "Home" }).click();
  const fresh = await command<string>(page, { op: "createPage", parent: leaves[0], title: "Newcomer" });
  await openGraph(page);
  await expect.poll(async () => Number(await canvas.getAttribute("data-nodes")), { timeout: 15_000 }).toBeGreaterThanOrEqual(7);
  await expect(canvas).toHaveAttribute("data-settled", "", { timeout: 20_000 });
  const after = await Promise.all([hub, ...leaves].map((id) => pos(page, id)));
  after.forEach((p, i) => {
    expect(Math.abs(p!.x - before[i]!.x)).toBeLessThan(0.5);
    expect(Math.abs(p!.y - before[i]!.y)).toBeLessThan(0.5);
  });
  const np = await pos(page, fresh);
  expect(np).toBeTruthy();

  // und auch die neue Seite steht beim nächsten Öffnen sofort an ihrem Platz
  await nav(page).getByRole("button", { name: "Home" }).click();
  await openGraph(page);
  await expect(canvas).toHaveAttribute("data-settled", "", { timeout: 2000 });
  const again = await pos(page, fresh);
  expect(Math.abs(again!.x - np!.x)).toBeLessThan(0.5);
});

test("Oberfläche lässt sich nicht markieren (Seitenleiste, Fuß, Einstellungs-Navigation); Seiteninhalt und Eingaben schon", async ({ page }) => {
  await ready(page);
  const id = await command<string>(page, { op: "createPage", title: "Copy me" });
  const selected = () => page.evaluate(() => String(getSelection()));
  const select = (css: string) => userSelect(page.locator(css).first());

  // Abschnittstitel, Seitenzeile, Navigation, Fuß: Dreifachklick und „alles markieren“ nehmen nichts davon mit
  const section = nav(page).getByText("Private", { exact: true });
  await section.click({ clickCount: 3 });
  expect(await selected()).toBe("");
  expect(await select(".sidebar")).toBe("none");
  expect(await select("[data-testid=rail]")).toBe("none");
  expect(await select(".synced-row")).toBe("none");
  await page.evaluate(() => getSelection()!.selectAllChildren(document.body));
  const all = await selected();
  for (const label of ["Search", "Home", "Chat", "Private", "Favorites"]) expect(all).not.toContain(label);

  // Einstellungen: Navigation nicht, Eingabefelder schon
  await nav(page).getByRole("group", { name: "Workspace tools" }).getByRole("button", { name: "Settings" }).click();
  expect(await select(".settings-nav")).toBe("none");
  // … auch die Einstellungsseite selbst (Titel, Hinweise, „Not available yet“): Dreifachklick markiert nichts
  await expect(page.getByTestId("settings-page")).toBeVisible();
  expect(await select(".settings-screen")).toBe("none");
  await page.getByTestId("settings-page").locator("h1").click({ clickCount: 3 });
  expect(await selected()).toBe("");

  // Seite: Inhalt bleibt markierbar; das Suchfeld (liegt in einem Bedienelement) auch
  await page.goto(`/#page-${id}`);
  const content = page.getByTestId("page-content");
  await expect(content).toBeVisible();
  // Vor der Textauswahl prüfen, denn ⌘K öffnet bei markiertem Text den Linkdialog.
  await page.keyboard.press("ControlOrMeta+k");
  const field = page.getByLabel("Search pages");
  await expect(field).toBeVisible();
  expect(await userSelect(field)).toBe("text");
  await field.press("Escape");
  await expect(field).toBeHidden();
  await content.getByTestId("block-editor-tail").click();
  await page.keyboard.type("Selectable");
  const text = content.getByText("Selectable", { exact: true });
  expect(await userSelect(text)).toBe("text");
  await page.keyboard.press("ControlOrMeta+a");
  expect(await selected()).toBe("Selectable");
});

test("Feedback 14. 11.: Home in den Einstellungen per Suche wählen (Tippfehler und Pfad finden), zurücksetzen", async ({ page }) => {
  await ready(page);
  const id = await command<string>(page, { op: "createPage", title: "Quarterly Roadmap" });
  await command<string>(page, { op: "createPage", title: "Reading list" });
  await page.keyboard.press("ControlOrMeta+Comma");
  // Home liegt in der Einstellungsseite „Home & pages“.
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Home & pages", exact: true }).click();
  const section = page.getByTestId("settings-section-start-page");
  await expect(section.getByTestId("home-current")).toBeVisible();
  await section.getByRole("button", { name: "Choose page…" }).click();
  const dialog = page.getByTestId("page-picker");
  await expect(dialog).toBeVisible();
  const field = dialog.getByRole("searchbox", { name: "Find a page" });
  await expect(field).toBeFocused();
  await field.fill("roadmpa");
  await expect(dialog.getByRole("listitem").first()).toContainText("Quarterly Roadmap");
  await field.fill("qr");
  await expect(dialog.getByRole("listitem").first()).toContainText("Quarterly Roadmap");
  await dialog.getByText("Quarterly Roadmap").click();
  await expect(dialog).toHaveCount(0);
  await expect(section.getByTestId("home-current")).toHaveText("Quarterly Roadmap");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("based.startPage") ?? "null"))).toBe(id);
  await section.getByRole("button", { name: "Reset" }).click();
  await expect(section.getByRole("button", { name: "Reset" })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("based.startPage"))).toBeNull();
});
