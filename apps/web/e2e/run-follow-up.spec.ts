// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Lauf-Seite (11.12.2026, Vorbild Orca): einem beendeten Lauf eine Nachfrage geben (neuer Lauf desselben Agenten mit
// früherer Aufgabe und Ergebnis) und einen gescheiterten Lauf mit „Retry“ neu einreihen.
// Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-run-follow-up-<theme>-<breite>.png.

async function seed(page: Page, status: string, result: string) {
  return page.evaluate(async ([s, res]) => {
    type Client = { agents: (a: unknown) => Promise<{ id: string }> };
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
    const MAIN = "00000000-0000-4000-8000-0000000a6e17";
    const r = await c.agents({ op: "createRun", data: { kind: "subagent", status: s, agentID: MAIN, title: "Compare pricing of three competitors", instructions: "Compare pricing of three competitors", result: res } });
    return r.id;
  }, [status, result] as const);
}

for (const theme of ["light", "dark"] as const) {
  test(`Lauf: Nachfrage und Retry (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#team");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.waitForFunction(() => "__basedTasks" in globalThis);

    const done = await seed(page, "done", "A: 10 €\nB: 12 €\nC: 9 €");
    await page.goto(`/#agent-${done}`);
    const box = page.getByTestId("agent-follow-up");
    await expect(box).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    // Notiz an Zeile 2 (Vorbild Orca „Review AI output“): ⌘↵ übernimmt, sie steht unter der Zeile und geht mit hinaus
    await page.getByRole("button", { name: "Add a note on line 2" }).click();
    await page.getByRole("textbox", { name: "Note on line 2" }).fill("B costs 14 € since December");
    await page.getByRole("textbox", { name: "Note on line 2" }).press("ControlOrMeta+Enter");
    await expect(page.getByTestId("result-note")).toHaveText(/B costs 14 € since December/);
    await expect(page.getByTestId("agent-follow-up-notes")).toHaveText("1 note on the result goes along");
    // F schreibt die Nachfrage, Esc im Feld gibt die Tasten der Seite zurück
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("f");
    await expect(box.getByRole("textbox", { name: "Next step" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(box.getByRole("textbox", { name: "Next step" })).not.toBeFocused();
    await expect(page).toHaveURL(new RegExp(done));
    await box.getByRole("textbox", { name: "Next step" }).fill("Now write a short summary for the team");
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `../../docs/design/screens/web-run-follow-up-${theme}-${size.width}.png` });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    }
    await box.getByRole("textbox", { name: "Next step" }).press("ControlOrMeta+Enter");
    // der neue Lauf öffnet sich; ohne Modell scheitert er, sein Auftrag trägt den Zusammenhang
    await expect(page).not.toHaveURL(new RegExp(done));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Now write a short summary for the team");
    const newID = page.url().split("#agent-")[1]!;
    const data = await page.evaluate(async (id) => {
      type Client = { agents: (a: unknown) => Promise<{ id: string; data: { parentID?: string; instructions?: string } }[]> };
      const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
      return (await c.agents({ op: "runs" })).find((r) => r.id === id)!.data;
    }, newID);
    expect(data.parentID).toBe(done);
    expect(data.instructions).toContain("A: 10 €\nB: 12 €\nC: 9 €");
    expect(data.instructions).toContain('1. On "B: 12 €": B costs 14 € since December');

    // gescheitert: Retry reiht ihn wieder ein (ohne Modell scheitert er erneut mit „No model is set up.“)
    const failed = await seed(page, "failed", "The mail account is not connected.");
    await page.goto(`/#agent-${failed}`);
    await expect(page.getByTestId("agent-follow-up")).toContainText("what went wrong");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByTestId("agent-result")).not.toContainText("The mail account is not connected.");
  });
}
