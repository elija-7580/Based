// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Abo-Verbrauch (12.12.2026, Vorbild Orca „Usage tracking“): ab 80 % warnt der Bereich Agents oben; Agents → Runtimes
// zeigt je Abo einen Balken je Fenster. Der Server ist hier durch `__basedPlanUsage` ersetzt.
// Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-team-usage-<zustand>-<theme>-<breite>.png.

const inHours = (h: number) => Date.now() + h * 3_600_000;

async function open(page: Page, theme: string) {
  await page.addInitScript(({ t, usage }) => {
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    (globalThis as { __basedPlanUsage?: unknown }).__basedPlanUsage = usage;
  }, {
    t: theme,
    usage: [
      { id: "claude", name: "Claude plan", state: "ok", plan: "max", windows: [{ label: "5 hours", usedPercent: 84, resetsAt: inHours(2) }, { label: "Week", usedPercent: 31, resetsAt: inHours(70) }, { label: "Week (Fable)", usedPercent: 12, resetsAt: inHours(70) }] },
      { id: "chatgpt", name: "ChatGPT plan", state: "signedOut", windows: [], note: "Sign in with `codex login` on your server to see how much of your plan is used." },
    ],
  });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-screen")).toBeVisible();
}

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../../docs/design/screens/web-team-usage-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Abo-Verbrauch: Warnung ab 80 %, Balken in Runtimes (${theme})`, async ({ page, browserName }) => {
    await open(page, theme);
    const warn = page.getByTestId("team-usage-warning");
    await expect(warn).toContainText("Claude plan: 84 % of the 5-hour limit used · resets");
    await shots(page, "warning", theme, browserName);

    await warn.getByRole("button", { name: "See usage" }).click();
    await expect(page).toHaveURL(/#team-runtimes$/);
    await expect(warn.getByRole("button", { name: "See usage" })).toHaveCount(0);
    const claude = page.getByRole("listitem", { name: "Claude plan" }).getByTestId("team-runtime-usage");
    await expect(claude.getByRole("img")).toHaveCount(3);
    await expect(claude.getByRole("img", { name: /^5 hours: 84 % used, resets/ })).toBeVisible();
    await expect(claude.locator(".team-usage-row[data-warn]")).toHaveCount(1);
    await expect(page.getByRole("listitem", { name: "ChatGPT" }).getByTestId("team-runtime-usage")).toContainText("codex login");
    await shots(page, "runtimes", theme, browserName);

    for (const size of [{ width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
  });
}
