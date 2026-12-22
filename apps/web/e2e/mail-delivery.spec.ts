// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { installMailFake, type MailFakeControl } from "./mail-fake.js";

test("Undo restores a message, schedule and cancel reopen the signed draft with its attachment", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1, signature: "plain", scheduled: true } as const);
  await page.route(/weeklybrief\.example/, route => route.abort());
  await page.goto("/#mail");
  await page.getByRole("button", { name: /^Compose/ }).click();
  const draft = page.getByTestId("mail-compose-dialog");
  await draft.getByRole("combobox", { name: "To", exact: true }).fill("ann@example.org");
  await draft.getByLabel("Subject").fill("Weekend plans");
  await draft.getByLabel("Message", { exact: true }).fill("Meet on Saturday?");
  await draft.locator('input[type="file"]').setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Note") });
  await draft.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(draft.getByLabel("Message", { exact: true })).toHaveValue("Meet on Saturday?");
  await expect(draft).toContainText("note.txt");
  await draft.getByTestId("mail-delivery").getByRole("button").click();
  await page.getByText("Send later", { exact: true }).click();
  await draft.getByRole("button", { name: "Tomorrow at 09:00" }).click();
  await draft.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(draft).toBeHidden();
  await page.getByRole("button", { name: "Scheduled 1" }).click();
  const history = page.getByTestId("mail-scheduled-dialog");
  await history.getByRole("button", { name: "Cancel send" }).click();
  await history.getByRole("button", { name: "Edit copy" }).last().click();
  await expect(draft).toContainText("note.txt");
  await expect(draft.getByLabel("Message", { exact: true })).toHaveValue(/Meet on Saturday\?.*Ann Lee/s);
  const sent = await page.evaluate(() => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.sent.length);
  expect(sent).toBe(0);
});

test("A server with undo defaults to ten seconds, but explicit Send now sends a signed message immediately", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1, signature: "plain", scheduled: true } as const);
  await page.goto("/#mail");
  await page.getByRole("button", { name: /^Compose/ }).click();
  const draft = page.getByTestId("mail-compose-dialog");
  const delivery = draft.getByTestId("mail-delivery").getByRole("button");
  await expect(delivery).toContainText("10 s to undo");
  await delivery.click();
  await page.getByRole("menuitem", { name: /Send now/ }).click();
  await expect(delivery).toContainText("Send now");
  await draft.getByRole("combobox", { name: "To", exact: true }).fill("ann@example.org");
  await draft.getByLabel("Subject").fill("Immediate delivery");
  const body = draft.getByLabel("Message", { exact: true });
  await body.fill("Ready.");
  await body.press("ControlOrMeta+Enter");
  await expect(draft).toBeHidden();
  await expect(page.getByTestId("mail-toast")).toHaveText("Sent");
  const sent = await page.evaluate(() => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.sent);
  expect(sent).toMatchObject([{ subject: "Immediate delivery", text: expect.stringContaining("Ready.\n\n-- \nAnn Lee") }]);
});
