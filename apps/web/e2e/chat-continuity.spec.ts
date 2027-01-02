// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { classicHome } from "./classic-home.js";

type Hooks = {
  __based: { client: { agents<T>(action: unknown): Promise<T>; chatList(): Promise<{ id: string }[]>; command(action: unknown): Promise<string> } };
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
  const chooser = page.waitForEvent("filechooser");
  await attach.click();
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

test("Dictation survives file choosers and docking without sending a partial message offline", async ({ page, browserName }) => {
  const theme = browserName === "webkit" ? "dark" : "light";
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(theme => {
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.appearance", JSON.stringify({ theme }));
    const g = globalThis as Record<string, unknown>;
    g.SpeechRecognition = g.webkitSpeechRecognition = class {
      onstart?: () => void;
      onresult?: (event: unknown) => void;
      onend?: () => void;
      start() { this.onstart?.(); }
      stop() {
        this.onresult?.({ results: [{ isFinal: true, 0: { transcript: "Heft" } }] });
        this.onend?.();
      }
      abort() { this.onend?.(); }
    };
  }, theme);
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useTalkScript([{ text: "Unexpected partial message" }], []));
  const field = page.locator("#home-ask");
  await expect(page.getByTestId("home").getByRole("button", { name: "Attach", exact: true })).toBeEnabled();
  await field.fill("Bitte prüfen");
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6));
  const home = page.getByTestId("home");
  await home.getByTestId("dictate").click();
  await home.getByRole("button", { name: "Start dictation" }).click();
  await expect(home.getByRole("button", { name: "Finish dictation" })).toBeVisible();
  const csv = Buffer.from("row,value\n".repeat(3299) + "tag,F7312\n");
  expect(csv.byteLength).toBe(33_000);
  const document = page.waitForEvent("filechooser");
  await home.getByRole("button", { name: "Attach", exact: true }).click();
  await (await document).setFiles({ name: "items.csv", mimeType: "text/csv", buffer: csv });
  await expect(home).toContainText("33,000 characters");
  const picture = page.waitForEvent("filechooser");
  await home.getByRole("button", { name: "Attach", exact: true }).click();
  await (await picture).setFiles({ name: "sample.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAYAAAAMJL+VAAAAQ0lEQVR4AbXBIRGAQAAAweNKEIdKRKHSx8GgmEGCRb653eW5r5cJ23HyN/aVGRKTmMQkJjGJSUxiEpOYxCQmMYlJ7ANK0gb4e0VMjgAAAABJRU5ErkJggg==", "base64") });
  await expect(home.getByAltText("Image 1")).toBeVisible();
  await page.getByTestId("agent-button").click();
  const panel = page.getByTestId("chat-panel");
  await expect(panel.getByRole("button", { name: "Finish dictation" })).toBeVisible();
  await expect(panel.getByAltText("Image 1")).toBeVisible();
  await panel.getByTestId("chat-size").click();
  const full = page.getByTestId("chat-page");
  await full.getByRole("button", { name: "Finish dictation" }).click();
  const input = full.getByRole("textbox", { name: "Message the main agent" });
  await expect(input).toHaveValue("Bitte Heft prüfen");
  await expect(full).toContainText("items.csv");
  await expect(full).toContainText("Pictures kept");
  await expect(full.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await input.press("Enter");
  await expect(input).toHaveValue("Bitte Heft prüfen");
  await expect(full.getByAltText("Image 1")).toBeVisible();
  await expect(full.getByTestId("user-message")).toHaveCount(0);
  if (process.env.BASED_SCREENSHOTS === "1")
    await page.screenshot({ path: `test-results/screens/web-dictated-attachments-${theme}-1280.png`, animations: "disabled" });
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
  const choose = page.waitForEvent("filechooser");
  await form.getByRole("button", { name: "Attach", exact: true }).click();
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
    await expect(dock.getByTestId("chat-context-chip")).toHaveAccessibleName("Page “Garden”");
    await expect(dock).toHaveAttribute("data-node");
    await dock.getByRole("button", { name: "Open as side panel" }).click();
    await expect(dock).not.toHaveAttribute("data-node");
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
    const checkLayout = async () => {
      if (width === 900) await expect(dock).toHaveCount(0);
      else {
        await expect(dock).toBeVisible();
        await expect(dock).not.toHaveAttribute("data-floating");
      }
    };
    await checkLayout();
    // As in split.spec.ts, only Chromium retains OPFS across reloads in a temporary test context.
    if (browserName === "chromium") {
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await expect(page.getByLabel("Page title")).toHaveValue("Garden");
      await expect(home).toHaveAttribute("aria-current", "page");
      await checkLayout();
    }
  });
}

test("Daily Home stays open during a late reply and Back restores the draft, file and reading position", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const answer = (title: string, delay = 0) => page.evaluate(({ title, delay }) => {
    const text = Array.from({ length: 40 }, (_, i) => title + " " + (i + 1)).join("\n\n");
    (globalThis as unknown as Hooks).__basedTasks.useTalkScript([{ text, chunk: text.length }], [], delay);
  }, { title, delay });
  await answer("Plan");
  const start = page.locator("#home-ask");
  await start.fill("List the steps");
  await start.press("Enter");
  const talk = page.getByTestId("main-conversation");
  await expect(talk).toContainText("Plan 40");
  await answer("Update", 1500);
  const field = page.getByRole("textbox", { name: "Message the main agent", exact: true });
  await field.fill("Update the steps");
  await field.evaluate(el => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["GIF89a"], "sample.gif", { type: "image/gif" }));
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: transfer });
    el.dispatchEvent(paste);
  });
  await page.getByRole("button", { name: "Continue without pictures" }).click();
  await expect(field).toHaveValue("Update the steps");
  await field.press("Enter");
  await expect(talk.getByTestId("user-message")).toHaveCount(2);
  await field.fill("Compare the plans");
  const choose = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach", exact: true }).click();
  await (await choose).setFiles({ name: "plans.txt", mimeType: "text/plain", buffer: Buffer.from("Plans") });
  await expect(page.getByTestId("chat-page")).toContainText("plans.txt");
  const log = page.getByTestId("chat-messages");
  await log.evaluate(el => { el.scrollTop = 320; });
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+h");
  const home = page.getByTestId("home");
  await expect(home).toHaveAttribute("data-daily", "");
  const completedTurns = () => page.evaluate(async () => {
    const snap = await (globalThis as unknown as Hooks).__based.client.agents<{ runs: { data: { status: string } }[] }>({ op: "snapshot" });
    return snap.runs.filter(run => run.data.status === "done").length;
  });
  expect(await completedTurns()).toBe(1);
  await expect.poll(completedTurns, { timeout: 12000 }).toBe(2);
  await expect(home).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await expect(talk).toContainText("Update 40");
  await expect(talk.getByTestId("user-message")).toHaveText(["List the steps", "Update the steps"]);
  await expect(field).toHaveValue("Compare the plans");
  await expect(page.getByTestId("chat-page")).toContainText("plans.txt");
  await expect.poll(() => log.evaluate(el => el.scrollTop)).toBe(320);
  if (process.env.BASED_SCREENSHOTS === "1")
    await page.screenshot({ path: test.info().outputPath("chat-return.png"), animations: "disabled" });
});

test("Classic Home and Back keep a new chat draft without creating a session", async ({ page }) => {
  await classicHome(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const rail = page.getByTestId("rail");
  await rail.getByRole("button", { name: "Chat", exact: true }).click();
  const field = page.getByTestId("chat-page").getByLabel("Ask Based", { exact: true });
  await field.fill("Outline a garden");
  const sessions = () => page.evaluate(async () => (await (globalThis as unknown as Hooks).__based.client.chatList()).map(chat => chat.id));
  const before = await sessions();
  await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.command({ op: "createPage", title: "Garden map" }));
  await page.getByRole("treeitem", { name: "Garden map" }).click({ modifiers: ["Alt"] });
  const neighbor = page.locator(".panel[data-pane=right]").getByLabel("Page title");
  await expect(neighbor).toHaveValue("Garden map");
  await rail.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.getByTestId("home")).toBeVisible();
  await expect(page.getByTestId("home")).not.toHaveAttribute("data-daily", "");
  await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await expect(field).toHaveValue("Outline a garden");
  await expect(neighbor).toHaveValue("Garden map");
  await expect(page.getByTestId("user-message")).toHaveCount(0);
  expect(await sessions()).toEqual(before);
});

test("A rejected 33 KB replacement keeps the readable document and caption until explicit removal", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#chat/main");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const field = page.getByRole("textbox", { name: "Message the main agent" });
  await field.fill("Compare the plans");
  const choose = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach", exact: true }).click();
  const text = "Plan 1234\n".repeat(3299) + "Code 9876\n";
  await (await choose).setFiles({ name: "plans.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(page.getByTestId("chat-page")).toContainText("33,000 characters");
  const replacement = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Replace plans.txt" }).click();
  await (await replacement).setFiles({ name: "unknown.xyz", mimeType: "application/octet-stream", buffer: Buffer.alloc(33_000) });
  const full = page.getByTestId("chat-page");
  await expect(full.getByRole("alert").filter({ hasText: "Unsupported file type" })).toContainText("PDF, TXT, CSV, Markdown");
  await expect(full.getByRole("button", { name: "Preview plans.txt" })).toBeVisible();
  await field.press("Enter");
  await expect(field).toHaveValue("Compare the plans");
  await full.getByRole("button", { name: "Remove unknown.xyz" }).click();
  await full.getByRole("button", { name: "Preview plans.txt" }).click();
  await expect(full.locator(".attachment-preview")).toContainText("Code 9876");
  await expect(field).toHaveValue("Compare the plans");
  await expect(full.getByTestId("user-message")).toHaveCount(0);
});

test("Die Hauptunterhaltung nennt den Füllstand in „More“, auch wenn das Feld ihn noch nicht zeigt", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#chat/main");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const more = page.getByTestId("chat-page").getByRole("button", { name: "More", exact: true });
  const usage = page.getByRole("menuitem", { name: /^Usage/ });
  await more.click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(usage).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useTalkScript(
    [{ text: "Plant in April." }, { event: { type: "usage", inputTokens: 0, outputTokens: 0, context: { source: "acp", used: 12, size: 100 } } }], []));
  await page.getByRole("textbox", { name: "Message the main agent" }).fill("When do I plant?");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("chat-page")).toContainText("Plant in April.");
  await expect(page.getByTestId("chat-context-usage")).toHaveCount(0);
  await more.click();
  await expect(usage).toContainText("Context · 12% used");
});
