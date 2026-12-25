// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { derivedID } from "@based/core";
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
  const child = await action({ op: "createRun", data: { kind: "subagent", status: "running", external: true, agentID: writer.id, squadID: q.id, title: "Draft", parentID: root.id } });
  const member = page.getByTestId("squad-member");
  await expect(member).toContainText("Lead → Writer");
  await expect(member).toContainText(/Running|Working/);
  await reviewShots(page, "squad-map", theme);
  await action({ op: "updateRun", id: child.id, patch: { status: "done", result: "Ready" } });
  await expect(member).toContainText("Done");
  await action({ op: "createRun", data: {
    kind: "request", status: "needsYou", title: "Review draft", squadID: q.id, agentID: writer.id,
    approval: { name: "create_page", callID: "request", arguments: { title: "Draft copy" } },
  } });
  const approval = member.getByRole("region", { name: "Approval needed" });
  await expect(approval).toContainText("Draft copy");
  // Dieselben Wörter wie überall: „Allow“ und „Deny“ (Abnahme 22. 12. 2026, vorher „Allow once“).
  await expect(approval.getByRole("button", { name: /^Allow( A)?$/ })).toBeVisible();
  await approval.getByRole("button", { name: /^Deny/ }).press("d");
  await expect(approval).toHaveCount(0);
  await member.getByRole("button", { name: /^Writer:/ }).press("Enter");
  // Ein Lauf öffnet als seine Seite in der Datenbank „Runs“ (runRowID in packages/brain/src/agents/runRows.ts)
  await expect(page).toHaveURL(new RegExp(`#page-${derivedID("run-row", child.id)}$`));
  await expect(page.getByTestId("run-row")).toBeVisible();
});
