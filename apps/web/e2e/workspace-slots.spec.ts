// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { inWorkspace } from "./persistent-workspace.js";
import { expect, test } from "@playwright/test";

test("local workspaces keep same-titled pages separate through a full round trip", async ({ playwright, browserName, baseURL }) => {
  await inWorkspace(playwright[browserName], baseURL!, async page => {
    const ready = () => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const change = async (slot: number) => {
      await page.getByRole("button", { name: /^Workspace menu/ }).click();
      await page.getByRole("menuitem", { name: new RegExp("Switch to workspace " + slot) }).click();
      await expect.poll(() => new URL(page.url()).searchParams.get("workspace") ?? "1").toBe(String(slot));
      await ready();
    };
    const create = () => page.evaluate(async () => {
      const client = (window as unknown as { __based: { client: { command(q: unknown): Promise<string>; settled(): Promise<void> } } }).__based.client;
      const id = await client.command({ op: "createPage", title: "Lunora planning" });
      await client.settled();
      return id;
    });
    const pages = () => page.evaluate(() => {
      const client = (window as unknown as { __based: { client: { getState(): { titles: Map<string, string> } } } }).__based.client;
      return [...client.getState().titles].filter(([, title]) => title === "Lunora planning").map(([id]) => id);
    });
    await page.goto("/#home");
    await ready();
    const first = await create();
    await change(2);
    expect(await pages()).not.toContain(first);
    const second = await create();
    await change(3);
    expect(await pages()).not.toContain(first);
    expect(await pages()).not.toContain(second);
    const third = await create();
    for (const [i, id] of [first, second, third].entries()) {
      await change(i + 1);
      const here = await pages();
      expect(here).toContain(id);
      for (const other of [first, second, third]) if (other !== id) expect(here).not.toContain(other);
    }
  });
});
