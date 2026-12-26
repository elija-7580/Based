// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { blockEditor, editorFields, pasteText } from "./editor-helpers.js";

// Durchsicht vom 26. 12. 2026, mittlere Befunde: was nur im Browser zu sehen ist. Die Nummern stehen im Entwicklungslog.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64");
type Based = { __based: { client: { command(c: object): Promise<string>; assetPut(...a: unknown[]): Promise<unknown>; showNotice(m: string): void } } };

async function open(page: Page, make: object) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate((c) => (globalThis as unknown as Based).__based.client.command(c), make);
  await page.goto("/#page-" + id);
  return id;
}
/** Ab jetzt lässt sich keine Datei mehr ablegen (Speicher voll). */
const full = (page: Page, on = true) => page.evaluate((v) => {
  const c = (globalThis as unknown as Based).__based.client as unknown as { assetPut?: unknown };
  if (v) c.assetPut = () => Promise.reject(new Error("full")); else delete c.assetPut;
}, on);

test("C12-8: markierter Text lässt sich an eine andere Stelle ziehen", async ({ page }) => {
  await open(page, { op: "createPage", title: "Drag" });
  await blockEditor(page).click();
  await pasteText(page, "First line\n\nSecond line");
  const from = editorFields(page).filter({ hasText: "First line" }), to = editorFields(page).filter({ hasText: "Second line" });
  // „First“ markieren und ans Ende der zweiten Zeile ziehen. Playwright zieht keinen markierten Text, die Ereignisse schon.
  await from.click();
  await from.evaluate((el) => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
    getSelection()!.setBaseAndExtent(text, 0, text, 5);
  });
  const prevented = await to.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "First");
    const source = getSelection()!.anchorNode!.parentElement!, box = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: text.right - 1, clientY: box.top + box.height / 2 };
    source.dispatchEvent(new DragEvent("dragstart", at));
    return !el.dispatchEvent(new DragEvent("drop", at));
  });
  expect(prevented).toBe(true);
  await expect(editorFields(page).filter({ hasText: "Second lineFirst" })).toHaveCount(1);
  await expect(editorFields(page).filter({ hasText: "First line" })).toHaveCount(0);
  // Ein Schritt im Rückgängig
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editorFields(page).filter({ hasText: "First line" })).toHaveCount(1);
  await expect(editorFields(page).filter({ hasText: "Second lineFirst" })).toHaveCount(0);
});

test("C13-6: eine Datei, die nicht aufs Board kommt, wird genannt", async ({ page }) => {
  await open(page, { op: "createBoard" });
  await expect(page.getByTestId("board-file-input")).toBeAttached();
  await full(page);
  await page.getByTestId("board-file-input").setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("alert").filter({ hasText: "“plan.png” couldn’t be added. Try again." })).toBeVisible();
});

test("C17-7, C17-8: Escape verwirft auch die gezogene Höhe; ein Bild, das sich nicht speichern lässt, sagt es und lässt sich noch einmal wählen", async ({ page }) => {
  await open(page, { op: "createPage", title: "Cover" });
  await page.locator(".page-head").hover();
  await page.getByRole("button", { name: "Add cover" }).click();
  await full(page);
  const red = { name: "red.png", mimeType: "image/png", buffer: PNG };
  await page.getByTestId("cover-file").setInputFiles(red);
  await expect(page.getByTestId("cover-picker").getByRole("alert")).toHaveText("Couldn’t save this image. Try again.");
  await full(page, false);
  await page.getByTestId("cover-file").setInputFiles(red);
  const cover = page.getByTestId("page-cover");
  await expect(cover.locator("img")).toBeVisible();
  const scale = () => cover.evaluate((el) => getComputedStyle(el).getPropertyValue("--cover-scale").trim());
  const before = await scale();
  await cover.hover();
  await cover.getByRole("button", { name: "Reposition" }).click();
  await page.getByTestId("cover-resize").press("ArrowDown");
  expect(await scale()).not.toBe(before);
  await page.keyboard.press("Escape");
  expect(await scale()).toBe(before);
});

test("C17-4: Antwort und angefangene Änderung bleiben, wenn man eine andere Textstelle anklickt", async ({ page }) => {
  await open(page, { op: "createPage", title: "Offer" });
  await blockEditor(page).click();
  await pasteText(page, "First paragraph\n\nSecond paragraph");
  const dialog = page.getByRole("form", { name: "Comments" });
  for (const text of ["First", "Second"]) {
    await editorFields(page).filter({ hasText: text }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+Shift+m");
    await expect(dialog.getByTestId("comment-quote")).toContainText(text);
    await page.keyboard.type("About " + text);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(dialog).toHaveCount(0);
  }
  const mark = page.getByRole("button", { name: "Comments on this text, 1" });
  await expect(mark).toHaveCount(2);
  // Antwort auf das erste Gespräch, dann die zweite Stelle anklicken
  await mark.first().click();
  await dialog.getByRole("button", { name: "Reply" }).click();
  await dialog.getByLabel(/^Reply to/).fill("Agreed");
  await mark.nth(1).click();
  await expect(dialog.getByTestId("page-comment")).toContainText("About Second");
  await expect(dialog.getByLabel(/^Reply to .*About First/)).toHaveValue("Agreed");
  await dialog.getByRole("button", { name: "Post reply" }).click();
  await expect(page.getByRole("button", { name: "Comments on this text, 2" })).toHaveCount(1);
  // Einen Kommentar ändern, dann die andere Stelle anklicken
  await dialog.getByRole("button", { name: /^Actions for comment/ }).first().click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await dialog.getByLabel("Edit comment").fill("Changed");
  await page.getByRole("button", { name: "Comments on this text, 2" }).click();
  await expect(dialog.getByLabel("Edit comment")).toHaveValue("Changed");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByLabel("Edit comment")).toHaveCount(0);
});

test("C18-6: ein Board, das sich nicht anlegen lässt, sagt warum", async ({ page }) => {
  await open(page, { op: "createPage", title: "Start" });
  await page.evaluate(() => {
    const c = (globalThis as unknown as Based).__based.client, run = c.command.bind(c);
    c.command = (q) => (q as { op: string }).op === "createBoard" ? Promise.reject(new Error("Part of Based couldn't load.")) : run(q);
  });
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByRole("option", { name: /^New board|^Board/ }).first().click();
  await expect(page.getByText("Part of Based couldn't load.")).toBeVisible();
});
