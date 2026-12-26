// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Codex-Review F04–F07 (13.12.2026): Links auf Agenten, Squads und Routinen öffnen genau dieses Ding (Reiter, Zeile
// sichtbar, Fokus, markiert); Routinen sind über ⌘K zu finden.
type Client = { agents: (q: unknown) => Promise<unknown> };
const agents = <T,>(page: Page, q: unknown) =>
  page.evaluate((query) => (globalThis as unknown as { __based: { client: Client } }).__based.client.agents(query), q) as Promise<T>;
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

test("Links auf Agent, Squad und Routine wählen genau dieses Ding", async ({ page }) => {
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const writer = await agents<{ id: string }>(page, { op: "createAgent", input: { name: "Writer" } });
  const squad = await agents<{ id: string }>(page, { op: "createSquad", input: { name: "Launch crew", leaderID: writer.id, memberIDs: [writer.id] } });
  const routine = await agents<{ id: string }>(page, { op: "createSchedule", name: "Morning digest", when: "daily 08:00", prompt: "Summarise the inbox" });

  await go(page, `#team-squads/${encodeURIComponent(squad.id)}`);
  const squadRow = page.getByTestId("team-squads").locator(`[data-item="${squad.id}"]`);
  await expect(squadRow).toBeFocused();
  await expect(squadRow).toHaveAttribute("data-target", "");

  await go(page, `#team-agents/${encodeURIComponent(writer.id)}`);
  await expect(page.getByTestId("team-agents").locator(`[data-item="${writer.id}"]`)).toBeFocused();

  await go(page, `#team-routines/${encodeURIComponent(routine.id)}`);
  await expect(page.getByTestId("team-routines").locator(`[data-item="${routine.id}"]`)).toBeFocused();
  // Codex-Review F12: die Fußzeile nennt die Tasten der Routinen, nicht „assign task“
  const keys = page.getByTestId("team-keys");
  await expect(keys).toContainText("run now");
  await expect(keys).toContainText("pause or resume");
  await expect(keys).not.toContainText("assign task");
  await expect(keys).toContainText("1–9");
});
