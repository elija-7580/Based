// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";


// WebKit bietet OPFS nur mit einem persistenten Profil. Playwright legt für "" pro Test ein temporäres Profil an.
const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    const context = await playwright[browserName].launchPersistentContext("", { baseURL: baseURL! });
    // This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
    await classicHome(context);
    try {
      await context.addInitScript(() => localStorage.setItem("based.ai", "true"));
      await use(context.pages()[0] ?? await context.newPage());
    } finally {
      await context.close();
    }
  },
});

// Ergebnisse der Läufe auf Home (24.12.2026: „das ist nicht mal Markdown formatiert, gar nichts“): in der Liste und unter
// „Completed work“ ein lesbarer Satz, in der Vorschau das formatierte Ergebnis.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-home-results-<zustand>-<theme>-<breite>.png.
const RESULT = "## Venues\n\n**Three venues** are free on the date, see `based://page/0C0A5E00-0000-4000-8000-000000000001`.\n\n- **Harbour Hall:** 80 seats\n- **Old Mill:** 60 seats\n\n## Next step\n\n1. Ask Harbour Hall for an offer.";
const RAW = /##|\*\*|`|based:\/\//;

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 900, height: 600 }, { width: 1728, height: 1000 }, { width: 1280, height: 820 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/screens/web-home-results-${name}-${theme}-${size.width}.png` });
  }
}

for (const theme of ["light", "dark"] as const) test(`Ergebnisse stehen auf Home lesbar in Liste, Vorschau und Verlauf · ${theme}`, async ({ page, browserName }) => {
  await page.addInitScript((t) => {
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    if (!localStorage.getItem("based.homeVisit")) localStorage.setItem("based.homeVisit", String(Date.now() - 72 * 3600_000));
  }, theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async (result) => {
    const c = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<unknown> } } }).__based.client;
    const run = (data: object) => c.agents({ op: "createRun", data: { kind: "subagent", agentID: "00000000-0000-4000-8000-0000000a6e17", ...data } });
    await run({ status: "done", title: "Find a venue for the workshop", instructions: "Find a venue", result });
    await run({ status: "failed", title: "Send the invitations", instructions: "Send them", result: "The mail account is **not connected**." });
  }, RESULT);

  const row = (text: string) => page.getByTestId("home-list").getByTestId("home-row").filter({ hasText: text });
  const done = row("Find a venue");
  await expect(done).toContainText("Three venues are free on the date, see linked page.");
  await expect(done).not.toContainText(RAW);
  await expect(row("Send the invitations")).toContainText("The mail account is not connected.");
  // In der schmalen Agenda steht der Satz unter dem Titel und bekommt die ganze Breite.
  const [title, desc] = [await done.locator(".based-row-title").boundingBox(), await done.locator(".based-row-desc").boundingBox()];
  expect(desc!.y).toBeGreaterThanOrEqual(title!.y + title!.height - 1);
  expect(desc!.width).toBeGreaterThan(120);
  await shots(page, "list", theme, browserName);

  await done.click();
  const preview = page.getByTestId("home-preview");
  await expect(preview.getByTestId("agent-result").getByText("Harbour Hall:", { exact: true })).toBeVisible();
  await expect(preview).not.toContainText(RAW);
  await shots(page, "preview", theme, browserName);

  await row("Send the invitations").click();
  await expect(preview).toContainText("not connected");
  await expect(preview.getByTestId("agent-result")).toHaveCount(0);
  await expect(preview).not.toContainText(RAW);
  await page.keyboard.press("Escape");

  await page.getByTestId("area-topbar").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Completed work/ }).click();
  const history = page.getByTestId("finished-history");
  await expect(history).toContainText("Three venues are free on the date");
  await expect(history).not.toContainText(RAW);
  await shots(page, "history", theme, browserName);
});
