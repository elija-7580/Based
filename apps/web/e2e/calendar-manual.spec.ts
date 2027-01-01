// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

interface Stack { server: string; token: string; caldav: string; control: string; user: string; password: string }
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
let child: ChildProcess | undefined;
let stack: Stack;

test.beforeAll(async ({ baseURL }) => {
  child = fork("test/real-stack.ts", ["--web", baseURL!, "--mails", "3"], { cwd: serverDir, execArgv: ["--import", "tsx"] });
  stack = await new Promise<Stack>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Stack));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
});
test.afterAll(() => { child?.kill(); });

const control = async (page: Page, path: string, data: unknown) => expect(((await (await page.request.post(stack.control + path, { data })).json()) as { ok: boolean }).ok, path).toBe(true);

for (const theme of ["light", "dark"] as const) test(`Manual CalDAV setup loads the first event in Calendar and Home (${theme})`, async ({ page }) => {
  await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  const startMs = Date.now() + 30 * 60_000;
  await control(page, "/caldav/clear", {});
  await control(page, "/caldav/add", { title: "Team check-in", uid: "manual-caldav", calendar: "work", startMs, endMs: startMs + 1800000 });
  await page.goto("/#prefs-connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(({ url, token }) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void })
    .__basedLocalServerTest({ status: "running", url, token }), { url: stack.server, token: stack.token });
  await page.getByRole("button", { name: "Connect Other calendar account", exact: true }).click();
  const dialog = page.getByTestId("connection-dialog");
  await dialog.getByLabel("Server address").fill(stack.caldav);
  await dialog.getByLabel("User name").fill(stack.user);
  await dialog.getByLabel("Password").fill(stack.password);
  await dialog.getByRole("button", { name: "Connect calendar" }).click();
  const detail = page.getByTestId("connection-detail").filter({ hasText: "Last checked" });
  await expect(detail).toContainText("Editing allowed — Work");
  await expect(detail).toContainText("Read only — Holidays");
  await expect(detail).toContainText("Agent access unverified");
  if (process.env.BASED_SCREENSHOTS === "1") {
    for (const [width, height] of [[375, 812], [900, 600], [1280, 820], [1440, 900], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      const row = page.getByTestId("connection").filter({ hasText: "Last checked" });
      await row.screenshot({ path: test.info().outputPath(`calendar-${width}.png`) });
    }
  }
  await page.goto("/#calendar");
  await expect(page.getByTestId("calendar-screen").locator(".cal-event", { hasText: "Team check-in" }).first()).toBeVisible();
  await page.goto("/#home");
  await expect(page.locator('[data-testid="home-row"][data-kind="event"]').filter({ hasText: "Team check-in" })).toBeVisible();
});
