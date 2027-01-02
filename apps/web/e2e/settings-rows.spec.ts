import { expect, test } from "@playwright/test";

// BSD-509: In einer Einstellungszeile bleibt der Wert oder Knopf rechts neben dem Text, auch wenn der Hinweis lang ist –
// der Hinweis bricht um, statt den Knopf in eine eigene Zeile nach links zu schieben. Alle Einstellungsseiten, drei Größen.

const PAGES = ["overview", "workspace", "sync", "account", "sync-advanced", "agents", "agent-privacy", "agent-skills", "ai-apps", "appearance", "sidebar", "editor", "meetings", "about", "diagnostics"];

// 900 × 600: dort darf ein breiter Umschalter in die nächste Zeile rutschen (overflow.spec prüft, dass nichts überläuft).
for (const [w, h] of [[1280, 820], [1728, 1000]] as const) {
  test(`Einstellungszeilen: Knopf bleibt rechts neben langem Hinweis (${w} × ${h})`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const wrong: string[] = [];
    for (const p of PAGES) {
      await page.evaluate((x) => { location.hash = "#prefs-" + x; }, p);
      await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", p);
      await page.waitForTimeout(200);
      wrong.push(...await page.evaluate((pg) => [...document.querySelectorAll<HTMLElement>(".settings-row")].flatMap((row) => {
        const [text, ...rest] = [...row.children] as HTMLElement[];
        if (!text || !rest.length) return [];
        const t = text.getBoundingClientRect();
        const rowWidth = row.getBoundingClientRect().width;
        // Breite Bedienelemente (Icon-Raster, Umschalter mit langen Einträgen) dürfen in eine eigene Zeile.
        return rest.filter((c) => c.getBoundingClientRect().width > 0 && c.getBoundingClientRect().width < rowWidth / 2).filter((c) => {
          const r = c.getBoundingClientRect();
          // umgebrochen: liegt unter dem Text und beginnt links (statt rechts daneben)
          return r.top >= t.bottom - 1 && r.left < t.left + t.width / 2;
        }).map(() => `${pg}: „${(text.textContent ?? "").slice(0, 40)}“`);
      }), p));
    }
    expect(wrong).toEqual([]);
  });
}

test("Übersicht: Die Zeile „What Based may do alone“ hält ihre Höhe, während ihr Teil noch lädt (#1013)", async ({ page }) => {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/OverviewAI[^/]*\.(js|tsx)/, async (route) => { await held; await route.continue(); });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const row = page.locator(".settings-row", { hasText: "What Based may do alone" });
  const sizes = [{ width: 1280, height: 820 }, { width: 375, height: 812 }];
  const heights = async (): Promise<number[]> => {
    const all: number[] = [];
    for (const size of sizes) {
      await page.setViewportSize(size);
      all.push(Math.round((await row.boundingBox())!.height));
    }
    return all;
  };
  await page.evaluate(() => { location.hash = "#prefs-overview"; });
  await expect(row).toBeVisible();
  await expect(page.getByTestId("overview-permission")).toHaveCount(0);
  const loading = await heights();
  release();
  await expect(page.getByTestId("overview-permission")).toBeVisible();
  expect(await heights()).toEqual(loading);
});
