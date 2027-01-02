// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme 22. 12. 2026, Bereich Agenten: die Vorschau unter Agents sagt, warum ein eingereihter Lauf wartet, nennt
// die Freigabe überall „Allow“ und „Deny“ und führt zu der Seite, die ein Lauf geschrieben hat.
import { expect, test, type Page } from "@playwright/test";

type Client = {
  agents: (a: unknown) => Promise<{ id: string }>;
  chatCreate: (title?: string) => Promise<{ id: string }>;
  chatSave: (id: string, base: number, events: unknown[]) => Promise<unknown>;
  getState: () => { outline?: { children: Record<string, string[]> } };
};

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-screen")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

const row = (page: Page, text: string | RegExp) => page.locator(".agents-groups").getByText(text).first();

test("Agents: eingereihter Lauf nennt den Grund, Freigabe heißt Allow und Deny, geschriebene Seite ist verlinkt", async ({ page }) => {
  await open(page);
  const pageID = await page.evaluate(async () => {
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
    const MAIN = "00000000-0000-4000-8000-0000000a6e17";
    const soon = Date.now() / 1000 - 978_307_200 + 1800;
    const far = soon + 1800;
    // Ein laufender Lauf anderswo hält die übrigen eingereiht (ohne Modell scheiterte ein bereiter Lauf sofort).
    const busy = await c.agents({ op: "assign", to: { agentID: MAIN }, task: "Compare three sync engines" });
    await c.agents({ op: "updateRun", id: busy.id, patch: { status: "running", lease: { owner: "elsewhere", until: far } } });
    await c.agents({ op: "createRun", data: {
      kind: "subagent", status: "queued", agentID: MAIN, title: "Summarise the supplier mails", instructions: "Summarise the supplier mails",
      retryAt: soon, autoRetries: 2, result: "HTTP 529: Overloaded (overloaded_error)",
    } });
    await c.agents({ op: "createRun", data: {
      kind: "subagent", status: "needsYou", agentID: MAIN, title: "File the meeting notes", instructions: "File the meeting notes",
      approval: { callID: "c1", name: "create_page", arguments: { title: "Meeting notes" }, input: "{\"title\":\"Meeting notes\"}" },
    } });
    const target = Object.values(c.getState().outline?.children ?? {}).flat()[0]!;
    const chat = await c.chatCreate("Morning briefing");
    await c.chatSave(chat.id, 0, [
      { type: "userMessage", text: "Prepare my morning briefing." },
      { type: "toolUse", id: "t1", name: "create_page", input: { title: "Briefing 22 December" } },
      { type: "toolResult", id: "t1", output: `Created page “Briefing 22 December” (id: ${target})`, isError: false },
      { type: "result", text: "Briefing written.", isError: false },
    ]);
    const done = await c.agents({ op: "createRun", data: { kind: "schedule", status: "queued", agentID: MAIN, title: "Morning briefing", instructions: "Prepare my morning briefing.", dependsOn: [busy.id] } });
    await c.agents({ op: "updateRun", id: done.id, patch: { status: "done", result: "Briefing written.", chatID: chat.id } });
    return target;
  });

  // Wartet auf den nächsten Versuch: Uhrzeit und der Grund des letzten Versuchs
  await row(page, "Summarise the supplier mails").click();
  await expect(page.getByTestId("run-wait")).toHaveText(/^Tries again \d\d:\d\d on its own\. Last attempt: HTTP 529: Overloaded \(overloaded_error\)$/);

  // Freigabe: dieselben Wörter wie auf Home und im Chat
  await row(page, "File the meeting notes").click();
  const approval = page.getByTestId("run-approval");
  await expect(approval.getByRole("button", { name: /^Allow( A)?$/ })).toBeVisible();
  await expect(approval.getByRole("button", { name: /^Deny( D)?$/ })).toBeVisible();
  await expect(approval.getByRole("button", { name: /^No\b/ })).toHaveCount(0);
  await expect(page.getByTestId("run-wait")).toHaveCount(0);

  // Fertiger Lauf: die geschriebene Seite ist einen Klick entfernt
  await row(page, "Morning briefing").click();
  await page.getByRole("button", { name: "Open “Briefing 22 December”" }).click();
  await expect(page).toHaveURL(new RegExp(`#page-${pageID}`, "i"));
});

test("Agents: „Failed“ steht auch hinter einem langen Titel ganz da, gekürzt wird der Titel", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
    for (const title of ["Ask the neighbours", "Paint the kitchen shelf before the weekend, then look after the garden and the balcony"]) await c.agents({ op: "createRun", data: {
      kind: "subagent", status: "failed", agentID: "00000000-0000-4000-8000-0000000a6e17", title, instructions: title, result: "The model did not answer.",
    } });
  });
  const rows = page.locator(".agents-groups [data-status=failed]");
  await expect(rows).toHaveCount(2);
  for (const width of [1280, 1000]) {
    await page.setViewportSize({ width, height: 820 });
    const cut = await rows.evaluateAll((all) => all.map((el) => {
      const word = el.querySelector(".based-row-desc")!, w = word.getBoundingClientRect(), line = el.querySelector(".based-fit")!.getBoundingClientRect();
      return { text: word.textContent, shown: getComputedStyle(word).visibility, whole: word.scrollWidth <= word.clientWidth && w.right <= line.right + 1 && w.bottom <= line.bottom + 1 };
    }));
    expect(cut, `${width} px`).toEqual(Array(2).fill({ text: "Failed", shown: "visible", whole: true }));
  }
});
