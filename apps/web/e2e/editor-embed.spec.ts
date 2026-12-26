import { expect, test, type Page } from "@playwright/test";
import { blockEditor, expectEditable, focusEditorEnd } from "./editor-helpers.js";

// BSD-209: /Embed mit einem YouTube-Link zeigt den Inhalt eingebettet (ohne Cookies); unbekannte Seiten bleiben Karte.
// Netzzugriffe auf die Anbieter werden im Test abgefangen.

test("Embed: YouTube eingebettet (ohne Cookies, sandbox)", async ({ page }) => {
  await page.route(/youtube-nocookie\.com/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<p>video</p>" }));
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.keyboard.press("ControlOrMeta+Alt+n");
  const editor = blockEditor(page);
  await expectEditable(page);
  await focusEditorEnd(page);

  await page.keyboard.type("/embed");
  await page.getByRole("option", { name: /^Embed/ }).click();
  const field = editor.getByRole("textbox", { name: "Embed link" });
  await field.fill("https://youtu.be/dQw4w9WgXcQ");
  await field.press("Enter");
  const frame = editor.locator("iframe.bx2-embed-frame");
  await expect(frame).toHaveAttribute("src", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1");
  await expect(frame).toHaveAttribute("sandbox", /allow-scripts/);

  // Unbekannte Seiten bleiben eine Link-Karte: editor-parity.spec.ts (URL einfügen → Embed, example.com).
});

// Der Player meldet einen Fehler (153 ohne Referer, 150 Einbetten verboten): Vorschaubild mit Link statt seiner Fehlertafel.
// In der iPhone-App gibt es gar keinen fremden Rahmen, dort steht das Vorschaubild gleich.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const player = (error: boolean) => `<script>addEventListener("message", (e) => { if (String(e.data).includes("listening")) parent.postMessage(JSON.stringify(${error ? '{ event: "onError", info: 153 }' : '{ event: "onReady", info: null }'}), "*"); });</script><p>video</p>`;

async function embed(page: Page, link: string) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const before = page.url();
  await page.keyboard.press("ControlOrMeta+Alt+n");
  // Beim zweiten Mal steht hier noch kurz die Seite von vorhin: erst weiter, wenn die neue da ist.
  await expect(page).not.toHaveURL(before);
  await expect(blockEditor(page)).toHaveAttribute("data-root", new URL(page.url()).hash.replace("#page-", ""));
  await expectEditable(page);
  await focusEditorEnd(page);
  await page.keyboard.type("/embed");
  await page.getByRole("option", { name: /^Embed/ }).click();
  const field = blockEditor(page).getByRole("textbox", { name: "Embed link" });
  await field.fill(link);
  await field.press("Enter");
}

test("Embed: Fehler des Players wird zum Vorschaubild mit Link", async ({ page }) => {
  let broken = true;
  await page.route(/youtube-nocookie\.com/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: player(broken) }));
  await page.route(/i\.ytimg\.com/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: png }));
  await embed(page, "http://www.youtube.com/embed/dQw4w9WgXcQ?rel=0");
  const preview = blockEditor(page).getByTestId("video-preview");
  await expect(preview).toHaveAttribute("href", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await expect(preview).toHaveText("Watch on YouTube");
  await expect(blockEditor(page).locator("iframe")).toHaveCount(0);
  const box = (await preview.boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(16 / 9, 1);

  broken = false;
  await embed(page, "https://youtu.be/dQw4w9WgXcQ");
  await expect(blockEditor(page).frameLocator("iframe.bx2-embed-frame").getByText("video")).toBeVisible();
  await expect(preview).toHaveCount(0);
});

test("Embed: iPhone-App zeigt nie einen fremden Rahmen", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { basedBars: { postMessage: async () => undefined } } };
  });
  await page.route(/i\.ytimg\.com/, (r) => r.abort());
  await embed(page, "https://youtu.be/dQw4w9WgXcQ");
  await expect(blockEditor(page).getByTestId("video-preview")).toBeVisible();
  await expect(blockEditor(page).getByTestId("video-preview").locator("img")).toHaveCount(0);
  await expect(blockEditor(page).locator("iframe")).toHaveCount(0);
});
