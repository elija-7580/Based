// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Falt-Telefon: Beim Auf- und Zuklappen wechselt das Layout mitten in der Arbeit. Was man gerade schreibt, bleibt offen.
import { expect, test, type Page } from "@playwright/test";
import { createNew, openAsk } from "./phone-helpers.js";

const FOLDED = { width: 344, height: 882 }, OPEN = { width: 1024, height: 768 };
test.use({ viewport: FOLDED, hasTouch: true });

// Gespeichert wird in WebKit nur mit einem festen Profil (OPFS); für "" legt Playwright je Test ein eigenes an.
const lasting = test.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    const context = await playwright[browserName].launchPersistentContext("", { baseURL: baseURL!, viewport: FOLDED, hasTouch: true });
    try { await use(context.pages()[0] ?? await context.newPage()); } finally { await context.close(); }
  },
});

const start = async (page: Page, hash = "") => {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
};

test("Aufklappen lässt „Ask Based“ offen, mit Text und Schreibmarke", async ({ page }) => {
  await start(page);
  const { sheet, ask } = await openAsk(page);
  await ask.fill("What is open for the garden?");
  await page.setViewportSize(OPEN);
  await expect(page.getByTestId("phone-tabs")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(ask).toHaveValue("What is open for the garden?");
  await expect(ask).toBeFocused();
  await page.keyboard.type(" And the house?");
  await page.setViewportSize(FOLDED);
  await expect(page.getByTestId("phone-tabs")).toBeAttached();
  await expect(ask).toHaveValue("What is open for the garden? And the house?");
  // Genau ein Blatt, und es lässt sich im breiten Layout schließen
  await expect(sheet).toHaveCount(1);
  await page.setViewportSize(OPEN);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
});

lasting("Aufklappen lässt eine angefangene Notiz offen, mit Text und Schreibmarke", async ({ page }) => {
  await start(page);
  await createNew(page, "Quick note");
  const sheet = page.getByTestId("phone-note"), note = sheet.getByRole("textbox", { name: "Note" });
  await expect(note).toBeFocused();
  await page.keyboard.type("Water the tomatoes");
  await page.setViewportSize(OPEN);
  await expect(page.getByTestId("phone-tabs")).toHaveCount(0);
  await expect(note).toBeFocused();
  await page.keyboard.type(" and the beans");
  await page.setViewportSize(FOLDED);
  await expect(page.getByTestId("phone-tabs")).toBeAttached();
  await expect(note).toHaveValue("Water the tomatoes and the beans");
  await expect(note).toBeFocused();
  await page.setViewportSize(OPEN);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet.getByText("Saved on this device")).toBeVisible();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
});

lasting("Aufklappen beendet keine laufende Aufnahme", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { document.documentElement.dataset.released = ""; } }] }) } });
    Object.defineProperty(window, "MediaRecorder", { configurable: true, value: class extends EventTarget {
      static isTypeSupported() { return false; }
      state = "recording"; mimeType = "audio/wav";
      ondataavailable?: (event: { data: Blob }) => void;
      start() {}
      stop() { this.ondataavailable?.({ data: new Blob([new Uint8Array(2000)]) }); this.dispatchEvent(new Event("stop")); }
    } });
  });
  await start(page);
  const recording = page.getByTestId("phone-recording"), root = page.locator("html");
  await page.getByTestId("phone-speak").click();
  await expect(recording).toContainText("Recording");
  await page.setViewportSize(OPEN);
  await expect(page.getByTestId("phone-tabs")).toHaveCount(0);
  await expect(recording).toBeInViewport({ ratio: 1 });
  await expect(root).not.toHaveAttribute("data-released", "");
  await page.setViewportSize(FOLDED);
  await expect(page.locator(".phone-dock").getByTestId("phone-recording")).toBeVisible();
  await expect(root).not.toHaveAttribute("data-released", "");
  await page.setViewportSize(OPEN);
  await recording.getByRole("button", { name: "Stop" }).click();
  await expect(root).toHaveAttribute("data-released", "");
  await expect(page.getByTestId("phone-voice-saved")).toBeVisible();
  await expect(recording).toHaveCount(0);
});

test("Klappen hält auf einer langen Seite die Stelle, beim Schreiben und beim Lesen", async ({ page }) => {
  await start(page);
  await createNew(page, "New page");
  await page.keyboard.type("Garden diary");
  await page.keyboard.press("Enter");
  // Zeile für Zeile einsetzen statt Taste für Taste: 2.700 Anschläge füllten in WebKit allein die ganze Testzeit.
  for (let i = 0; i < 45; i++) { await page.keyboard.insertText(`Day ${i} with a few words that wrap when the phone is folded`); await page.keyboard.press("Enter"); }
  const line = (n: number) => page.locator(".bx2-field", { hasText: new RegExp(`^Day ${n} `) });
  // Schreiben: die Zeile mit der Schreibmarke bleibt im Bild.
  await line(28).scrollIntoViewIfNeeded();
  await line(28).click();
  await expect(line(28)).toBeFocused();
  await page.waitForTimeout(200); // so lange sammelt keepPlace.ts, bevor es sich die Stelle merkt
  for (const size of [OPEN, FOLDED, OPEN, FOLDED]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(900);
    await expect(line(28)).toBeInViewport({ ratio: 1 });
    await expect(line(28)).toBeFocused();
  }
  // Lesen: ohne Schreibmarke bleibt die oberste Zeile oben.
  await page.evaluate(() => { (document.activeElement as HTMLElement).blur(); getSelection()?.removeAllRanges(); });
  const top = () => page.evaluate(() => {
    const box = document.querySelector(".main .panel")!.getBoundingClientRect().top;
    return Number([...document.querySelectorAll<HTMLElement>(".bx2-field")].find((e) => e.getBoundingClientRect().top >= box)?.innerText.match(/^Day (\d+)/)?.[1]);
  });
  await line(20).evaluate((e) => e.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(300);
  const before = await top();
  for (const size of [OPEN, FOLDED]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(900);
    expect(Math.abs(await top() - before)).toBeLessThanOrEqual(1);
  }
});

test("Klappen lässt den Titel stehen, wenn die Seite ganz oben steht und die Zeile auch so ins Bild passt", async ({ page }) => {
  await start(page);
  await createNew(page, "New page");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.waitForTimeout(900); // das Halten nach dem Wechsel ist vorbei
  await page.keyboard.type("Garden diary");
  for (let i = 0; i < 10; i++) { await page.keyboard.press("Enter"); await page.keyboard.type(`Day ${i}`); }
  await page.waitForTimeout(200);
  const last = page.locator(".bx2-field", { hasText: /^Day 9$/ });
  const top = await last.evaluate((e) => e.getBoundingClientRect().top - e.closest(".panel")!.getBoundingClientRect().top);
  expect(top).toBeGreaterThan(300); // sonst griffe die Regel für die obere Hälfte gar nicht
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(900);
  expect(await page.locator(".main .panel").first().evaluate((e) => e.scrollTop)).toBe(0);
  await expect(last).toBeInViewport({ ratio: 1 });
});

for (const width of [320, 344, 360, 390]) {
  for (const view of ["Day", "Month"]) {
    test(`Kalender: Schritte und Werkzeuge stehen nebeneinander, nichts überdeckt sich (${width}, ${view})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 882 });
      await start(page, "#calendar");
      const step = page.locator(".cal-step"), picker = page.locator(".cal-actions .based-picker");
      await expect(step).toBeVisible();
      if (view !== "Day") {
        await picker.getByRole("button").click();
        await page.getByRole("menuitem", { name: view, exact: true }).click();
        await expect(picker).toContainText(view);
      }
      const boxes = await page.locator(".cal-step button, .cal-actions > :not(.based-picker), .cal-actions .based-picker, .cal-heading h2").evaluateAll((els) => els.map((e) => {
        let r = e.getBoundingClientRect();
        if (e.tagName === "H2") { const range = document.createRange(); range.selectNodeContents(e); r = range.getBoundingClientRect(); }
        return { tag: e.tagName, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      }).filter((r) => r.right > r.left)); // ohne geschlossene Menüs und Hinweise
      expect(boxes.length).toBeGreaterThanOrEqual(7);
      for (const [i, a] of boxes.entries()) {
        expect(a.right).toBeLessThanOrEqual(width);
        if (a.tag !== "H2") expect(a.right - a.left).toBeGreaterThanOrEqual(43.9);
        for (const b of boxes.slice(i + 1)) expect(Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1, `${a.tag} über ${b.tag}`).toBe(false);
      }
      const steps = await step.getByRole("button").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(new Set(steps).size).toBe(1);
    });
  }
}
