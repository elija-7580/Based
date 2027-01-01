// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";

test("Execution devices: edit the group and its required tool, then return to automatic", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<{ id: string }> } } }).__based;
    const project = await client.agents({ op: "createProject", name: "Prototype" });
    await client.agents({ op: "updateProject", id: project.id, patch: { deviceGroup: { devices: ["mac", "pc"] } } });
    return project.id;
  });
  await page.goto(`/#project-${id}`);
  const detail = page.getByTestId("project-detail");
  await expect(detail.getByRole("heading", { name: "Prototype", exact: true })).toBeVisible();
  const dialog = page.getByTestId("project-edit-dialog");
  await page.keyboard.press("F2");
  const tool = dialog.getByRole("textbox", { name: "Required coding tool" });
  await dialog.getByRole("checkbox", { name: "mac", exact: true }).uncheck();
  await tool.fill("codex");
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("F2");
  await expect(tool).toHaveValue("codex");
  await dialog.getByRole("checkbox", { name: "pc", exact: true }).uncheck();
  await expect(tool).toHaveCount(0);
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("F2");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("region", { name: "Execution devices" })).toHaveCount(0);
});
