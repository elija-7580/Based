// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMore } from "./area-more.js";
import { expect, test, type Page } from "@playwright/test";

// Bereich „Drive“ (Elija 11.12.2026): Dateien hochladen, Ordner, öffnen (PDF, Text, Bild), umbenennen, verschieben,
// Stern, Papierkorb mit Zurückholen und endgültigem Löschen, Suche und Filter. Ohne Netz; die Dateien entstehen hier.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-drive-<zustand>-<theme>-<breite>.png.

/** Kleines gültiges PDF mit je einer Textzeile pro Seite. */
function pdf(pages: string[]): Buffer {
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (const [i, text] of pages.entries()) {
    const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const FILES = {
  pdf: { name: "Offer 2026.pdf", mimeType: "application/pdf", buffer: pdf(["First page of the offer", "Second page"]) },
  txt: { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Remember the milk.\nSecond line.") },
  png: { name: "logo.png", mimeType: "image/png", buffer: PNG },
  zip: { name: "backup.zip", mimeType: "application/zip", buffer: Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]) },
};

const screen = (page: Page) => page.getByTestId("drive-screen");
const row = (page: Page, name: string) => page.locator(`[data-drive-row][data-name="${name}"]`);
const names = (page: Page) => page.locator("[data-drive-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-name")));
const upload = async (page: Page, ...files: (keyof typeof FILES)[]) => page.getByTestId("drive-file-input").setInputFiles(files.map((f) => FILES[f]));
const toast = (page: Page) => page.getByTestId("drive-toast");
/** Eintrag im Based-Menü (Kontextmenü, „Move to“). */
const menuItem = (page: Page, name: string | RegExp) => page.locator(".nf-menu").last().getByRole("menuitem", { name });

async function open(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#drive");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(screen(page)).toBeVisible();
}

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `test-results/screens/web-drive-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

/** Nichts läuft waagrecht über, in keiner der drei Größen; jede Zeile bleibt in ihrer Liste, Knöpfe in ihrer Zeile. */
async function fits(page: Page) {
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const bad = await page.locator("[data-drive-row], .drive-head, .drive-bar, .drive-file-head").evaluateAll((rows) => rows.filter((r) => {
      const box = r.getBoundingClientRect(), outer = r.parentElement!.getBoundingClientRect();
      return box.right > outer.right + 1 || [...r.querySelectorAll("button, a, input")].some((b) => { const x = b.getBoundingClientRect(); return x.width > 0 && (x.right > box.right + 1 || x.left < box.left - 1); });
    }).length);
    expect(bad).toBe(0);
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Drive: hochladen, Ordner, öffnen, Papierkorb (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await open(page, theme);

    // leer: ein ruhiger Einstieg, die Leiste führt hierher
    await expect(page.getByTestId("drive-empty")).toContainText("No files yet");
    await expect(page.getByTestId("drive-count")).toBeEmpty();
    // Drive gehört zur Library: dort ist die Leiste markiert, Drive in ihrer Spalte.
    await expect(page.getByTestId("rail").getByRole("button", { name: "Library", exact: true })).toHaveAttribute("aria-current", "page");
    await shots(page, "empty", theme, browserName);
    await fits(page);

    // hochladen: vier Dateien, eine Meldung; Ordner anlegen (leerer Name wird abgelehnt)
    await upload(page, "pdf", "txt", "png", "zip");
    await expect(toast(page)).toHaveText("Added 4 files");
    await expect(page.getByTestId("drive-count")).toHaveText("4 items");
    await areaMore(page, /^New folder/);
    // die neue Zeile steht in der Liste, kein Fenster darüber; ohne Namen entsteht nichts
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
    await expect(page.getByTestId("drive-name")).toContainText("Enter a name.");
    await expect(page.getByTestId("drive-count")).toHaveText("4 items");
    await page.getByRole("textbox", { name: "Folder name" }).fill("Contracts");
    await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
    await expect(page.getByTestId("drive-name")).toHaveCount(0);
    // Ordner zuerst, dann nach Name
    await expect.poll(() => names(page)).toEqual(["Contracts", "backup.zip", "logo.png", "notes.txt", "Offer 2026.pdf"]);
    await expect(row(page, "Offer 2026.pdf")).toContainText("PDF");
    await expect(row(page, "Contracts")).not.toContainText("item");
    await shots(page, "list", theme, browserName);
    await fits(page);
    // Spaltenköpfe stehen über ihren Spalten, der Name bekommt den Platz (auch schmal)
    for (const width of [1280, 900]) {
      await page.setViewportSize({ width, height: 820 });
      const cols = await page.evaluate(() => {
        const left = (sel: string) => Math.round(document.querySelector(sel)!.getBoundingClientRect().left);
        const r = '[data-drive-row][data-name="Offer 2026.pdf"]';
        return { head: left(".drive-head .drive-c-modified button"), cell: left(`${r} .drive-c-modified`), name: document.querySelector(`${r} .drive-base`)!.scrollWidth <= document.querySelector(`${r} .drive-base`)!.clientWidth };
      });
      expect(Math.abs(cols.head - cols.cell)).toBeLessThanOrEqual(16);
      expect(cols.name).toBe(true);
    }
    await page.setViewportSize({ width: 1280, height: 820 });

    // verschieben über das Menü der Zeile; der Ordner zählt mit; „Undo“ nimmt es zurück
    await row(page, "Offer 2026.pdf").getByRole("button", { name: "Actions for Offer 2026.pdf" }).click();
    await expect(menuItem(page, "Move to…")).toBeVisible();
    await page.waitForTimeout(200);
    if (theme === "light" && process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: "test-results/screens/web-drive-menu-light-1280.png" });
    await menuItem(page, "Move to…").click();
    await menuItem(page, "Contracts").click();
    await expect(toast(page)).toContainText("Moved to “Contracts”");
    await expect(row(page, "Offer 2026.pdf")).toHaveCount(0);
    await expect(row(page, "Contracts")).toContainText("1 item");
    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "Offer 2026.pdf")).toBeVisible();
    await row(page, "Offer 2026.pdf").click({ button: "right" });
    await menuItem(page, "Move to…").click();
    await menuItem(page, "Contracts").click();
    await expect(row(page, "Offer 2026.pdf")).toHaveCount(0);

    // in den Ordner: Pfad, Suche gilt dort; hochladen landet dort
    await row(page, "Contracts").locator("a.drive-open").click();
    await expect(page).toHaveURL(/#drive-folder-/);
    await expect(page.getByTestId("drive-path")).toContainText("My Drive");
    await expect(page.getByTestId("drive-path").locator("[aria-current=page]")).toHaveText("Contracts");
    await expect.poll(() => names(page)).toEqual(["Offer 2026.pdf"]);
    await upload(page, "txt");
    await expect(page.getByTestId("drive-count")).toHaveText("2 items");
    await shots(page, "folder", theme, browserName);

    // PDF öffnen: Seiten werden gezeichnet, Text liegt darüber, Zoom zählt
    await row(page, "Offer 2026.pdf").locator("a.drive-open").click();
    await expect(page).toHaveURL(/#drive-file-/);
    const file = page.getByTestId("drive-file");
    await expect(file.getByRole("heading", { name: "Offer 2026.pdf" })).toBeVisible();
    await expect(page.getByTestId("drive-file-meta")).toContainText("My Drive / Contracts");
    await expect(page.getByTestId("drive-pdf")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
    await expect(page.getByTestId("drive-pdf-page")).toHaveText("Page 1 of 2");
    await expect(page.locator('.drive-pdf [data-page="1"][data-rendered]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.drive-pdf [data-page="1"] .textLayer')).toContainText("First page of the offer");
    const zoom = await page.getByTestId("drive-pdf-zoom").textContent();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.getByTestId("drive-pdf-zoom")).not.toHaveText(zoom!);
    await page.getByRole("button", { name: "Fit width" }).click();
    await expect(page.getByTestId("drive-pdf-zoom")).toHaveText(zoom!);
    await shots(page, "pdf", theme, browserName);
    await fits(page);

    // umbenennen in der Dateiansicht: nur der Name ist markiert, die Endung bleibt
    await file.getByRole("button", { name: "Actions for Offer 2026.pdf" }).click();
    await menuItem(page, "Rename…").click();
    await page.keyboard.type("Angebot");
    await page.keyboard.press("Enter");
    await expect(file.getByRole("heading", { name: "Angebot.pdf" })).toBeVisible();
    // zurück führt in den Ordner
    await page.getByTestId("drive-file-back").click();
    await expect(page.getByTestId("drive-path").locator("[aria-current=page]")).toHaveText("Contracts");
    await expect.poll(() => names(page)).toEqual(["Angebot.pdf", "notes.txt"]);

    // Text und Bild; was sich nicht zeigen lässt, bietet den Download an
    await row(page, "notes.txt").locator("a.drive-open").click();
    await expect(page.getByTestId("drive-text")).toContainText("Remember the milk.");
    // Codex-Review F18: Textdatei bearbeiten – Edit (Enter), tippen, ⌘S speichert, die Anzeige zeigt den neuen Text
    await page.getByRole("button", { name: "Edit" }).click();
    const editor = page.getByTestId("drive-text-editor").locator("textarea");
    await expect(editor).toBeFocused();
    await editor.press("ControlOrMeta+End");
    await editor.pressSequentially("\nThird line.");
    await editor.press("ControlOrMeta+s");
    await expect(page.getByTestId("drive-text")).toContainText("Third line.");
    // Audit A01/A-R1: Esc, Cancel und Zurück fragen mit Änderungen dasselbe (Save / Discard / Keep editing)
    await page.getByTestId("drive-text").click();
    await page.keyboard.press("Enter");
    await editor.pressSequentially(" Draft");
    const ask = page.getByRole("dialog", { name: "Unsaved changes" });
    await editor.press("Escape");
    await expect(ask).toBeVisible();
    await shots(page, "unsaved", theme, browserName);
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(editor).toHaveValue(/ Draft/);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await page.getByTestId("drive-file-back").click();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(page.getByTestId("drive-text-editor")).toBeVisible();
    await editor.press("Escape");
    await ask.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByTestId("drive-text")).not.toContainText("Draft");
    await page.getByTestId("drive-file-back").click();
    await screen(page).getByRole("navigation", { name: "Folder path" }).getByRole("button", { name: "My Drive" }).click();
    await row(page, "logo.png").locator("a.drive-open").click();
    await expect(page.getByTestId("drive-image").locator("img")).toBeVisible();
    await page.getByTestId("drive-file-back").click();
    await row(page, "backup.zip").locator("a.drive-open").click();
    await expect(page.getByTestId("drive-no-preview")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByTestId("drive-no-preview").getByRole("button", { name: "Download" }).click();
    expect((await download).suggestedFilename()).toBe("backup.zip");
    await page.getByTestId("drive-file-back").click();

    // Suche über alles mit Ort; Filter nach Art; „Clear“ räumt beides weg
    await screen(page).getByRole("searchbox").fill("angebot");
    await expect.poll(() => names(page)).toEqual(["Angebot.pdf"]);
    await expect(row(page, "Angebot.pdf")).toContainText("Contracts");
    await screen(page).getByRole("searchbox").fill("nothing like this");
    await expect(page.getByTestId("drive-empty")).toContainText("No matching files");
    await page.getByTestId("drive-empty").getByRole("button", { name: "Clear search" }).click();
    await page.getByTestId("drive-kind").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Images" }).click();
    await expect.poll(() => names(page)).toEqual(["logo.png"]);
    await page.getByTestId("drive-kind").getByRole("button").click();
    await page.getByRole("menuitem", { name: "All types" }).click();

    // Stern → Starred
    await row(page, "logo.png").getByRole("button", { name: "Star logo.png" }).click();
    await page.getByTestId("drive-nav-starred").click();
    await expect(page).toHaveURL(/#drive-starred/);
    await expect.poll(() => names(page)).toEqual(["logo.png"]);
    await page.getByTestId("drive-nav-recent").click();
    await expect.poll(async () => (await names(page)).length).toBe(5);
    await page.getByTestId("drive-nav-drive").click();

    // Auswahl mit ⌘/Strg-Klick und Umschalt-Klick, dann in den Papierkorb; „Undo“ holt zurück
    await row(page, "backup.zip").locator("a.drive-open").click({ modifiers: ["ControlOrMeta"] });
    await row(page, "notes.txt").locator("a.drive-open").click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("drive-selection")).toContainText("3 selected");
    if (theme === "light") await shots(page, "selection", theme, browserName);
    await page.getByTestId("drive-selection").getByRole("button", { name: "Move to Trash" }).click();
    await expect(toast(page)).toContainText("Moved 3 items to Trash");
    await expect.poll(() => names(page)).toEqual(["Contracts"]);
    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await names(page)).length).toBe(4);

    // Tastatur: Entf legt die Zeile in den Papierkorb; dort zurückholen und endgültig löschen
    await row(page, "backup.zip").locator("a.drive-open").focus();
    await page.keyboard.press("Delete");
    await row(page, "Contracts").locator("a.drive-open").focus();
    await page.keyboard.press("Delete");
    await expect.poll(() => names(page)).toEqual(["logo.png", "notes.txt"]);
    await page.getByTestId("drive-nav-trash").click();
    await expect.poll(async () => (await names(page)).sort()).toEqual(["Contracts", "backup.zip"]);
    await shots(page, "trash", theme, browserName);
    await fits(page);
    await row(page, "Contracts").getByRole("button", { name: "Restore Contracts" }).click();
    await expect.poll(() => names(page)).toEqual(["backup.zip"]);
    await page.getByTestId("area-topbar").getByRole("button", { name: "Empty Trash" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Empty Trash" }).click();
    await expect(page.getByTestId("drive-empty")).toContainText("Trash is empty");
    await page.getByTestId("drive-nav-drive").click();
    await expect.poll(() => names(page)).toEqual(["Contracts", "logo.png", "notes.txt"]);
    await expect(row(page, "Contracts")).toContainText("2 items");

    // Neuladen: alles ist noch da (WebKit behält den Workspace nur in einem dauerhaften Profil, siehe home.spec.ts)
    if (browserName !== "webkit") {
      await page.reload();
      await expect(page.getByTestId("drive-count")).toHaveText("3 items", { timeout: 10_000 });
      await row(page, "Contracts").locator("a.drive-open").click();
      await row(page, "Angebot.pdf").locator("a.drive-open").click();
      await expect(page.getByTestId("drive-pdf")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
    }
  });
}

test("Drive: Dateien ablegen, Zeile auf Ordner ziehen, zu große Datei", async ({ page }) => {
  await open(page);
  await upload(page, "txt");
  await areaMore(page, /^New folder/);
  await page.getByRole("textbox", { name: "Folder name" }).fill("Inbox");
  await page.keyboard.press("Enter");
  await expect(row(page, "Inbox")).toBeVisible();

  // Datei vom Rechner auf den Bereich: landet im offenen Ordner (hier: oberste Ebene)
  const drop = async (target: string, name: string, size = 4) => page.evaluate(([sel, n, s]) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(s as number)], n as string, { type: "application/octet-stream" }));
    const el = document.querySelector(sel as string)!;
    for (const type of ["dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, [target, name, size] as const);
  await drop("[data-testid=drive-screen]", "dropped.bin");
  await expect(row(page, "dropped.bin")).toBeVisible();
  // … und auf eine Ordnerzeile: in diesen Ordner
  await drop("[data-drive-row][data-kind=folder]", "into-folder.bin");
  await expect(row(page, "Inbox")).toContainText("1 item");
  await expect(row(page, "into-folder.bin")).toHaveCount(0);

  // Zeile auf den Ordner ziehen
  await row(page, "notes.txt").dragTo(row(page, "Inbox"));
  await expect(toast(page)).toContainText("Moved to “Inbox”");
  await expect(row(page, "Inbox")).toContainText("2 items");
  // ein Ordner lässt sich nicht in sich selbst legen: er taucht als Ziel nicht auf
  await row(page, "Inbox").click({ button: "right" });
  await menuItem(page, "Move to…").click();
  await expect(menuItem(page, "My Drive")).toBeVisible();
  await expect(menuItem(page, "Inbox")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // größer als die Grenze: wird nicht gespeichert, die Meldung nennt die Datei
  await drop("[data-testid=drive-screen]", "huge.mov", 100 * 1024 * 1024 + 1);
  await expect(toast(page)).toContainText("“huge.mov” is larger than 100 MB.");
  await expect(row(page, "huge.mov")).toHaveCount(0);
});

test("Drive: Tastatur in der Liste und ⌘K", async ({ page }) => {
  await open(page);
  await upload(page, "pdf", "txt", "png");
  await expect(page.getByTestId("drive-count")).toHaveText("3 items");
  await row(page, "logo.png").locator("a.drive-open").focus();
  await page.keyboard.press("j");
  await expect(row(page, "notes.txt").locator("a.drive-open")).toBeFocused();
  await page.keyboard.press("k");
  await expect(row(page, "logo.png").locator("a.drive-open")).toBeFocused();
  await page.keyboard.press("x");
  await expect(page.getByTestId("drive-selection")).toContainText("1 selected");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.getByTestId("drive-selection")).toContainText("3 selected");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drive-selection")).toHaveCount(0);
  // F2 benennt um, Enter öffnet
  await page.keyboard.press("F2");
  await page.keyboard.type("mark");
  await page.keyboard.press("Enter");
  await expect(row(page, "mark.png")).toBeVisible();
  await row(page, "mark.png").locator("a.drive-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("drive-image")).toBeVisible();
  // höchstens ein Fokusrahmen; ⌘K kennt den Bereich
  await page.goto("/#home");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Drive");
  await page.keyboard.press("Enter");
  await expect(screen(page)).toBeVisible();
});

test("Drive: eine Datei, die es nicht gibt, und ein Ordner, der weg ist", async ({ page }) => {
  await open(page);
  await page.goto("/#drive-file-nope");
  await expect(page.getByTestId("drive-file-missing")).toContainText("This file is gone");
  await page.getByRole("button", { name: "Back to Drive" }).click();
  await expect(page.getByTestId("drive-empty")).toContainText("No files yet");
  await page.goto("/#drive-folder-nope");
  await expect(page.getByTestId("drive-empty")).toContainText("This folder is gone");
});

// Checkliste (docs/quality/checklist.md, Abschnitt 2): sehr lange Namen kürzen mit „…“ und laufen nirgends heraus –
// in der Liste, im Ordnerpfad, im Kopf der Dateiansicht; die Endung bleibt lesbar.
test("Drive: sehr lange Namen in Liste, Pfad und Dateiansicht", async ({ page, browserName }) => {
  await open(page);
  const word = "Jahresabschlussbericht".repeat(9);
  const long = `${word} final version ${"with a very long title ".repeat(4)}.txt`;
  await page.getByTestId("drive-file-input").setInputFiles([{ name: long, mimeType: "text/plain", buffer: Buffer.from("x") }]);
  await areaMore(page, /^New folder/);
  await page.getByRole("textbox", { name: "Folder name" }).fill("Unterlagen ".repeat(14));
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-drive-row]")).toHaveCount(2);
  await fits(page);
  await expect(page.locator("[data-drive-row][data-kind=text] .drive-ext")).toHaveText(".txt");
  await expect(page.locator("[data-drive-row][data-kind=text] .drive-ext")).toBeInViewport();
  await shots(page, "long", "light", browserName);
  // Datei in den Ordner ziehen, hinein, öffnen
  await page.locator("[data-drive-row][data-kind=text]").dragTo(page.locator("[data-drive-row][data-kind=folder]"));
  await page.locator("[data-drive-row][data-kind=folder] a.drive-open").click();
  await expect(page.getByTestId("drive-path")).toBeVisible();
  await fits(page);
  await page.locator("[data-drive-row][data-kind=text] a.drive-open").click();
  await expect(page.getByTestId("drive-text")).toBeVisible();
  await fits(page);
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 700 });
    const head = await page.locator(".drive-file-head").evaluate((h) => { const r = h.getBoundingClientRect(); return [...h.querySelectorAll("button")].every((b) => b.getBoundingClientRect().right <= r.right + 1) && r.right <= innerWidth; });
    expect(head).toBe(true);
  }
});

test("Drive: das Rechtsklick-Menü bleibt offen, wenn man darin rollt", async ({ page }) => {
  await open(page);
  await upload(page, "pdf");
  await row(page, "Offer 2026.pdf").click({ button: "right" });
  const menu = page.locator(".nf-menu");
  await expect(menuItem(page, "Move to…")).toBeVisible();
  // Ein niedriges Menü rollt immer, gleich wie viele Einträge gerade darin stehen.
  await menu.evaluate((el) => { el.style.maxHeight = "120px"; });
  await menu.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(menuItem(page, "Move to Trash")).toBeInViewport();
  await menuItem(page, "Move to Trash").click();
  await expect(row(page, "Offer 2026.pdf")).toHaveCount(0);
});

test("Drive: alles ohne Maus – Ordner anlegen, verschieben, Stern, Suche, Papierkorb, Dateiansicht", async ({ page }) => {
  await open(page);
  await upload(page, "pdf", "txt", "png");
  await expect(page.getByTestId("drive-count")).toHaveText("3 items");
  const focused = () => page.evaluate(() => document.activeElement?.closest("[data-drive-row]")?.getAttribute("data-name") ?? "");

  // ⇧N legt einen Ordner an (N lädt hoch); j beginnt ohne Klick bei der ersten Zeile
  await page.keyboard.press("Shift+N");
  await expect(page.getByTestId("drive-name")).toBeVisible();
  await page.keyboard.type("Papers");
  await page.keyboard.press("Enter");
  await expect(row(page, "Papers")).toBeVisible();
  await expect(page.getByTestId("drive-name")).toHaveCount(0);
  await page.keyboard.press("j");
  await expect.poll(focused).toBe("Papers");
  await page.keyboard.press("ArrowDown");
  await expect.poll(focused).toBe("logo.png");

  // m verschiebt über das Menü, nur mit Pfeilen und Enter
  await page.keyboard.press("m");
  await expect(page.getByRole("menuitem", { name: "Papers" })).toBeVisible();
  await page.keyboard.type("Pap");
  await page.keyboard.press("Enter");
  await expect(row(page, "logo.png")).toHaveCount(0);
  await expect(page.getByTestId("drive-count")).toHaveText("3 items");

  // Audit A-R7: der Fokus geht auf die Zeile, die an die Stelle der verschobenen rückt
  await expect.poll(focused).toBe("notes.txt");
  // b setzt den Stern, 3 zeigt Starred, 1 führt zurück
  await page.keyboard.press("b");
  await page.keyboard.press("3");
  await expect(row(page, "notes.txt")).toBeVisible();
  await expect(page.getByTestId("drive-count")).toHaveText("1 item");
  await page.keyboard.press("1");
  await expect(page.getByTestId("drive-count")).toHaveText("3 items");

  // f sucht, ↓ geht in die Liste, Enter öffnet, Esc führt zurück
  await page.keyboard.press("/");
  await expect(page.getByLabel("Search Drive")).toBeFocused();
  await page.keyboard.type("notes");
  await expect(page.getByTestId("drive-count")).toHaveText("1 item");
  await page.keyboard.press("ArrowDown");
  await expect.poll(focused).toBe("notes.txt");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("drive-text")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drive-rows")).toBeVisible();
  // Durchsicht 25.12.2026: die Suche steht nach dem Zurück noch da; leeren zeigt wieder alles
  await expect(page.getByRole("searchbox", { name: "Search Drive" })).toHaveValue("notes");
  await page.getByRole("searchbox", { name: "Search Drive" }).fill("");
  await page.getByRole("searchbox", { name: "Search Drive" }).blur();
  await expect(page.getByTestId("drive-count")).toHaveText("3 items");

  // Enter öffnet den Ordner, Esc geht eine Ebene hinauf
  await page.keyboard.press("j");
  await expect.poll(focused).toBe("Papers");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("drive-path")).toContainText("Papers");
  await expect(row(page, "logo.png")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drive-path")).toHaveCount(0);

  // e legt in den Papierkorb, 4 zeigt ihn, r stellt wieder her
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect.poll(focused).toBe("notes.txt");
  await page.keyboard.press("Backspace");
  await expect(row(page, "notes.txt")).toHaveCount(0);
  await page.keyboard.press("4");
  await expect(row(page, "notes.txt")).toBeVisible();
  await page.keyboard.press("j");
  await page.keyboard.press("r");
  await expect(row(page, "notes.txt")).toHaveCount(0);
  await page.keyboard.press("1");
  await expect(row(page, "notes.txt")).toBeVisible();

  // Dateiansicht: → nächste Datei, . öffnet das Menü, Esc schließt erst das Menü, dann die Datei
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("l");
  await expect(page.getByTestId("drive-text")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("drive-file").getByRole("heading", { name: "Offer 2026.pdf" })).toBeFocused();
  await expect(page.getByTestId("drive-pdf")).toBeVisible();
  await page.keyboard.press(".");
  await expect(page.getByRole("menuitem", { name: "Rename…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Rename…" })).toHaveCount(0);
  await expect(page.getByTestId("drive-pdf")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drive-rows")).toBeVisible();
});

// „KI überall“ (Elijá, 11.12.2026): Chat und Agenten sehen das Drive und lesen den Inhalt – auch den Text im PDF.
test("Agenten lesen und schreiben im Drive: Liste, Text und PDF-Seiten lesen, Ordner und Markdown anlegen, verschieben", async ({ page }) => {
  await open(page);
  await upload(page, "pdf", "txt", "png");
  await expect.poll(() => names(page)).toEqual(["logo.png", "notes.txt", "Offer 2026.pdf"]);
  await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+j`);
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await expect(page.getByTestId("chat-context-chip")).toHaveAccessibleName("Drive");
  const call = (name: string, input: Record<string, unknown>) => page.evaluate(async ([n, i]) => {
    type Host = { call(name: string, input: unknown): Promise<{ text: string; isError: boolean }> };
    // Alle Werkzeuge des Chats: die der Werkzeug-Schicht (Store-Worker) und die der App (drive_read, drive_write_text).
    const c = (globalThis as unknown as { __basedChat: { controller: { toolHost(): Host; catalog?: Promise<unknown> } } }).__basedChat.controller;
    const h = c.toolHost();
    await c.catalog; // die Werkzeugliste des Store-Workers kommt nach
    return h.call(n as string, i);
  }, [name, input] as const);

  const list = await call("drive_list", {});
  expect(list.isError, list.text).toBe(false);
  expect(list.text).toContain("Offer 2026.pdf (id: ");
  const id = (file: string) => new RegExp(`- ${file.replace(".", "\\.")} \\(id: ([^)]+)\\)`).exec(list.text)![1]!;

  const pdfText = await call("drive_read", { id: id("Offer 2026.pdf") });
  expect(pdfText.text).toContain("# Offer 2026.pdf (PDF, 2 pages)");
  expect(pdfText.text).toContain("## Page 1\n\nFirst page of the offer");
  expect(pdfText.text).toContain("## Page 2\n\nSecond page");
  expect((await call("drive_read", { id: id("Offer 2026.pdf"), from_page: 2 })).text).not.toContain("First page");

  expect((await call("drive_read", { id: id("notes.txt") })).text).toBe("# notes.txt\n\nRemember the milk.\nSecond line.");
  expect((await call("drive_read", { id: id("logo.png") })).text).toContain("can't be read as text: it is an image.");
  expect((await call("drive_list", { query: "offer" })).text).toContain("Offer 2026.pdf");

  // schreiben: Ordner, Markdown-Datei, verschieben – und die Liste im Drive zeigt es
  const folder = /\(id: ([^)]+)\)/.exec((await call("drive_create_folder", { name: "Summaries" })).text)![1]!;
  const made = await call("drive_write_text", { name: "Offer summary.md", folder, content: "# Offer\n\nTwo pages." });
  expect(made.text).toContain("Created “Offer summary.md”");
  const md = /\(id: ([^)]+)\)/.exec(made.text)![1]!;
  expect((await call("drive_read", { id: md })).text).toBe("# Offer summary.md\n\n# Offer\n\nTwo pages.");
  expect((await call("drive_move", { ids: [id("notes.txt")], folder })).text).toBe("Moved “notes.txt” to “Summaries”.");
  await expect.poll(() => names(page)).toEqual(["Summaries", "logo.png", "Offer 2026.pdf"]);
});

test("Drive: eigene Leiste mit Ansichten und Ordnern statt des Seitenbaums", async ({ page }) => {
  await open(page);
  const area = page.getByTestId("area-sidebar");
  await expect(area).toBeVisible();
  await expect(area).toHaveAttribute("aria-label", "Drive");
  await expect(page.getByTestId("drive-nav-drive")).toHaveAttribute("aria-current", "page");
  // Ohne Ordner kein leerer Abschnitt; ⇧N und das Menü legen den ersten an
  await expect(area).not.toContainText("Folders");
  // M228: Pfeile wandern in der Leiste, solange der Fokus dort steht, und springen nicht in die Liste
  await page.getByTestId("drive-nav-drive").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => area.evaluate((el) => el.contains(document.activeElement))).toBe(true);

  // Der erste Ordner kommt aus dem Menü, danach steht ein Plus in der Leiste
  await areaMore(page, /^New folder/);
  await page.keyboard.type("Papers");
  await page.keyboard.press("Enter");
  const papers = area.getByRole("button", { name: /^Papers/ });
  await expect(papers).toBeVisible();
  await expect(page.getByTestId("drive-nav-new-folder")).toBeVisible();
  await papers.click();
  await expect(page.getByTestId("drive-path")).toContainText("Papers");
  await expect(papers).toHaveAttribute("aria-current", "page");
  await upload(page, "txt");

  // Ansichten: in der Dateiansicht bleibt der Ordner markiert
  await row(page, "notes.txt").locator("a.drive-open").focus();
  await page.keyboard.press("b");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("drive-text")).toBeVisible();
  await expect(papers).toHaveAttribute("aria-current", "page");
  await page.getByTestId("drive-nav-starred").click();
  await expect(page.getByTestId("drive-nav-starred")).toHaveAttribute("aria-current", "page");
  await expect(row(page, "notes.txt")).toBeVisible();
  await row(page, "notes.txt").locator("a.drive-open").focus();
  await page.keyboard.press("Backspace");
  await page.getByTestId("drive-nav-trash").click();
  await expect(row(page, "notes.txt")).toBeVisible();
  if (process.env.BASED_SCREENSHOTS) {
    await page.mouse.move(700, 500);
    await page.waitForTimeout(200);
    await page.screenshot({ path: "test-results/screens/web-drive-sidebar-light.png" });
  }
});

test("Drive: Suche im Inhalt findet Text in PDFs mit Seite und öffnet dort", async ({ page }) => {
  await open(page);
  await upload(page, "pdf", "txt", "png");
  await expect(page.getByTestId("drive-count")).toHaveText("3 items");
  await page.keyboard.press("/");
  await page.keyboard.type("second");
  const hits = page.getByTestId("drive-content");
  await expect(page.getByTestId("drive-content-count")).toHaveText("2 matches in 2 documents");
  const pdfHit = hits.locator('[data-drive-hit][data-name="Offer 2026.pdf"]');
  await expect(pdfHit).toHaveAttribute("data-page", "2");
  await expect(pdfHit).toContainText("Page 2");
  await expect(pdfHit.locator("mark")).toHaveText("Second");
  await expect(hits.locator('[data-drive-hit][data-name="notes.txt"] mark')).toHaveText("Second");
  // M215: der Kopf zählt auch Treffer im Inhalt, sonst stünde dort „0 items“
  await expect(page.getByTestId("drive-count")).toHaveText("2 documents by content");
  // ↓ aus der Suche, j bis zum Treffer, Enter öffnet das PDF auf Seite 2
  await page.keyboard.press("ArrowDown");
  for (let i = 0; i < 4; i++) {
    if (await pdfHit.locator("a.drive-open").evaluate((a) => a === document.activeElement)) break;
    await page.keyboard.press("j");
  }
  await expect(pdfHit.locator("a.drive-open")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/@2$/);
  await expect(page.getByTestId("drive-pdf")).toHaveAttribute("data-state", "ready");
  await expect(page.getByTestId("drive-pdf-page")).toContainText("2");
});

test("Drive retries an initial read failure with the keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => {
    const { client } = (globalThis as unknown as { __based: { client: { driveSnapshot(): Promise<unknown> } } }).__based;
    const read = client.driveSnapshot.bind(client);
    client.driveSnapshot = async () => {
      client.driveSnapshot = read;
      throw new Error("offline");
    };
    location.hash = "drive";
  });
  const alert = page.getByRole("alert").filter({ hasText: "Could not load Drive" });
  await alert.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(page.getByTestId("drive-empty")).toBeVisible();
});

test("viele Dateien: Rollen und Tasten erreichen jede Zeile, ohne dass alle im DOM stehen", async ({ page }) => {
  // 13 Rollschritte, jeder mit Warten auf seine Wirkung: in WebKit braucht das je nach CI-Maschine 18 bis 29 s.
  test.setTimeout(90_000);
  // Erst die Dateien anlegen, dann die fertige Liste öffnen. Die 400 Zwischenstände müssen nicht gezeichnet werden.
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: { drive(a: unknown): Promise<unknown>; settled(): Promise<void> } } }).__based.client;
    await Promise.all(Array.from({ length: 400 }, (_, i) => c.drive({ op: "addFile", asset: { id: (i + 1).toString(16).padStart(64, "0"), name: `Scan ${String(i).padStart(3, "0")}.zip`, size: 1000 + i, mime: "application/zip" } })));
    await c.settled();
    location.hash = "drive";
  });
  await expect(page.getByTestId("drive-count")).toContainText("400");
  await expect(row(page, "Scan 000.zip")).toBeVisible();
  expect(await page.locator("[data-drive-row]").count()).toBeLessThan(100);

  // Höhe und Lage stimmen auf jeder Höhe: im Fenster steht immer eine Zeile neben der anderen, und jeder Schritt rollt
  // genau so weit wie verlangt (springt die Liste zurück, stimmt die Stelle nicht). Auf die Wirkung jedes Schritts
  // warten: page.mouse.wheel wartet in WebKit nicht, bis die Seite das Ereignis verarbeitet hat (BSD-653).
  const rows = page.getByTestId("drive-rows");
  const list = (await rows.boundingBox())!;
  const moved = async () => Math.round(list.y - (await rows.boundingBox())!.y);
  await page.mouse.move(list.x + 200, 500);
  for (let i = 1; i <= 12; i++) {
    await page.mouse.wheel(0, 1300);
    await expect.poll(moved).toBe(1300 * i);
    await expect.poll(() => page.evaluate(() => [200, 400, 600].every((y) => { const r = document.querySelector("[data-testid=drive-rows]")!.getBoundingClientRect(); return y < r.top || y > r.bottom || !!document.elementFromPoint(r.left + 200, y)?.closest("[data-drive-row]"); }))).toBe(true);
  }
  await page.mouse.wheel(0, 4000);
  await expect(row(page, "Scan 399.zip")).toBeInViewport();

  await row(page, "Scan 399.zip").locator("a.drive-open").focus();
  await page.keyboard.press("Home");
  await expect(row(page, "Scan 000.zip").locator("a.drive-open")).toBeFocused();
  await expect(row(page, "Scan 000.zip")).toBeInViewport();
  await page.keyboard.press("End");
  await expect(row(page, "Scan 399.zip").locator("a.drive-open")).toBeFocused();
  await expect(row(page, "Scan 399.zip")).toBeInViewport();
});

test("PDF: genau passende Breite, schnelles Zoomen und eine Seite, die scheitert (E9-011, 022, 023)", async ({ page, browserName }) => {
  await page.addInitScript(() => {
    // Lässt sich von außen scharf stellen: dann scheitert das Zeichnen genau einmal.
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
      const w = window as unknown as { failOnce?: boolean };
      if (w.failOnce && this.width > 300) { w.failOnce = false; throw new Error("no canvas"); }
      return (real as (...x: unknown[]) => unknown).apply(this, a);
    } as typeof real;
  });
  await open(page);
  await upload(page, "pdf");
  const openFile = () => row(page, "Offer 2026.pdf").locator("a.drive-open").click();
  const zoom = page.getByTestId("drive-pdf-zoom"), first = page.locator('.drive-pdf [data-page="1"]');
  await openFile();
  await expect(first.locator(".textLayer")).toContainText("First page of the offer", { timeout: 20_000 });
  // Das Fenster so breit, dass die Seite bei 100 % genau passt; dann neu öffnen.
  const wide = (await first.boundingBox())!.width;
  await page.setViewportSize({ width: 1280 - Math.round(wide - 612), height: 820 });
  await expect(zoom).toHaveText("100%");
  await page.getByTestId("drive-file-back").click();
  await openFile();
  await expect(zoom).toHaveText("100%");
  await expect(first.locator(".textLayer")).toContainText("First page of the offer", { timeout: 20_000 });

  await page.evaluate(() => {
    const press = (id: string) => document.querySelector<HTMLElement>(`[data-testid=${id}]`)!.click();
    press("drive-pdf-zoom-in");
    return new Promise<void>((done) => requestAnimationFrame(() => { press("drive-pdf-zoom-out"); done(); }));
  });
  await expect(zoom).toHaveText("100%");
  await expect(first.locator(".textLayer")).toContainText("First page of the offer");

  await page.evaluate(() => { (window as unknown as { failOnce: boolean }).failOnce = true; });
  await page.getByTestId("drive-pdf-zoom-in").click();
  const broken = first.getByRole("alert");
  await expect(broken).toContainText("Page 1 couldn't be displayed.");
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: "test-results/screens/web-drive-pdf-broken.png" });
  await broken.getByRole("button", { name: "Try again" }).click();
  await expect(broken).toHaveCount(0);
  await expect(first.locator(".textLayer")).toContainText("First page of the offer");
});
