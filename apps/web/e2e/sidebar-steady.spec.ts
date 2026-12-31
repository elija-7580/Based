// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elija 24.12.2026: „In der Seitenleiste wichtig ist, dass ich immer aufs Gleiche hinklicken kann und weiß, ich erwische
// das Richtige immer zur gleichen Position, außer ich klappe etwas aus.“ Und: „warum es Private überhaupt geben soll,
// wenn es eh eine Library gibt“. Die Leiste zeigt überall dieselben Bereiche an denselben Plätzen, darunter Favorites
// und Recent; was ein Bereich selbst braucht, steht in seiner Spalte daneben. Der Seitenbaum ist eine Einstellung.
import { expect, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";
// Festes Profil: WebKit verliert die angelegten Seiten sonst beim Neuladen.
import { test } from "./replay/fixture.js";

type Client = { command(c: unknown): Promise<string> };
const command = (page: Page, c: unknown) => page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c);

async function ready(page: Page, hash: string) {
  await page.goto(`/${hash}`);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Plätze aller Zeilen der Leiste: Name → obere Kante. „More“ und ein dort offener Bereich teilen sich einen Platz. */
async function places(page: Page) {
  return page.locator("nav.sidebar").evaluate((nav) => {
    const out: Record<string, number> = {};
    for (const el of nav.querySelectorAll<HTMLElement>(".workspace-nav .rail-btn, .tree-header, .tree-row, .sidebar-create, .sidebar-foot")) {
      // The current child shares the launcher's line. Both must fit on it.
      if (el.matches(".rail-pair > :last-child")) {
        if (el.getBoundingClientRect().top !== el.previousElementSibling!.getBoundingClientRect().top ||
            el.getBoundingClientRect().right > nav.getBoundingClientRect().right) throw Error("Misaligned active area");
        continue;
      }
      const slot = el.closest(".rail-more");
      const name = slot ? "More" : (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\d+$/, "").trim();
      out[name] = Math.round(el.getBoundingClientRect().top);
    }
    return out;
  });
}

// Die Leiste, wie sie ausgeliefert wird: ohne Seitenbaum. Der Test-Build schaltet ihn für die übrigen Specs ein
// (playwright.config.ts), deshalb setzt jeder Test hier die Einstellung einmal je Tab zurück.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("steady")) return;
    sessionStorage.setItem("steady", "1");
    localStorage.setItem("based.layout.v1", JSON.stringify({ pageTree: false }));
  });
});

test("Leiste ohne Private: Favorites und Recent, alle Seiten über die Library", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page, "#library");
  const tree = page.getByRole("tree", { name: "Pages" });
  await expect(tree.getByRole("treeitem", { name: "Private" })).toHaveCount(0);
  await expect(tree.getByRole("treeitem", { name: "Teamspaces" })).toHaveCount(0);
  await expect(page.getByTestId("rail").getByRole("button", { name: "Library" })).toBeVisible();
  const a = await command(page, { op: "createPage", title: "Alpha" });
  const b = await command(page, { op: "createPage", title: "Beta" });
  // Angelegt, aber nie geöffnet: steht in der Library, nicht in der Leiste
  await expect(page.getByTestId("library").getByText("Beta", { exact: true })).toBeVisible();
  await expect(tree.getByRole("treeitem", { name: "Beta" })).toHaveCount(0);
  await page.goto("/#page-" + a);
  await expect(tree.getByRole("treeitem", { name: "Alpha" })).toBeVisible();
  await expect(tree.getByRole("treeitem", { name: "Recent" })).toBeVisible();
  // Ein Favorit steht unter Favorites und nicht noch einmal unter Recent
  await command(page, { op: "favorite", ids: [a], on: true });
  await expect(tree.getByRole("treeitem", { name: "Alpha" })).toHaveCount(1);
  await expect(tree.getByRole("treeitem", { name: "Favorites" })).toBeVisible();
  // Die Library ist auch dann da, wenn sie früher aus der Leiste genommen wurde
  await page.evaluate(() => localStorage.setItem("based.sidebar.nav", JSON.stringify({ pinned: [], hidden: ["library"] })));
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("rail").getByRole("button", { name: "Library" })).toBeVisible();
  // Einstellungen → Sidebar holt den Seitenbaum zurück
  await page.evaluate(() => localStorage.setItem("based.layout.v1", JSON.stringify({ pageTree: true })));
  await page.goto("/#page-" + b);
  await page.reload();
  const priv = tree.getByRole("treeitem", { name: "Private" });
  await expect(priv).toBeVisible();
  // Der Abschnitt merkt sich, ob er zugeklappt war; aufgeklappt zeigt er die Seiten (WebKit lädt sie in der CI langsamer).
  if ((await priv.getAttribute("aria-expanded")) === "false") await priv.getByRole("button", { name: "Private" }).click();
  await expect(tree.getByRole("treeitem", { name: "Beta" })).toBeVisible({ timeout: 15_000 });
});

test("Recent hält seine Plätze: Öffnen ordnet die Liste nicht um", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page, "#library");
  const ids: string[] = [];
  for (const title of ["One", "Two", "Three"]) ids.push(await command(page, { op: "createPage", title }));
  for (const id of ids) {
    await page.evaluate((i) => { location.hash = "page-" + i; }, id);
    await expect(page.getByLabel("Page title")).toBeVisible();
  }
  const tree = page.getByRole("tree", { name: "Pages" });
  await expect(tree.getByRole("treeitem", { name: "Three" })).toBeVisible();
  const before = await places(page);
  await tree.getByRole("treeitem", { name: "One" }).click();
  await expect(page).toHaveURL(new RegExp("#page-" + ids[0]));
  await tree.getByRole("treeitem", { name: "Two" }).click();
  await expect(page).toHaveURL(new RegExp("#page-" + ids[1]));
  expect(await places(page)).toEqual(before);
});

test("Jeder Eintrag bleibt in jedem Bereich an seinem Platz", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page, "#home");
  await expect(page.getByTestId("rail").getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
  const home = await places(page);
  // Neun Bereiche, kein „More“: was dazugehört, steht in der Spalte daneben
  expect(Object.keys(home).slice(0, 10)).toEqual(["Create", "Home", "Inbox", "Chat", "Projects", "Tasks", "Calendar", "Mail", "Library", "Agents"]);
  for (const hash of ["#notifications", "#foryou", "#tasks", "#team", "#team-projects", "#calendar", "#mail", "#chat", "#library", "#customers", "#drive", "#calls", "#graph"]) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await expect(page.locator(".panel :is(h1, h2, [role=heading])").first()).toBeVisible();
    await expect.poll(() => places(page), { message: `Plätze der Leiste in ${hash}` }).toEqual(home);
  }
  // Was der Bereich selbst braucht, steht in seiner Spalte neben der Leiste, nicht in ihr
  await page.evaluate(() => { location.hash = "#customers"; });
  const column = page.getByTestId("area-column");
  await expect(column.getByTestId("customers-nav-people")).toBeVisible();
  const nav = (await page.locator("nav.sidebar").boundingBox())!;
  expect((await column.boundingBox())!.x).toBeGreaterThanOrEqual(nav.x + nav.width - 1);
  await expect(page.locator("nav.sidebar").getByTestId("customers-nav-people")).toHaveCount(0);
  // „People“ steht in der Spalte nur einmal, und nur eine Zeile ist gefüllt: der gewählte Ort, nicht auch seine Familie darüber
  const filled = () => column.locator(".nav-row").evaluateAll((els) => els.filter((e) => getComputedStyle(e).backgroundColor !== "rgba(0, 0, 0, 0)").map((e) => e.querySelector(".nav-row-label")!.textContent));
  await expect(column.getByRole("button", { name: "People", exact: true })).toHaveCount(1);
  // Pages, People, Drive, Graph stehen so dicht wie die Zeilen darunter
  const step = async (one: string, two: string) => (await column.getByTestId(two).boundingBox())!.y - (await column.getByTestId(one).boundingBox())!.y;
  expect(await step("family-customers", "family-drive")).toBe(await step("customers-nav-people", "customers-nav-companies"));
  await expect.poll(filled).toEqual(["All people"]);
  await page.evaluate(() => { location.hash = "#drive"; });
  await expect.poll(filled).toEqual(["My Drive"]);
  await page.evaluate(() => { location.hash = "#graph"; });
  await expect.poll(filled).toEqual(["Graph"]);
  await page.evaluate(() => { location.hash = "#customers"; });
  // Im schmalen Fenster weicht die Spalte, der Umschalter im Kopf übernimmt
  await page.setViewportSize({ width: 1000, height: 700 });
  await expect(column).toBeHidden();
  await expect(page.getByTestId("customers-lists")).toBeVisible();
});

const setNav = (page: Page, prefs: Record<string, unknown>) => page.addInitScript((v) => localStorage.setItem("based.sidebar.nav.v2", v), JSON.stringify(prefs));

test("Recent zeigt eine neu geöffnete Seite sofort, auch mit langem Verlauf", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page, "#library");
  const tree = page.getByRole("tree", { name: "Pages" });
  for (let i = 1; i <= 9; i++) {
    const id = await command(page, { op: "createPage", title: "Visit " + i });
    await page.evaluate((v) => { location.hash = "page-" + v; }, id);
    await expect(tree.getByRole("treeitem", { name: "Visit " + i })).toBeVisible();
  }
  await expect(tree.getByRole("treeitem", { name: /^Visit/ })).toHaveCount(6);
});

test("Ein Bereich im Fuß hat dieselbe Spalte: → hinein, ← zurück, Esc in die Seite", async ({ page }) => {
  await setNav(page, { pinned: [], hidden: [], lowered: ["tasks"] });
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page, "#tasks");
  const tasks = page.locator(".workspace-tools").getByRole("button", { name: /^Tasks/ });
  const column = page.getByTestId("area-column");
  await expect(tasks).toHaveAttribute("aria-current", "page");
  await expect(column.getByTestId("tasks-nav-tasks")).toBeVisible();
  await tasks.focus();
  await page.keyboard.press("ArrowRight");
  await expect(column.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await expect(tasks).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(column.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("main :focus, main:focus")).toHaveCount(1);
});

test("Ausgeblendet, aber erreichbar: Today ohne Home, For you ohne Inbox, Library bleibt stehen", async ({ page }) => {
  await setNav(page, { pinned: [], hidden: ["home", "notifications", "library"] });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page, "#library");
  const id = await command(page, { op: "createPage", title: "My home" });
  await page.evaluate((v) => { location.hash = "page-" + v; }, id);
  await page.getByRole("treeitem", { name: "My home" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Set as Home" }).click();
  const rail = page.getByTestId("rail");
  await expect(rail.getByRole("button", { name: "Home", exact: true })).toHaveCount(0);
  await expect(page.locator("nav.sidebar").getByTestId("sidebar-dashboard")).toBeVisible();
  await expect(rail.getByRole("button", { name: "For you" })).toBeVisible();
  // Die Library steht ohne Seitenbaum fest: ihr Menü bietet nichts an, was keine Wirkung hätte
  await rail.getByRole("button", { name: "Library" }).click({ button: "right" });
  const menu = page.getByTestId("nav-menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Hide from sidebar|Move to the bottom|Unpin/ })).toHaveCount(0);
  await expect(menu.getByRole("menuitemcheckbox", { name: "Library" })).toHaveCount(0);
  await expect(menu.getByRole("menuitemcheckbox", { name: "Mail" })).toHaveAttribute("aria-checked", "true");
});

test("„Restore defaults“ lässt den Seitenbaum, wie er eingestellt ist", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.setViewportSize({ width: 1280, height: 820 });
  // Der Test-Build hat den Baum als Standard an; „aus“ (beforeEach) ist hier also die eigene Wahl
  await ready(page, "#home");
  await areaMore(page, /^Customize this page/);
  await page.getByTestId("overview-layout").getByRole("button", { name: "Restore defaults" }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("based.layout.v1")!).pageTree)).toBe(false);
  await expect(page.getByRole("tree", { name: "Pages" }).getByRole("treeitem", { name: "Private" })).toHaveCount(0);
});

// Elijá 25.12.2026: „wenn ich auf Chat drücke, wechselt die komplette Ansicht“, „bei Tasks, wenn ich auf Projects drücke, auch“.
const columnPlaces = (page: Page, prefix: string) => page.getByTestId("area-column").evaluate((col, p) =>
  [...col.querySelectorAll<HTMLElement>(p)].map((el) => el.dataset.testid + " " + Math.round(el.getBoundingClientRect().top) + " " + Math.round(el.getBoundingClientRect().left)), prefix);

for (const [w, h] of [[1280, 820], [1728, 1000]] as const) {
  test(`Chat und Projects räumen die fremden Untermenüs weg (${w}×${h})`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
    await page.setViewportSize({ width: w, height: h });
    await ready(page, "#team");
    const column = page.getByTestId("area-column");
    const rail = page.getByTestId("rail");
    const agents = "[data-testid^=team-tab-]";
    await expect(column.getByTestId("family-chat")).toHaveCount(0);
    await expect(column.getByTestId("team-tab-memory")).toBeVisible();
    const team = await columnPlaces(page, agents);
    expect(team.length).toBeGreaterThan(5);
    await rail.getByRole("button", { name: "Chat", exact: true }).click();
    await expect(page.locator(".chat-view")).toBeVisible();
    await expect(rail.getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(column.getByTestId("team-tab-runs")).toHaveCount(0);
    await expect(page.getByTestId("area-column-head")).toHaveText("Chat");
    await page.getByTestId("rail").getByRole("button", { name: "Agents", exact: true }).click();
    await expect.poll(() => columnPlaces(page, agents)).toEqual(team);
    await column.getByTestId("team-tab-runs").click();
    await expect(page).toHaveURL(/#team-runs$/);
    expect(await columnPlaces(page, agents)).toEqual(team);

    await page.evaluate(() => { location.hash = "tasks"; });
    const tasks = "[data-testid^=tasks-nav-]:not([data-testid^=tasks-nav-project])";
    await expect(column.getByTestId("tasks-nav-requests")).toBeVisible();
    const list = await columnPlaces(page, tasks);
    expect(list).toHaveLength(2);
    await expect(column.getByTestId("family-projects")).toHaveCount(0);
    await rail.getByRole("button", { name: "Projects", exact: true }).click();
    await expect(page).toHaveURL(/#team-projects$/);
    await expect(page.getByRole("button", { name: "New project" }).first()).toBeVisible();
    await expect(column.getByTestId("tasks-nav-requests")).toHaveCount(0);
    await page.getByTestId("rail").getByRole("button", { name: "Tasks", exact: true }).click();
    await expect.poll(() => columnPlaces(page, tasks)).toEqual(list);
    await column.getByTestId("tasks-nav-requests").click();
    await expect(page.locator(".tasks-screen")).toHaveAttribute("data-tab", "requests");
    expect(await columnPlaces(page, tasks)).toEqual(list);
  });
}

test("A pinned Meetings shortcut stays selected until returning to Calendar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page, "#calendar");
  const rail = page.getByTestId("rail");
  const calendar = rail.getByRole("button", { name: "Calendar", exact: true });
  const meetings = rail.getByRole("button", { name: "Meetings", exact: true });
  const active = rail.locator('button[aria-current="page"]');
  await calendar.click({ button: "right" });
  await page.getByTestId("nav-menu").getByRole("menuitemcheckbox", { name: "Meetings", exact: true }).click();
  await meetings.click();
  await expect(page).toHaveURL(/#meetings$/);
  await expect(page.getByTestId("calls-screen")).toBeVisible();
  await expect(active).toHaveAttribute("data-nav-id", "calls");
  await expect(page.getByTestId("area-column").getByTestId("calls-view-meetings")).toHaveAttribute("aria-current", "page");
  await calendar.click();
  await expect(page).toHaveURL(/#calendar$/);
  await expect(active).toHaveAttribute("data-nav-id", "calendar");
  await page.reload();
  await expect(meetings).toBeVisible();
  await meetings.click();
  await expect(active).toHaveAttribute("data-nav-id", "calls");
});
