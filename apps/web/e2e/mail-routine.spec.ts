// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

test("Abo bearbeitet die Mail vor dem Öffnen der App genau einmal", async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const child = fork("test/mail-browser.ts", [baseURL!], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
  });
  try {
    const serverURL = await new Promise<string>((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.once("exit", code => reject(new Error("Mailserver beendet " + code)));
    });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
    await page.getByLabel("Server URL").fill(serverURL);
    await page.getByLabel("Token").fill("test-token-0123456789");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
    await page.keyboard.press("Escape");
    await page.goto("/#mail");
    await page.getByRole("button", { name: "Review replies, 1 waiting" }).click();
    const review = page.getByTestId("mail-reply-review");
    // Eine einzelne Antwort: nichts zu blättern, also auch kein „1 of 1“.
    await expect(review).toContainText("Re: Lunch");
    await expect(review.getByRole("button", { name: "Next", exact: true })).toHaveCount(0);
    await expect(review.getByLabel("Reply to anna@example.org")).toHaveValue("Tuesday works.");
  } finally {
    child.kill();
  }
});
