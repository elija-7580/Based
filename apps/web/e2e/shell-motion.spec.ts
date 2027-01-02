// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// #850, Hülle am Desktop: Öffnen und Zurück bewegen sich entgegengesetzt, Rollstelle und Fokus bleiben, die Ansicht ist
// dabei bedienbar. Tab-Markierung bei schnellen Tastaturwechseln, Druckzustand der Leiste, Zähler ohne springende
// Nachbarn. Nur erfundene Inhalte. Bilder nur mit BASED_SCREENSHOTS=1 in Chromium nach test-results/screens/.

const SHOTS = process.env.BASED_SCREENSHOTS === "1";
const THEMES = ["light", "dark"] as const;
const SCROLLED = 900;

interface Travel { right: number; left: number; reached: boolean }
interface Notice { id: string; updatedAt: number; data: object }
interface Client {
  chatTool(name: string, input: object): Promise<{ text: string }>;
  getState(): { agents: { notifications: Notice[] } };
  set(patch: object): void;
}
type Host = typeof globalThis & { __based: { client: Client }; __travel: Promise<Travel> };

async function start(page: Page, theme: (typeof THEMES)[number], reducedMotion: "no-preference" | "reduce" = "no-preference") {
  await page.emulateMedia({ colorScheme: theme, reducedMotion });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const shot = async (page: Page, browserName: string, name: string): Promise<void> => {
  if (SHOTS && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-shell-${name}-1280x820.png` });
};

const longPage = (page: Page, title: string) => page.evaluate(async (name) => {
  const lines = Array.from({ length: 80 }, (_, i) => `${name}, line ${i + 1}: tables, chairs and lights for the garden party.`);
  await (globalThis as Host).__based.client.chatTool("create_page", { title: name, markdown: lines.join("\n\n") });
}, title);

/** Misst jedes Bild eines Seitenwechsels: wie weit die Ansicht neben ihrem Ruheplatz stand und ob ein Klick sie erreicht. */
async function travel(page: Page, go: () => Promise<void>): Promise<Travel> {
  await page.evaluate(() => {
    const SETTLED_MS = 500, from = location.hash, lefts: number[] = [];
    let end = Infinity, reached = true;
    (globalThis as Host).__travel = new Promise((done) => {
      const look = (now: number) => {
        if (end === Infinity && location.hash !== from) end = now + SETTLED_MS;
        const view = document.querySelector(".panel > article.page"), box = view?.getBoundingClientRect();
        if (view && box?.width) {
          lefts.push(box.left);
          // Im ersten Bild kann die Seite noch kurz sein: dann knapp über ihrem Ende.
          reached &&= view.contains(document.elementFromPoint(box.left + box.width / 2, Math.min(innerHeight / 2, box.bottom - 4)));
        }
        if (now < end) { requestAnimationFrame(look); return; }
        const rest = lefts.at(-1) ?? 0;
        done({ right: Math.max(...lefts) - rest, left: rest - Math.min(...lefts), reached });
      };
      requestAnimationFrame(look);
    });
  });
  await go();
  return page.evaluate(() => (globalThis as Host).__travel);
}

for (const theme of THEMES) {
  test(`Seitenwechsel: Öffnen und Zurück gegenläufig, Rollstelle, Fokus und Bedienung bleiben (${theme})`, async ({ page, browserName }) => {
    await start(page, theme);
    await longPage(page, "Guest list");
    await longPage(page, "Shopping");
    const row = (name: string) => page.getByRole("treeitem", { name, exact: true });
    const title = page.getByLabel("Page title"), panel = page.locator(".panel");
    const scrolled = () => panel.evaluate((el) => Math.round(el.scrollTop));
    const button = (name: string) => page.getByRole("button", { name, exact: true }).first();

    for (const motion of ["no-preference", "reduce"] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: motion });
      await row("Guest list").click();
      await expect(title).toHaveValue("Guest list");
      await expect.poll(() => panel.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(SCROLLED);
      await panel.evaluate((el, top) => el.scrollTo(0, top), SCROLLED);
      await expect.poll(scrolled).toBe(SCROLLED);

      const open = await travel(page, () => row("Shopping").click());
      await expect(title).toHaveValue("Shopping");
      expect.soft(await scrolled(), "eine neue Seite beginnt oben").toBe(0);

      const back = await travel(page, () => button("Back").click());
      await expect(title).toHaveValue("Guest list");
      await expect.poll(scrolled, "die vorherige Seite steht an ihrer Stelle").toBe(SCROLLED);
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".panel")), "der Fokus bleibt in der Fläche").toBe(true);
      await shot(page, browserName, `back-${motion === "reduce" ? "reduced-" : ""}${theme}`);

      expect([open.reached, back.reached], "in jedem Bild bedienbar").toEqual([true, true]);
      if (motion === "reduce") {
        expect([open.right, open.left, back.right, back.left].every((px) => px < 1), "reduzierte Bewegung: sofort am Platz").toBe(true);
      } else {
        expect.soft(open.right, "Öffnen kommt von rechts").toBeGreaterThan(1);
        expect(open.left).toBeLessThan(1);
        expect.soft(back.left, "Zurück kommt von links").toBeGreaterThan(1);
        expect(back.right).toBeLessThan(1);
      }

      // Ohne Pause zurück und vor: Die Bewegung hält nichts auf, es gilt der letzte Druck.
      await button("Forward").click();
      await button("Back").click();
      await button("Forward").click();
      await expect(title).toHaveValue("Shopping");
      await expect(page.locator(".panel > article.page")).toHaveCount(1);
    }
  });

  test(`Tabs: bei schnellen Pfeiltasten ist immer genau ein Tab markiert, am Ende der richtige (${theme})`, async ({ page, browserName }) => {
    await start(page, theme);
    for (let i = 0; i < 3; i++) await page.keyboard.press("ControlOrMeta+t");
    await page.keyboard.press("Escape");
    const tabs = page.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab");
    await expect(tabs).toHaveCount(4);
    await tabs.first().click();
    await tabs.first().focus();
    await page.mouse.move(800, 400); // ein überfahrener Tab sähe aus wie ein markierter
    // Zählt in jedem Bild mit, auch zwischen zwei Tastendrücken.
    await page.evaluate(() => {
      const seen = new Set<number>();
      (globalThis as unknown as { __marked: Set<number> }).__marked = seen;
      const look = () => { seen.add(document.querySelectorAll('.tabbar [role="tab"][aria-selected="true"]').length); requestAnimationFrame(look); };
      look();
    });
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");

    const marked = tabs.nth(1); // sechs vor, einer zurück, bei vier Tabs
    await expect(marked).toHaveAttribute("aria-selected", "true");
    await expect(marked).toBeFocused();
    await expect(marked).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => [...(globalThis as unknown as { __marked: Set<number> }).__marked])).toEqual([1]);
    const fill = (at: number) => tabs.nth(at).evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect.poll(async () => await fill(1) !== await fill(0) && await fill(0) === await fill(2) && await fill(2) === await fill(3)).toBe(true);
    await shot(page, browserName, `tab-marker-${theme}`);
  });

  test(`Leiste: Gedrückt hebt sich vom Überfahren ab, die Trefferfläche bleibt (${theme})`, async ({ page, browserName }) => {
    await start(page, theme);
    const rail = page.getByTestId("rail"), selected = rail.locator('[aria-current="page"]');
    const fill = (target: typeof selected) => target.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(selected).toBeVisible();
    for (const [name, target] of [["area", rail.locator('[data-nav-id="tasks"]')], ["tool", page.locator(".workspace-tools .rail-btn").first()]] as const) {
      await page.mouse.move(800, 400);
      const resting = await fill(target), box = await target.boundingBox();
      await target.hover();
      await expect.poll(() => fill(target), `${name}: Überfahren`).not.toBe(resting);
      await page.mouse.down();
      await expect.poll(() => fill(target), `${name}: Gedrückt wie Gewählt`).toBe(await fill(selected));
      expect(await target.boundingBox(), `${name}: Trefferfläche`).toEqual(box);
      expect(await target.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
      await shot(page, browserName, `pressed-${name}-${theme}`);
      await page.mouse.up();
      if (name === "area") await expect(target).toHaveAttribute("aria-current", "page");
    }
  });

  test(`Zähler: 9, 10 und 99+ stehen sofort da und verschieben keinen Nachbarn (${theme})`, async ({ page, browserName }) => {
    await start(page, theme);
    const rail = page.getByTestId("rail"), inbox = rail.locator('[data-nav-id="notifications"]'), badge = inbox.locator(".nav-icon-badge");
    const wait = (count: number) => page.evaluate((n) => {
      const { client } = (globalThis as Host).__based, at = Date.now() / 1000 - 978_307_200;
      const notifications = Array.from({ length: n }, (_, i) => ({
        id: `waiting-${i}`, updatedAt: at, data: { v: 1, kind: "needsYou", state: "unseen", at, key: `waiting-${i}`, title: `Question ${i + 1}` } }));
      client.set({ agents: { ...client.getState().agents, notifications } });
    }, count);
    // Alle Einträge der Leiste, dazu Symbol und Name von Inbox selbst.
    const places = () => rail.evaluate((el) => [...el.querySelectorAll(".rail-btn, .rail-btn > svg, .rail-label")].map((part) => {
      const { x, y, height } = part.getBoundingClientRect();
      return [x, y, height, part.matches(".rail-btn") ? part.getBoundingClientRect().width : 0];
    }));
    for (const look of ["open", "icons"] as const) {
      await wait(0);
      await expect(badge).toHaveCount(0);
      if (look === "icons") {
        await page.keyboard.press("ControlOrMeta+Backslash");
        await expect(rail).toHaveClass("rail");
      }
      let still = await places();
      await expect.poll(async () => { // bis die Leiste nach dem Umschalten steht
        const before = JSON.stringify(still);
        still = await places();
        return JSON.stringify(still) === before;
      }, { intervals: [100] }).toBe(true);
      await page.evaluate(() => {
        const host = globalThis as unknown as { __counts: string[]; __look?: number };
        const counts: string[] = host.__counts = [];
        cancelAnimationFrame(host.__look ?? 0);
        const see = () => {
          const text = document.querySelector('[data-testid="rail"] .nav-icon-badge')?.textContent ?? "";
          if (text !== (counts.at(-1) ?? "")) counts.push(text);
          host.__look = requestAnimationFrame(see);
        };
        see();
      });
      for (const [count, text] of [[9, "9"], [10, "10"], [120, "99+"]] as const) {
        await wait(count);
        await expect(badge).toHaveText(text);
        expect(await places(), `${look}: ${text}`).toEqual(still);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      }
      // Kein Hochzählen: Zu sehen waren nur die Werte selbst, der erste ohne Umweg über null.
      expect(await page.evaluate(() => (globalThis as unknown as { __counts: string[] }).__counts)).toEqual(["9", "10", "99+"]);
      await shot(page, browserName, `counter-${look}-${theme}`);
    }
  });
}
