// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { reviewShots } from "./reviewShots.js";

for (const theme of ["light", "dark"]) test(`Compare models and keep one answer (${theme})`, async ({ page }) => {
  await page.addInitScript(t => {
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    localStorage.setItem("based.ai", JSON.stringify({ providers: { compatible: { baseURL: "https://mock.invalid/v1", models: ["First", "Second"] } } }));
  }, theme);
  await page.route("https://mock.invalid/v1/chat/completions", async route => {
    const model = route.request().postDataJSON().model;
    const event = { choices: [{ index: 0, delta: { content: model + " answer" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 4 } };
    await route.fulfill({ contentType: "text/event-stream", headers: { "Access-Control-Allow-Origin": "*" }, body: "data: " + JSON.stringify(event) + "\n\ndata: [DONE]\n\n" });
  });
  await page.goto("/#chat");
  await page.locator("main").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Compare models/ }).click();
  await page.getByLabel("Comparison prompt").fill("Why ü@🌿?");
  // Was je Aufruf kostet, ist nie vorausgewählt.
  await expect(page.getByRole("button", { name: "Send to models" })).toBeDisabled();
  for (const model of ["First", "Second"]) await page.getByTestId("compare-models").getByRole("checkbox", { name: "compatible/" + model }).check();
  await page.getByRole("button", { name: "Send to models" }).click();
  const dialog = page.getByTestId("compare-models");
  await expect(dialog).toContainText("First answer");
  await expect(dialog).toContainText("Second answer");
  await reviewShots(page, "chat-compare", theme);
  await dialog.getByRole("button", { name: "Continue with compatible/Second" }).click();
  await expect(page.getByTestId("answer-text")).toHaveText("Second answer");
  await expect(dialog).toHaveCount(0);
});

test("one model explains how to add another", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", JSON.stringify({ providers: { ollama: { models: ["Only"] } } })));
  await page.goto("/#chat");
  await page.locator("main").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Compare models/ }).click();
  await expect(page.getByTestId("compare-models")).toContainText("Only one model");
});
