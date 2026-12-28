// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { fullShell } from "./full-shell.js";

// Codex-Review F25/F26 (13.12.2026): Home zeigt keine Schein-Auswahl (Agent, Compute, Permission ohne Wirkung), und
// ein gescheitertes Senden behält den Entwurf und sagt, warum.
test("Home-Composer: keine Schein-Pillen; Fehler beim Senden behält den Text", async ({ page }) => {
  // Das Anlegen der Karte scheitert einmal (wie ein voller Speicher): der Client wird gepatcht, bevor die App ihn bindet
  await page.addInitScript(() => {
    let value: unknown;
    Object.defineProperty(globalThis, "__based", {
      configurable: true,
      get: () => value,
      set: (v: { client: { agents: (q: { op: string }) => Promise<unknown> } }) => {
        const c = v.client;
        const real = c.agents.bind(c);
        let failed = false;
        c.agents = (q) => { if (q.op === "createTask" && !failed) { failed = true; return Promise.reject(new Error("Disk full.")); } return real(q); };
        value = v;
      },
    });
  });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const field = page.getByLabel("Tell Based", { exact: true });
  await expect(field).toBeVisible();
  const composer = page.locator(".home-dock .composer");
  await expect(composer.locator(".composer-permission")).toHaveCount(0);
  await field.fill("Book the venue");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("composer-error")).toContainText("Disk full.");
  await expect(field).toHaveValue("Book the venue");
  // zweiter Versuch klappt: das Feld leert sich, der Hinweis verschwindet
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  await expect(page.getByTestId("composer-error")).toHaveCount(0);
});

test("an unsent Home prompt survives reload offline in the same tab", async ({ page }) => {
  await fullShell(page.context());
  await page.goto("/#home");
  const field = page.getByLabel("Tell Based", { exact: true });
  await field.fill("name@ 🌍");
  await page.reload();
  await expect(field).toHaveValue("name@ 🌍");
  await expect(field).toBeEnabled(); // erst wenn der Workspace offen ist, geht das Netz weg
  await page.context().setOffline(true);
  await field.fill("updated offline");
  await page.context().setOffline(false);
  await page.reload();
  await expect(field).toHaveValue("updated offline");
});
