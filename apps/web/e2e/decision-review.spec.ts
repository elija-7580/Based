// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";

test.use({ hasTouch: true, viewport: { width: 1280, height: 820 } });

test("Needs you keeps the list intact through touch and keyboard review", async ({ page }) => {
  await page.goto("/#home");
  await ready(page);
  const workspace = await fillWorkspace(page);
  await page.evaluate(async id => {
    const { client } = (globalThis as unknown as { __based: { client: { agents(action: unknown): Promise<{ id: string }> } } }).__based;
    for (let i = 0; i < 12; i++) {
      const run = await client.agents({ op: "createRun", data: { kind: "subagent", status: "running",
        agentID: "00000000-0000-4000-8000-0000000a6e17", title: "Check sample " + i, startedAt: Date.now() / 1000 - 978307200 } });
      await client.agents({ op: "updateRun", id: run.id, patch: { status: "needsYou",
        approval: { callID: "sample" + i, name: "trash_page", arguments: { id } } } });
    }
    await client.agents({ op: "inboxSync" });
  }, workspace.page);
  await page.evaluate(() => { location.hash = "notifications"; });
  await page.getByTestId("notifications-views").getByRole("radio", { name: /Needs you/ }).tap();
  const list = page.getByTestId("notifications-list");
  await expect(list.getByRole("option")).toHaveCount(16);
  const review = page.getByRole("button", { name: "Review one by one" });
  const previous = await list.evaluate(el => { el.scrollTop = 160; return el.scrollTop; });
  expect(previous).toBeGreaterThan(0);
  await review.tap();
  const dialog = page.getByTestId("decision-review");
  await expect(dialog).toContainText("1 of 16");
  await dialog.getByRole("button", { name: /^Next/ }).tap();
  await expect(dialog).toContainText("2 of 16");
  await page.keyboard.press("ArrowLeft");
  await expect(dialog).toContainText("1 of 16");
  await dialog.getByRole("button", { name: "Skip" }).tap();
  await expect(dialog).toContainText("2 of 16");
  await list.evaluate(el => { el.scrollTop = 0; });
  await dialog.getByRole("button", { name: "Back to list" }).tap();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(previous);
  await expect(list.getByRole("option")).toHaveCount(16);
});
