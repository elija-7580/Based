// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

type Client = { request: (m: Record<string, unknown>) => Promise<unknown> };

// WebKit führte die Startdatei des Store-Workers beim ersten nachgeladenen Teil ein zweites Mal aus; danach scheiterte
// das Anhängen einer Datei mit „not initialised“ (scripts/worker-entry.ts).
test("Store worker: files can still be added after the chat tools have loaded", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", /.*/);
  const names = await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
    const add = async (name: string, byte: number) =>
      ((await client.request({ type: "assetPut", bytes: new Uint8Array([byte]), name, mime: "text/plain" })) as { name: string }).name;
    const before = await add("before.txt", 1);
    await client.request({ type: "chat", action: { op: "toolSpecs" } });
    return [before, await add("after.txt", 2), await add("last.txt", 3)];
  });
  expect(names).toEqual(["before.txt", "after.txt", "last.txt"]);
});
