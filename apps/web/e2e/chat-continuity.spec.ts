// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";

type Hooks = {
  __based: { client: { agents<T>(action: unknown): Promise<T>; command(action: unknown): Promise<string> } };
  __basedTasks: { useTalkScript(answer: unknown[], background: unknown[], delay?: number): void; useRunScript(script: unknown[], delay?: number): void };
};

test("@smoke Home, dock and full chat keep one main conversation", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => {
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.appearance", JSON.stringify({ theme: "dark" }));
  });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const project = await page.evaluate(async () => {
    const { __basedTasks, __based } = globalThis as unknown as Hooks;
    __basedTasks.useTalkScript([{ text: "The draft is ready." }], [], 400);
    return __based.client.agents<{ id: string }>({ op: "createProject", name: "Studio review" });
  });
  const sample = async (label: string) => {
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
      await page.screenshot({ path: `test-results/screens/web-chat-continuity-${label}-dark-1280.png`, animations: "disabled" });
  };
  const draft = "Which cover is ready?";
  await page.locator("#home-ask").fill(draft);
  await page.getByTestId("agent-button").click();
  const panel = page.getByTestId("chat-panel");
  await expect(panel.getByRole("textbox", { name: "Message the main agent" })).toHaveValue(draft);
  await expect(page.locator("#home-ask")).toHaveCount(0);
  await sample("home");
  const attach = panel.getByRole("button", { name: "Attach", exact: true });
  await expect(attach).toHaveCount(1);
  await attach.click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: /Attach document/ }).click();
  await (await chooser).setFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Cover review") });
  await expect(panel).toContainText("review.txt");
  await page.goto("/#chat-project/" + project.id);
  await expect(page.getByTestId("project-thread")).toContainText("Studio review");
  await page.getByRole("textbox", { name: "Ask the main agent", exact: true }).fill("Review the first cover");
  await expect(page.getByTestId("chat-page")).not.toContainText("review.txt");
  await sample("project");
  const field = page.getByRole("textbox", { name: "Ask the main agent", exact: true });
  await page.keyboard.press("ControlOrMeta+Shift+j");
  await expect(panel.getByTestId("project-thread")).toContainText("Studio review");
  await expect(field).toHaveValue("Review the first cover");
  await expect(page.locator("#home-ask")).toHaveValue(draft);
  await expect(page.getByTestId("home")).toContainText("review.txt");
  await expect(panel).not.toContainText("review.txt");
  await page.keyboard.press("ControlOrMeta+Shift+j");
  await expect(page).toHaveURL(new RegExp("#chat-project/" + project.id + "$"));
  await expect(panel).toHaveCount(0);
  await expect(field).toHaveValue("Review the first cover");
});

test("A question typed during a project reply keeps its run across docking", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const id = await page.evaluate(async () => {
    const { __basedTasks, __based } = globalThis as unknown as Hooks;
    __basedTasks.useRunScript([{ text: "The blue cover is ready." }], 2400);
    return (await __based.client.agents<{ id: string }>({ op: "createProject", name: "Cover design", createLead: true })).id;
  });
  await page.goto("/#chat-project/" + id);
  const thread = page.getByTestId("project-thread");
  const field = page.locator(".project-chat textarea.composer-input");
  await field.fill("Which cover?");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(page.getByText("Wait for the result or choose New request.", { exact: true })).toBeVisible();
  await field.fill("Which font?");
  await expect(page.locator(".project-chat .send")).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+Shift+j");
  await expect(page.getByTestId("chat-panel").getByTestId("project-thread")).toBeVisible();
  await expect(field).toHaveValue("Which font?");
  await expect(thread).toContainText("The blue cover is ready.", { timeout: 20_000 });
  await expect(page.getByTestId("project-delivery")).toContainText("Reply to");
  await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useRunScript([{ text: "Use a serif." }]));
  await field.press("Enter");
  await expect(thread).toContainText("Use a serif.", { timeout: 20_000 });
  type Run = { id: string; data: { projectID?: string; instructions?: string; parentID?: string; via?: string } };
  const snapshot = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client
    .agents<{ runs: Run[]; tasks: unknown[] }>({ op: "snapshot" }));
  const runs = snapshot.runs.filter(run => run.data.projectID === id);
  expect(runs).toHaveLength(2);
  const original = runs.find(run => run.data.instructions === "Which cover?");
  expect(original).toBeDefined();
  expect(runs.find(run => run.data.instructions === "Which font?")?.data).toMatchObject({
    via: "project-reply", parentID: original!.id,
  });
  expect(snapshot.tasks).toHaveLength(0);
});

test("Phone web keeps an unsupported image and caption before sending", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#chat/main");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const field = page.getByRole("textbox", { name: "Message the main agent" });
  await field.fill("Read the sample");
  const form = page.locator("form").filter({ has: field });
  await form.getByRole("button", { name: "Attach", exact: true }).click();
  const choose = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: /Add pictures/ }).click();
  await (await choose).setFiles({ name: "sample.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") });
  await expect(form.getByAltText("Image 1")).toBeVisible();
  await expect(form).toContainText("Pictures kept");
  await expect(form.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await field.press("Enter");
  await expect(field).toHaveValue("Read the sample");
  await expect(form.getByAltText("Image 1")).toBeVisible();
  await expect(page.getByTestId("chat-panel")).toHaveCount(0);
  await expect(page.getByTestId("main-conversation").getByTestId("user-message")).toHaveCount(0);
});

for (const via of ["sidebar", "shortcut"]) for (const [width, height] of [[900, 600], [1280, 820]] as const) {
  test(`Returning from full Chat to a custom Home via ${via} at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
    await page.goto("/#library");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const id = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.command({ op: "createPage", title: "Garden" }));
    await page.evaluate((id) => { location.hash = "page-" + id; }, id);
    await page.getByRole("treeitem", { name: "Garden" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Set as Home" }).click();
    const rail = page.getByTestId("rail");
    const home = rail.getByRole("button", { name: "Home", exact: true });
    await expect(home).toHaveAttribute("aria-current", "page");
    await page.getByTestId("agent-button").click();
    const dock = page.getByTestId("chat-dock");
    await expect(dock).toBeVisible();
    if (width === 900) await expect(dock).toHaveAttribute("data-floating");
    else await expect(dock).not.toHaveAttribute("data-floating");
    // A pointer press outside a floating panel dismisses it before Chat opens.
    await rail.getByRole("button", { name: "Chat", exact: true }).press("Enter");
    await expect(page.getByTestId("chat-page")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("based.chatOpen"))).toBe("1");
    if (via === "sidebar") await home.click();
    else await page.keyboard.press("ControlOrMeta+Shift+h");
    await expect(page.getByLabel("Page title")).toHaveValue("Garden");
    await expect(home).toHaveAttribute("aria-current", "page");
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
      await page.screenshot({ path: `test-results/screens/web-chat-custom-home-${via}-${width}.png`, animations: "disabled" });
    if (width === 900) await expect(dock).toHaveCount(0);
    else {
      await expect(dock).toBeVisible();
      await expect(dock).not.toHaveAttribute("data-floating");
    }
  });
}
