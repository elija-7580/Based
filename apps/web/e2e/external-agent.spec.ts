// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Agenten von außen (28.12.2026, `based connect`): Claude Code, Codex und OpenCode tragen ihre Arbeit selbst ein. Ihr
// Name und ihre Frage stehen im Eingang und am Lauf. Nachfragen kann man nur dort, wo das Programm läuft.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-external-agent-<bereich>-<theme>-<breite>.png.

const agents = <T,>(page: Page, q: unknown) => page.evaluate((x) => {
  type Client = { agents: (a: unknown) => Promise<unknown> };
  return (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client.agents(x);
}, q) as Promise<T>;

for (const theme of ["light", "dark"] as const) {
  test(`Agent von außen: Name und Frage in Eingang und Lauf (${theme})`, async ({ page, browserName }) => {
    const shots = async (area: string) => {
      if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
      for (const size of [{ width: 900, height: 600 }, { width: 1728, height: 1000 }, { width: 1280, height: 820 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/screens/web-external-agent-${area}-${theme}-${size.width}.png` });
      }
    };
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#team");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    const { id } = await agents<{ id: string }>(page, { op: "createRun", data: {
      kind: "subagent", status: "needsYou", agentID: "00000000-0000-4000-8000-0000000a6e17", title: "Fix the login button", external: true, externalAgent: "Claude Code",
      result: "Should the button stay disabled while the password is being checked, or show a spinner?",
    } });
    await page.locator(".agents-groups").getByText("Fix the login button").first().click();
    const wait = page.getByTestId("run-wait");
    await expect(wait).toHaveText("Claude Code asks: Should the button stay disabled while the password is being checked, or show a spinner? Answer in the program where it runs.");
    await expect(page.getByText("Claude Code", { exact: false }).first()).toBeVisible();
    // Die Frage von Claude Code zählt nicht beim Hauptagenten.
    await expect(page.getByRole("list", { name: "Agents" }).getByRole("button", { name: /^Main agent/ })).not.toContainText("Needs you");
    await shots("agents");

    await page.goto(`/#agentlog-${id}`);
    await expect(wait).toBeVisible();
    await expect(page.locator(".detail-tags")).toHaveText("Claude Code");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await shots("run");

    await page.goto("/#notifications");
    await expect(page.getByText("Claude Code waits for you").first()).toBeVisible();
    await expect(page.getByText("needs your approval")).toHaveCount(0);
    await shots("inbox");

    await agents(page, { op: "updateRun", id, patch: { status: "done", result: "Changed on branch fix/login." } });
    await page.goto(`/#agentlog-${id}`);
    await expect(page.getByTestId("agent-result")).toContainText("fix/login");
    await expect(page.getByTestId("agent-follow-up")).toHaveCount(0);
  });
}
