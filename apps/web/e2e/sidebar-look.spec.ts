// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";

// Elija 22.11.2026 (Vergleich App ↔ Website, Runde 2): die Seitenleiste öffnet das Workspace-Menü und zeigt je Seite in
// Ruhe nur das Icon; der Pfeil zum Aufklappen liegt an derselben Stelle und erscheint beim Überfahren.
// Fotos mit BASED_SCREENSHOTS=1 (Chromium): test-results/screens/web-sidebar-look-<theme>-<breite>.png.

type Client = { command: (c: Record<string, unknown>) => Promise<string> };
const opacity = (page: Page, row: string, sel: string) =>
  page.getByRole("treeitem", { name: row }).locator(sel).first().evaluate((el) => Number(getComputedStyle(el).opacity));

for (const theme of ["light", "dark"] as const) {
  test(`Seitenleiste: Workspace-Menü ohne Logo, Pfeil erst beim Überfahren (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const readingList = await page.evaluate(async () => {
      const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
      const parent = await c.command({ op: "createPage", title: "Projects" });
      await c.command({ op: "createPage", title: "Roadmap", parent });
      return c.command({ op: "createPage", title: "Reading list" });
    });
    const nav = page.getByRole("navigation", { name: "Workspace" });
    const workspace = nav.getByRole("button", { name: /^Workspace menu/ });
    await expect(workspace).toBeVisible();
    await expect(nav.getByTestId("workspace-name")).toHaveCount(0);
    await expect(nav.locator(".workspace-head img")).toHaveCount(0);
    await workspace.click();
    await page.getByRole("menuitem", { name: /Workspace settings/ }).click();
    await expect(page.getByTestId("workspace-name").getByRole("textbox")).not.toHaveValue("");
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back", exact: true }).click();
    await expect(nav.getByRole("tree", { name: "Pages" })).toBeVisible();

    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.mouse.move(size.width - 40, size.height - 40);
      // In Ruhe: Icon sichtbar, Pfeil nicht
      await expect.poll(() => opacity(page, "Reading list", ".twisty")).toBe(0);
      await expect.poll(() => opacity(page, "Reading list", ".tree-icon")).toBe(1);
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
        await page.screenshot({ path: `test-results/screens/web-sidebar-look-${theme}-${size.width}.png` });
      }
    }

    // Überfahren: Pfeil an der Stelle des Icons, nichts verschiebt sich
    const row = page.getByRole("treeitem", { name: "Projects" });
    const titleBefore = (await row.locator(".tree-title").boundingBox())!;
    await row.hover();
    await expect.poll(() => opacity(page, "Projects", ".twisty")).toBe(1);
    await expect.poll(() => opacity(page, "Projects", ".tree-icon")).toBe(0);
    const twisty = (await row.locator(".twisty").boundingBox())!;
    const icon = (await row.locator(".tree-icon").boundingBox())!;
    expect(Math.abs(twisty.x - icon.x)).toBeLessThanOrEqual(1);
    expect((await row.locator(".tree-title").boundingBox())!.x).toBe(titleBefore.x);

    // Der Pfeil klappt auf wie bisher
    await row.getByRole("button", { name: "Expand" }).click();
    await expect(page.getByRole("treeitem", { name: "Roadmap" })).toBeVisible();

    // Elijá 22.12.2026 (Designsprache Runde 3, ersetzt „Farbe automatisch“ vom 23.11.): Seiten ohne eigenes Icon tragen
    // ein ruhiges Strichzeichen ohne Fläche, alle in derselben Farbe, auch nach Umbenennen und Neuladen.
    const tints = () => page.getByRole("tree").first().getByTestId("page-tile").evaluateAll((els) => els.map((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).color} ${el.getBoundingClientRect().width}`));
    const before = await tints();
    expect(before.length).toBeGreaterThanOrEqual(3);
    for (const t of before) expect(t).toMatch(/^rgba\(0, 0, 0, 0\) rgb\(\d+, \d+, \d+\) 20$/);
    expect(new Set(before).size).toBe(1);
    await page.evaluate((id) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command({ op: "rename", id, title: "Books" }), readingList);
    await expect(page.getByRole("treeitem", { name: "Books" })).toBeVisible();
    expect(await tints()).toEqual(before);
    // Neuladen nur dort, wo das Testprofil speichert: WebKit läuft hier ohne OPFS im Speicher (BSD-416,
    // persist-reload.spec.ts), die Seiten wären danach weg.
    if (browserName === "chromium") {
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await expect(page.getByRole("treeitem", { name: "Roadmap" })).toBeVisible();
      expect(await tints()).toEqual(before);
    }
  });
}

// Elijá 01.01.2027 („bitte auch die Seitenleiste fixen“): Workspace, Create, Bereiche, Seiten und Fuß begannen an fünf
// verschiedenen Stellen. Jetzt gibt es eine Spalte für Zeichen und eine Kante für Namen, auch in einem niedrigen Fenster.
test("Seitenleiste: alle Zeichen in einer Spalte, alle Namen an einer Kante, nichts ragt hinaus", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByRole("treeitem", { name: "Welcome to Based" })).toBeVisible();
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }]) {
    await page.setViewportSize(size);
    const edges = await page.locator("nav.sidebar .sidebar-view").evaluate((view) => {
      const all = (selector: string) => [...view.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
      // Der Name von Create ist ein Textknoten ohne eigenes Element.
      const create = document.createRange();
      create.selectNodeContents([...view.querySelector(".sidebar-create")!.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!);
      const foot = all(".workspace-tools .rail-btn > svg")[0]!;
      return {
        icons: [...all(".workspace-mark"), ...all(".sidebar-create > svg"), ...all(".workspace-nav > .rail-btn > svg:first-child"), ...all(".tree-row > .tree-icon"), foot].map((r) => r.left + r.width / 2),
        names: [...all(".workspace-name > :last-child"), create.getBoundingClientRect(), ...all(".workspace-nav > .rail-btn > .rail-label"), ...all(".tree-row > .tree-title")].map((r) => r.left),
        wide: view.scrollWidth - view.clientWidth,
      };
    });
    expect(edges.icons.length).toBeGreaterThan(8);
    expect(Math.max(...edges.icons) - Math.min(...edges.icons), "icon column").toBeLessThanOrEqual(1);
    expect(Math.max(...edges.names) - Math.min(...edges.names), "name edge").toBeLessThanOrEqual(1);
    expect(edges.wide).toBe(0);
  }
});

// Elijá 01.01.2027: „beim anderen hovere ich drüber“ – überfahrene und gewählte Zeile hatten dieselbe Farbe und klebten zusammen.
for (const theme of ["light", "dark"] as const) {
  test(`Seitenleiste: Überfahren ist leiser als gewählt und berührt es nicht (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#tasks");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const look = (row: Locator) => row.evaluate(async (el) => {
      // Mitten im Farbübergang ist die Fläche halb durchsichtig und sagt nichts über den Endzustand.
      await Promise.all(el.getAnimations().map((a) => a.finished));
      // Gemalte Farbe: color-mix() steht je Browser anders im berechneten Stil. Der Grund liegt darunter, denn die
      // Farbe beim Überfahren ist durchscheinend: Ohne ihn zählte nur ihr Ton, nicht was man sieht.
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const ground = getComputedStyle(el.closest(".sidebar-view, .area-column")!).backgroundColor;
      const light = (c: string) => { ctx.clearRect(0, 0, 1, 1); for (const fill of [ground, c]) { ctx.fillStyle = fill; ctx.fillRect(0, 0, 1, 1); } return ctx.getImageData(0, 0, 1, 1).data[0]!; };
      const s = getComputedStyle(el), r = el.getBoundingClientRect(), edge = parseFloat(s.borderTopWidth);
      return { fill: light(s.backgroundColor), ground: light(ground), clip: s.backgroundClip, top: r.top + edge, bottom: r.bottom - edge, row: [r.top, r.bottom] };
    });
    const rail = page.getByTestId("rail"), column = page.getByTestId("area-column");
    for (const [chosen, next] of [
      [rail.getByRole("button", { name: /^Tasks/ }), rail.getByRole("button", { name: /^Calendar/ })],
      [column.locator('.nav-row[aria-current="page"]'), column.locator('.nav-row[aria-current="page"] + .nav-row')],
    ] as const) {
      await next.hover();
      const a = await look(chosen), b = await look(next);
      const strong = Math.abs(a.fill - a.ground), soft = Math.abs(b.fill - b.ground);
      expect(soft, "hover is visible").toBeGreaterThan(2);
      expect(soft, "hover is quieter than chosen").toBeLessThan(strong * 0.6);
      expect(a.clip + b.clip).toBe("padding-boxpadding-box");
      expect(b.top - a.bottom, "air between the fills").toBeGreaterThanOrEqual(2);
      expect(b.row[0]! - a.row[1]!, "no dead space to click").toBeLessThanOrEqual(0.5);
    }
  });
}
