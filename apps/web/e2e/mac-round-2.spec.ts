// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";
import { command, ready, test } from "./replay/fixture.js";

// Zweite Runde am 27. 12. 2026: Fehler, die nur bei der Bedienung im Browser zu sehen sind. Nummern wie im Entwicklungslog.

test("M209: „New AI chat“ beginnt einen neuen Chat, statt im letzten weiterzuschreiben", async ({ page }) => {
  await ready(page, "chat");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript([{ type: "text", text: "Noted." }], 0));
  const field = page.getByLabel("Ask Based");
  await field.fill("About the tulips");
  await field.press("Enter");
  await expect(page.getByTestId("assistant-message")).toHaveAttribute("data-done", "");
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  const create = async () => {
    await page.keyboard.press("ControlOrMeta+n");
    await page.getByTestId("new-palette").getByRole("option", { name: "New AI chat" }).click();
  };
  await create();
  await expect(page.getByTestId("user-message")).toHaveCount(0);
  // auch aus einem anderen Bereich
  await page.goBack();
  await ready(page, "tasks");
  await create();
  await expect(page.getByLabel("Ask Based")).toBeVisible();
  await expect(page.getByTestId("user-message")).toHaveCount(0);
});

test("M213, M214: Stifteinstellungen liegen frei; „Find in page“ findet Text auf dem Board", async ({ page }) => {
  await ready(page);
  const id = (await command(page, { op: "createBoard" })) as string;
  await page.goto("/#page-" + id);
  const board = page.getByTestId("board"), box = (await board.boundingBox())!;
  const put = async (dx: number, text: string) => {
    await page.getByTestId("board-tool-note").click();
    await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2);
    await expect(page.getByTestId("board-edit")).toBeFocused();
    await page.keyboard.type(text);
    await page.keyboard.press("Escape");
  };
  await put(-220, "Plant the tulips");
  await put(220, "Water the TULIPS");
  await board.focus();
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("find-bar").getByRole("textbox").fill("tulips");
  await expect(page.getByTestId("find-count")).toHaveText(/1.*2/);
  await expect(board).toHaveAttribute("data-selected", "1");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("find-count")).toHaveText(/2.*2/);
  await expect(page.getByTestId("find-bar").getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");

  // Kein Knopf und keine Leiste liegt auf einer anderen, auch im kleinsten Fenster und mit „Present“ (ein Frame).
  await page.getByTestId("board-tool-frame").click();
  await page.mouse.click(box.x + box.width / 2, box.y + 120);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Present 1 frame as slides" })).toBeVisible();
  await page.getByTestId("board-tool-pen").click();
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => board.evaluate((root) => {
      const parts = [".wb-tools", ".wb-options", ".wb-history", ".wb-zoom", ".wb-minimap"].flatMap((s) => {
        const el = root.querySelector(s)!;
        return getComputedStyle(el).visibility === "hidden" ? [] : [{ s, r: el.getBoundingClientRect() }];
      });
      return parts.flatMap((a, i) => parts.slice(i + 1).filter((b) => a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom).map((b) => `${a.s} ${b.s}`));
    }), `${size.width}`).toEqual([]);
  }
});

test("M217, M218: die Widget-Auswahl passt ins Fenster; nach dem Neuladen zeigt das Dashboard seine Datenbank", async ({ page }) => {
  await ready(page);
  const names = Array.from({ length: 14 }, (_, i) => `Bed ${String(i + 1).padStart(2, "0")}`);
  for (const title of names) await command(page, { op: "createDatabase", title, rows: 3 });
  const home = (await command(page, { op: "createDatabase", title: "Overview", rows: 0 })) as string;
  await page.goto("/#page-" + home);
  await page.getByRole("button", { name: "Add view", exact: true }).click();
  await page.getByTestId("add-view-dashboard").click();
  await page.getByTestId("dashboard").getByRole("button", { name: "Add widget" }).click();
  await page.getByRole("menuitem", { name: "Bed 03" }).click();
  const list = page.getByTestId("add-widget-list");
  await list.scrollIntoViewIfNeeded();
  await expect(list).toBeInViewport({ ratio: 1 });
  await list.click();
  const widget = page.getByTestId("dashboard-widget");
  await expect(widget.locator("[data-row-id]")).toHaveCount(3);
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "local");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("tab", { name: /Dashboard/ }).click();
  await expect(widget.locator("[data-row-id]")).toHaveCount(3);
  await expect(page.getByText("The database of this widget is gone.")).toHaveCount(0);
});

test("M211: in „Scheduled“ schließt Escape nach einer Aktion den Dialog, nicht das Gespräch dahinter", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1, signature: "plain", scheduled: true } as const);
  await page.route(/weeklybrief\.example/, (r) => r.abort());
  await ready(page, "mail");
  await page.getByRole("button", { name: /^Compose/ }).click();
  const draft = page.getByTestId("mail-compose-dialog");
  await draft.getByRole("combobox", { name: "To", exact: true }).fill("ann@example.org");
  await draft.getByLabel("Subject").fill("Weekend plans");
  await draft.getByLabel("Message", { exact: true }).fill("Meet on Saturday?");
  await draft.getByTestId("mail-delivery").getByRole("button").click();
  await page.getByText("Send later", { exact: true }).click();
  await draft.getByRole("button", { name: "Tomorrow at 09:00" }).click();
  await draft.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(draft).toBeHidden();
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  const reading = page.getByTestId("mail-reader");
  await expect(reading).toBeVisible();
  await page.getByRole("button", { name: "Scheduled 1" }).click();
  const dialog = page.getByTestId("mail-scheduled-dialog");
  await dialog.getByRole("button", { name: "Cancel send" }).click();
  await expect(dialog.getByRole("button", { name: "Edit copy" }).first()).toBeVisible();
  await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(reading).toBeVisible();
});

test("M225: solange ein Import läuft, bleibt der Dialog bei „Zurück“ stehen; danach schließt „Zurück“ ihn", async ({ page }) => {
  await ready(page, "tasks");
  await page.evaluate(() => {
    type Run = { commit(p: unknown): Promise<unknown> };
    const c = (globalThis as unknown as { __based: { client: { importRun(): Run } } }).__based.client, start = c.importRun.bind(c);
    c.importRun = () => {
      const run = start(), commit = run.commit.bind(run);
      run.commit = async (p) => { await new Promise<void>((go) => { (globalThis as unknown as { go(): void }).go = go; }); return commit(p); };
      return run;
    };
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Seeds.md", mimeType: "text/markdown", buffer: Buffer.from("# Seeds\n\nTomato") });
  await expect(dialog).toContainText("Adding to your workspace");
  await page.keyboard.press("ControlOrMeta+BracketLeft");
  await page.keyboard.press("ControlOrMeta+BracketLeft");
  await expect(dialog).toContainText("Adding to your workspace");
  await page.waitForFunction(() => "go" in globalThis);
  await page.evaluate(() => (globalThis as unknown as { go(): void }).go());
  await expect(dialog.getByTestId("import-summary")).toContainText("Imported 1 page");
  await page.keyboard.press("ControlOrMeta+BracketLeft");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import…" })).toBeVisible();
});
