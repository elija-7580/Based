// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { test, expect } from "@playwright/test";

test("GitHub preview waits for consent, shows checks and changes and keeps the user in chat", async ({ page, browserName }) => {
  let calls = 0;
  await page.route("https://api.github.com/**", async route => {
    calls++;
    const path = new URL(route.request().url()).pathname;
    expect(route.request().headers().authorization).toBeUndefined();
    expect(path).toMatch(/^\/repos\/studio\/site\//);
    const json = path.endsWith("/files") ? [{ filename: "src/routes.ts", additions: 6, deletions: 1, patch: "-return null;\n+return page;" }] :
      path.endsWith("/comments") ? [{ user: { login: "alex" }, body: "Checked the keyboard shortcuts on macOS.", created_at: "2026-12-11T10:00:00Z" }] :
      path.endsWith("/check-runs") ? { check_runs: [{ name: "WebKit", status: "completed", conclusion: "failure" }] } :
      { title: "Keep keyboard focus in the active pane while chat loads", state: "open", additions: 6, deletions: 1, changed_files: 1,
        head: { ref: "fix/chat-focus", sha: "a".repeat(40) }, base: { ref: "main" }, user: { login: "studio" }, labels: [{ name: "accessibility" }],
        body: "Keep focus in the workspace until the chat is ready. Preserve focus in search fields and dialogs." };
    await route.fulfill({ json });
  });
  await page.goto("/#chat");
  await page.locator("main").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Open GitHub link/ }).click();
  const dialog = page.getByTestId("github-review");
  const load = dialog.getByRole("button", { name: "Load from GitHub" });
  const input = dialog.getByRole("textbox");
  await input.fill("https://github.com.fake.org/studio/site/pull/42");
  await expect(load).toBeDisabled();
  await input.fill("https://github.com/studio/site/pull/42?private=1");
  expect(calls).toBe(0);
  await load.click();
  await expect(dialog).toContainText("WebKit · failure");
  await expect(dialog).toContainText("Checked the keyboard");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const [width,height] of [[1280,820],[900,600],[1728,1000],[390,844]] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: "../../docs/design/screens/web-github-review-" + colorScheme + "-" + width + ".png" });
    }
  }
  await dialog.getByRole("radio", { name: /Changes/ }).click();
  await expect(dialog).toContainText("+return page;");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
