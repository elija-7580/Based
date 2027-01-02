import { expect, test, type Page } from "@playwright/test";

// Element-System (docs/design/elements.md): Titel (20 / 650, seit 25. 12. 2026 wie am iPhone), Anzahl in `meta` und Hauptaktion stehen in der einen
// Kopfzeile der Fläche; darunter Umschalter, Filter, Suchfeld (md).
// Der große Titel (32) gehört nur eigenen Seiten und Datenbanken.

async function head(page: Page) {
  const h1 = page.locator("main h1, [data-testid=library] h1, [data-testid=graph] h1, .content h1, .settings-page h1").first();
  await expect(h1).toBeVisible();
  return h1.evaluate((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const count = (el.closest("[data-testid=area-topbar]") ?? el.parentElement)?.querySelector<HTMLElement>("[data-head-count]");
    const c = count ? getComputedStyle(count) : undefined;
    const cr = count?.getBoundingClientRect();
    return {
      size: s.fontSize, weight: s.fontWeight,
      count: count ? { size: c!.fontSize, sameLine: Math.abs((cr!.top + cr!.height / 2) - (r.top + r.height / 2)) < r.height / 2 + 2 } : undefined,
    };
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`Köpfe der App-Screens: Titel 20/650 im Kopf der Fläche, Anzahl daneben (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const wrong: string[] = [];
    for (const [hash, name, withCount] of [["#library", "Library", true], ["#trash", "Trash", false], ["#graph", "Graph", false]] as const) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForTimeout(400);
      // Die Anzahl steht erst da, wenn eine Suche sie zur Antwort macht.
      if (withCount) { await page.getByRole("searchbox").first().fill("Based"); await expect(page.locator("[data-head-count]")).toContainText(" of "); }
      const h = await head(page);
      if (h.size !== "20px" || h.weight !== "650") wrong.push(`${name}: Titel ${h.size}/${h.weight}`);
      if (withCount) {
        if (!h.count) wrong.push(`${name}: keine Anzahl`);
        else {
          if (h.count.size !== "12px") wrong.push(`${name}: Anzahl ${h.count.size}`);
          if (!h.count.sameLine) wrong.push(`${name}: Anzahl nicht neben dem Titel`);
        }
      }
      if (browserName === "chromium" && name !== "Library") await page.screenshot({ path: `test-results/screens/web-elements-v11-head-${name.toLowerCase()}-${theme}.png` });
    }
    expect(wrong).toEqual([]);
    // Settings behält den eigenen Titel über seinen Feldern (20 / 650)
    await page.evaluate(() => { location.hash = "#prefs-appearance"; });
    await expect.poll(async () => { const h = await head(page); return `${h.size}/${h.weight}`; }).toBe("20px/650");
  });
}

// BSD-618: Meetings hat denselben Kopf wie die Library – Zeile 1 Titel und Anzahl, Zeile 2 der Umschalter
// Pages · Meetings an der linken Kante (vorher stand er vor dem Titel, der Kopf sprang beim Wechsel).
test("Meetings: Umschalter in Zeile 2 unter dem Titel, linke Kante wie die Filter darunter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  // #meetings zeigt seit 13.12.2026 Calendar → Calls (dieselben Meeting-Blöcke); der Umschalter gilt nur noch in der Library
  for (const hash of ["#library"]) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    const root = page.getByTestId(hash === "#meetings" ? "meetings" : "library");
    const title = page.getByTestId("area-topbar").locator("h1");
    const switcher = root.getByRole("radiogroup", { name: "Library view" });
    await expect(title).toBeVisible();
    // 22.12.2026 „Ordnung der Knöpfe“: solange die Leiste die Orte zeigt, steht kein zweiter Umschalter im Screen
    await expect(page.getByTestId("area-family")).toBeVisible();
    await expect(switcher).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+\\");
    await expect(switcher).toBeVisible();
    const t = (await title.boundingBox())!, s = (await switcher.boundingBox())!;
    expect(s.y, hash).toBeGreaterThanOrEqual(t.y + t.height - 1);
    const f = (await root.getByRole("toolbar", { name: "Library filters" }).boundingBox())!;
    expect(Math.abs(s.x - f.x), hash).toBeLessThanOrEqual(12);
  }
});
