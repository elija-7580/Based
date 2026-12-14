// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { reviewShots } from "./reviewShots.js";

for (const theme of ["light", "dark"]) test(`Squad handoffs follow live work (${theme})`, async ({ page }) => {
  await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#team-squads");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const action = (query: unknown) => page.evaluate(q =>
    (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<{ id: string }> } } }).__based.client.agents(q), query);
  const lead = await action({ op: "createAgent", input: { name: "Lead" } });
  const writer = await action({ op: "createAgent", input: { name: "Writer" } });
  const q = await action({ op: "createSquad", input: { name: "Launch", leaderID: lead.id, memberIDs: [writer.id] } });
  const root = await action({ op: "createRun", data: { kind: "subagent", status: "done", agentID: lead.id, squadID: q.id, title: "Plan" } });
  const child = await action({ op: "createRun", data: { kind: "subagent", status: "running", agentID: writer.id, squadID: q.id, title: "Draft", parentID: root.id } });
  const member = page.getByTestId("squad-member");
  await expect(member).toContainText("Lead → Writer");
  await expect(member).toContainText(/Running|Working/);
  await reviewShots(page, "squad-map", theme);
  await action({ op: "updateRun", id: child.id, patch: { status: "done", result: "Ready" } });
  await expect(member).toContainText("Done");
  await member.getByRole("button", { name: /^Writer:/ }).press("Enter");
  await expect(page).toHaveURL(new RegExp(child.id));
});
