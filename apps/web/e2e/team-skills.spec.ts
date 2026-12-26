// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Skills als eigener Ort (Elijá 26.12.2026). Mit eigenem Profil, weil WebKit den Workspace sonst nur im
// Speicher hält und nach dem Neuladen leer anfängt.
import { expect } from "@playwright/test";
import { ready, test } from "./replay/fixture.js";

const SKILL = "---\nname: tidy-notes\ndescription: Tidy up meeting notes\n---\n\n# Tidy notes\n\nSort by topic.\n";

test("Skills: importieren, ausschalten, öffnen", async ({ page }) => {
  await ready(page, "team-skills");
  await expect(page.getByTestId("team-skills-empty")).toBeVisible();
  await page.getByTestId("team-skill-import").setInputFiles({ name: "SKILL.md", mimeType: "text/markdown", buffer: Buffer.from(SKILL) });
  const row = page.getByTestId("team-skills").getByRole("listitem", { name: "tidy-notes" });
  await expect(row).toContainText("Tidy up meeting notes");
  await row.hover();
  await row.getByRole("button", { name: "Turn off tidy-notes" }).click();
  await expect(row).toContainText("Off");
  await page.waitForTimeout(600); // wie in editor-parity: erst schreiben lassen, dann neu laden
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
  await expect(row).toContainText("Off");
  await row.hover();
  await row.getByRole("button", { name: "Open tidy-notes" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("tidy-notes");
});
