// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";

test("Calendar notes prioritize the page and attendees without starting a recording", async ({ page }) => {
  await page.goto("/#calls");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: {
      calls(q: unknown): Promise<{ id: string }>;
    } } }).__based;
    return (await client.calls({ op: "eventNotes", eventID: "pilot", startMs: 1_790_000_000_000, title: "Pilot meeting" })).id;
  });
  await page.goto("/#call-" + id);
  const call = page.getByTestId("call-screen");
  const notes = call.getByTestId("call-not-recorded");
  await expect(call.getByTestId("call-title")).toHaveText("Pilot meeting");
  await expect(notes.getByRole("button", { name: "Open notes" })).toBeVisible();
  await expect(call.getByTestId("call-recording")).toHaveCount(0);
  await expect(call.getByTestId("call-summary")).toHaveCount(0);
  await notes.getByRole("button", { name: "Edit attendees" }).click();
  const dlg = page.getByTestId("call-attendees");
  await dlg.getByLabel("Attendee email").fill("dana@northwind.example");
  await dlg.getByRole("button", { name: /^Save/ }).click();
  await expect(notes).toContainText("dana@northwind.example");
  await notes.getByRole("button", { name: "Open notes" }).click();
  await expect(call).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`Meeting task returns to the original passage from a contact (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#calls");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const personID = await page.evaluate(async () => {
      const { client } = (globalThis as unknown as { __based: { client: {
        calls(q: unknown): Promise<string[]>; customers(q: unknown): Promise<{ id: string }>;
      } } }).__based;
      await client.calls({ op: "seed", count: 1 });
      return (await client.customers({ op: "createContact", name: "Dana Okafor", email: "dana@northwind.example" })).id;
    });
    await page.getByTestId("calls-screen").getByTestId("calls-row").first().click();
    const call = page.getByTestId("call-screen");
    await call.getByRole("radio", { name: "Transcript" }).click();
    const text = "Annual billing works. I will draft the offer and include the pilot discount for the first twenty seats.";
    await call.getByText(text, { exact: true }).hover();
    await call.getByRole("button", { name: "Add task from 0:56" }).click();
    const dialog = page.getByTestId("transcript-task");
    await expect(dialog).toContainText(text);
    const title = "Send offer with pilot discount";
    await dialog.getByLabel("Task title").fill(title);
    await dialog.getByRole("button", { name: /Link contact/ }).click();
    await page.getByRole("menuitem", { name: /Dana Okafor/ }).click();
    await expect(dialog).toContainText("dana@northwind.example");
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      await page.screenshot({ path: `../../docs/design/screens/web-meeting-follow-up-${theme}-1280.png` });
    }
    await dialog.getByRole("button", { name: /Create task/ }).click();
    await expect(dialog).toContainText("Task created");
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(call.getByText(text, { exact: true })).toBeVisible();
    await page.goto("/#customer-" + personID);
    const tasks = page.getByTestId("customer-meeting-tasks");
    await expect(tasks.getByRole("link", { name: title })).toBeVisible();
    await expect(tasks).toContainText("Follow-up · 0:56");
    await tasks.getByRole("button", { name: /View source/ }).click();
    await expect(call.locator(".call-source")).toHaveText(text);
    await expect(call.locator(".call-source")).toBeInViewport();
  });
}
