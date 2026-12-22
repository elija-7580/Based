// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

test("a server switch waits for keyboard approval and Escape leaves the device disconnected", async ({ page, context, browserName }) => {
  const requests: string[] = [];
  await context.route(/^https:\/\/(old|new)\.example\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.host === "new.example") requests.push(url.pathname);
    const seq = url.host === "old.example" ? 9 : 0;
    const json = url.pathname.endsWith("/pull") ? { records: [], deletions: [], next: seq, more: false }
      : url.pathname.endsWith("/push") ? { newer: [], deleted: [], seq } : { seq, oldestSeq: 0 };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  await page.goto("/#prefs-sync");
  const connect = async (server: string) => {
    await page.getByLabel("Server URL").fill(server);
    await page.getByLabel("Token", { exact: true }).fill("token-for-test");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
  };
  await connect("https://old.example");
  await expect(page.getByTestId("sync-settings-status")).toContainText(/synced/i);
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await connect("https://new.example");
  const dialog = page.getByTestId("server-change");
  await expect(dialog).toContainText("https://new.example");
  await expect(dialog).not.toContainText("token-for-test");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // WebKit hat im flüchtigen Testprofil kein OPFS: nach dem Neuladen gäbe es keinen Workspace, der den alten Server kennt.
  if (browserName !== "webkit") await page.reload();
  await expect(page.getByLabel("Server URL")).toBeEnabled();
  await connect("https://new.example");
  await expect(dialog).toBeVisible();
  // Nach kurzer Pause fragt das Feld ohne Token, ob der Server Konten kennt; vom Workspace geht vor dem Ja nichts hin.
  expect(requests.filter((path) => path !== "/account/v1/status")).toEqual([]);
  await dialog.getByRole("button", { name: "Merge and sync" }).press("Enter");
  await expect.poll(() => requests).toContain("/sync/v2/pull");
  await expect(dialog).toHaveCount(0);
});
