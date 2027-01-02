// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type Page } from "@playwright/test";
import { seedRows } from "./editor-helpers.js";
import { classicHome } from "./classic-home.js";
import { fillWorkspace } from "./full-workspace.js";

// WebKit bietet OPFS nur mit einem persistenten Profil. Playwright legt für "" pro Test ein temporäres Profil an.
const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    const context = await playwright[browserName].launchPersistentContext("", { baseURL: baseURL! });
    try {
      await context.addInitScript(() => localStorage.setItem("based.ai", "true"));
      await use(context.pages()[0] ?? await context.newPage());
    } finally {
      await context.close();
    }
  },
});

// Der Hauptagent unten rechts auf jeder Seite (Elijá, 28.12.2026: „da rechts unten kann man immer überall auf Agents
// zugreifen und der hat einfach den kompletten Kontext von dem, wo du grad hinschaust“). Fotos: BASED_SCREENSHOTS=1.

const AREAS = ["home", "tasks", "team", "mail", "calendar", "library", "notifications", "drive", "connections"];
const button = (page: Page) => page.getByTestId("agent-button");

async function open(page: Page, hash: string, theme = "light") {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}
/** Was der Knopf gerade verdeckt und selbst anklickbar ist. Gezählt wird, was im Rollbereich wirklich zu sehen ist. */
const covered = (page: Page) => page.evaluate(() => {
  const at = document.querySelector(".agent-tab")!.getBoundingClientRect();
  const shown = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    let { top, bottom } = r;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflowY === "visible") continue;
      const from = p.getBoundingClientRect().top + p.clientTop;
      top = Math.max(top, from);
      bottom = Math.min(bottom, from + p.clientHeight);
    }
    return { left: r.left, right: r.right, width: r.width, top, bottom };
  };
  return [...document.querySelectorAll<HTMLElement>("main button, main a[href], main input, main textarea")].filter((el) => {
    const r = shown(el);
    return r.width > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && r.width < 600 && r.left < at.right && r.right > at.left && r.top < Math.min(at.bottom, r.bottom) && r.bottom > at.top;
  }).map((el) => el.getAttribute("aria-label") || el.textContent || el.tagName);
});
/** Oben, mitten in der Liste und am Ende: Auch beim Rollen liegt nie ein Knopf unter ihm. */
async function neverCovers(page: Page, area: string) {
  for (const part of [0, 0.5, 1]) {
    await page.evaluate((to) => {
      for (const el of document.querySelectorAll<HTMLElement>("main, main *"))
        if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1) el.scrollTop = (el.scrollHeight - el.clientHeight) * to;
    }, part);
    await expect.soft.poll(() => covered(page), { message: `${area} · ${part * 100} %` }).toEqual([]);
  }
}
const shot = async (page: Page, name: string, browserName: string) => {
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-agent-button-${name}.png` });
};

for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
  test(`Der Hauptagent steht in jedem Bereich unten rechts und verdeckt keinen Knopf (${width} × ${height})`, async ({ page, browserName }) => {
    await classicHome(page);
    await page.setViewportSize({ width, height });
    await open(page, "home");
    let place: unknown;
    for (const area of AREAS) {
      await page.evaluate((h) => { location.hash = h; }, area);
      await expect(page.locator(".shell")).toHaveAttribute("data-route", area);
      await expect(button(page)).toBeVisible();
      await expect(page.locator(".screen-loading")).toHaveCount(0);
      const box = await button(page).boundingBox();
      // Die Ecke bleibt dieselbe, das Wort darauf richtet sich nach dem Bereich.
      const corner = { right: box!.x + box!.width, bottom: box!.y + box!.height };
      place ??= corner;
      expect(corner, area).toEqual(place);
      await shot(page, `${area}-${width}`, browserName);
      await neverCovers(page, area);
    }
    // Auf Home rollt der letzte Knopf über das Feld am unteren Rand hinaus.
    await page.evaluate(() => { location.hash = "home"; });
    await page.getByTestId("home-flow").getByRole("button", { name: "New project" }).click({ trial: true });
    // Im Chat selbst braucht es ihn nicht.
    await page.evaluate(() => { location.hash = "chat"; });
    await expect(button(page)).toHaveCount(0);
  });
}

test("Auch mit vollen Listen verdeckt er keinen Knopf, und „Assign task“ steht über ihm", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page, "home");
  await fillWorkspace(page);
  const project = await page.evaluate(async () => (await (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<{ id: string }> } } }).__based.client.agents({ op: "createProject", name: "Garden party" })).id);
  for (const area of ["library", "team-squads", "team-routines", "team-projects", "templates", "notifications", "trash", "project-" + project]) {
    await page.evaluate((h) => { location.hash = h; }, area);
    await expect(page.locator(".screen-loading")).toHaveCount(0);
    for (const [width, height] of [[900, 600], [1280, 820]] as const) {
      await page.setViewportSize({ width, height });
      await neverCovers(page, `${area} ${width}`);
    }
  }
  // Ohne Modell steht der Weg zur Einrichtung unter den Knöpfen des Formulars, also genau dort, wo der Reiter sitzt.
  await page.getByRole("button", { name: "Assign task" }).first().click();
  await expect(page.locator(".project-page-dock")).toBeVisible();
  for (const [width, height] of [[1280, 820], [900, 600]] as const) {
    await page.setViewportSize({ width, height });
    await neverCovers(page, `Assign task ${width}`);
    await page.locator(".project-page-dock").getByRole("button", { name: "Set up a model" }).click({ trial: true });
  }
});

for (const theme of ["light", "dark"]) {
  test(`Er weiß, was offen ist, und zeigt, dass er arbeitet (${theme})`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page, "home", theme);
    const id = await page.evaluate(async () => {
      const rt = (globalThis as unknown as { __basedTasks: { runtime: { client: { agents(a: unknown): Promise<{ id: string }> } } } }).__basedTasks.runtime;
      return (await rt.client.agents({ op: "createProject", name: "Reservations", goal: "Take reservations online" })).id;
    });
    await page.evaluate((p) => { location.hash = "project-" + p; }, id);
    await expect(page.getByTestId("project-detail")).toBeVisible();
    // Das eigene Feld des Projekts ist dafür weg.
    await expect(page.getByRole("textbox", { name: /Tell Based about/ })).toHaveCount(0);
    await shot(page, `project-${theme}`, browserName);
    await expect(button(page)).toHaveText("Ask about this project");
    await button(page).click();
    const dock = page.getByTestId("chat-dock"), field = dock.getByRole("textbox", { name: "Message the main agent" });
    await expect(field).toBeFocused();
    await expect(button(page)).toHaveCount(0);
    await expect(dock.getByTestId("chat-context-chip")).toContainText("Project “Reservations”");
    // Im leeren Gespräch stehen die ersten Fragen zu dem, was offen ist; im Kopf nur, was dazu gehört.
    await shot(page, `first-${theme}`, browserName);
    await expect(dock.getByRole("button", { name: "New chat" })).toHaveCount(0);
    await page.evaluate(() => (globalThis as unknown as { __basedTasks: { useTalkScript(a: unknown, b: unknown, d: number): void } }).__basedTasks.useTalkScript([{ wait: 2500 }, { text: "Next step: pick a date for the test evening." }], [], 0));
    await dock.getByRole("button", { name: "What is the next step here?" }).click();
    await expect(dock.getByTestId("user-message")).toHaveText("What is the next step here?");
    await expect.poll(() => page.evaluate(async () => {
      const rt = (globalThis as unknown as { __basedTasks: { runtime: { client: { agents(a: unknown): Promise<{ runs: { data: { conversation?: string } }[] }> } } } }).__basedTasks.runtime;
      return JSON.stringify((await rt.client.agents({ op: "snapshot" })).runs.filter((r) => r.data.conversation));
    })).toContain(id);
    // Das Panel schließen: Der Knopf ist wieder da und trägt den Kreis, bis die Antwort steht.
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByRole("button", { name: "Main agent is working" })).toBeVisible();
    await shot(page, `working-${theme}`, browserName);
    await expect(page.getByRole("button", { name: "Ask about this project" })).toBeVisible();
    await button(page).click();
    await expect(dock.getByText("Next step: pick a date for the test evening.")).toBeVisible();
    await shot(page, `open-${theme}`, browserName);
  });
}

test("Tabelle mit Summenzeile: sie bleibt am Ende der Tabelle und über dem Hauptagenten", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page, "home");
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByTestId("new-palette")).toBeVisible();
  await page.keyboard.type("datab");
  await page.keyboard.press("Enter");
  await expect(page.locator(".shell-database.full")).toBeVisible();
  await seedRows(page, 24);
  const table = page.locator(".page-database .dbui-scroll").first(), foot = table.locator(".dbui-tfoot");
  await expect(foot).toBeVisible();
  await table.evaluate((el) => { el.scrollTop = 0; });
  const [t, f, tab] = [(await table.boundingBox())!, (await foot.boundingBox())!, (await page.locator(".agent-tab").boundingBox())!];
  expect(await table.evaluate((el) => el.scrollHeight - el.clientHeight), "Tabelle rollt").toBeGreaterThan(0);
  expect(Math.abs(t.y + t.height - f.y - f.height)).toBeLessThanOrEqual(1);
  expect(f.y + f.height).toBeLessThanOrEqual(tab.y);
  await shot(page, "table-900", browserName);
});

// Werte stehen in den Einstellungen rechts am Rand. Welche Zeile unten liegt, hängt vom Inhalt ab („p50 282 ms“ bei Hängern).
for (const [width, height] of [[1280, 820], [900, 600]] as const) {
  test(`Einstellungen enden über dem Hauptagenten (${width} × ${height})`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height });
    await open(page, "prefs-diagnostics");
    await expect(button(page)).toBeVisible();
    for (const area of ["prefs-diagnostics", "prefs-agents", "prefs-sync", "prefs-appearance"]) {
      await page.evaluate((h) => { location.hash = h; }, area);
      await expect(page.locator(".settings-page")).toBeVisible();
      const ends = () => page.evaluate(() => {
        const scroller = document.querySelector(".settings-page")!.closest(".astryx-layout-content")!, last = document.querySelector(".settings-page")!.lastElementChild!;
        scroller.scrollTop = scroller.scrollHeight;
        const tab = document.querySelector(".agent-tab")!.getBoundingClientRect().top;
        return { page: scroller.getBoundingClientRect().bottom <= tab, last: last.getBoundingClientRect().bottom <= tab };
      });
      await expect.poll(ends, { message: area }).toEqual({ page: true, last: true });
      await shot(page, `${area}-${width}`, browserName);
    }
  });
}

test("Tasks → Requests zeigt nur noch die Liste, kein Feld", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page, "tasks");
  await page.getByRole("button", { name: /^Requests/ }).first().click();
  await expect(page.getByRole("heading", { name: "No requests yet" })).toBeVisible();
  await expect(page.getByTestId("tasks-screen").getByRole("textbox")).toHaveCount(0);
  await expect(button(page)).toBeVisible();
  await shot(page, "requests", browserName);
});
