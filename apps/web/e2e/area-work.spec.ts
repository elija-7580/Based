// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMore } from "./area-more.js";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

async function open(page: Page, hash: string) {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

test("Mail zeigt nur die Tasten des aktuellen Schritts und öffnet nach E die nächste Nachricht", async ({ page }) => {
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("based.showAreaKeys", "true"); });
  await page.addInitScript(installMailFake, { accounts: 2 as const });
  await open(page, "mail");
  const list = page.getByTestId("mail-keys").filter({ hasText: "archive" });
  const reader = page.getByTestId("mail-keys").filter({ hasText: "back" });
  await expect(list).toBeVisible();
  await expect(reader).toHaveCount(0);
  const next = await page.getByTestId("mail-row").nth(1).locator(".mail-row-subject").innerText();
  await page.getByTestId("mail-row").first().click();
  await expect(reader).toContainText("back");
  await expect(reader).not.toContainText("open");
  await expect(list).toHaveCount(0);
  await expect(page).toHaveURL(/#mail\//);
  const before = page.url();
  await page.keyboard.press("e");
  await expect(page).not.toHaveURL(before);
  await expect(page.getByTestId("mail-reader")).toContainText(next);
  const feedback = page.getByTestId("mail-toast");
  await expect(feedback).toBeVisible();
  const toast = (await feedback.boundingBox())!;
  expect(toast.y + toast.height).toBeLessThan((await reader.boundingBox())!.y);
  expect(toast.x + toast.width).toBeLessThan((await page.getByTestId("mail-reader").boundingBox())!.x);
  const side = (await page.locator(".sidebar .tree:visible").first().boundingBox())!;
  expect(side.y + side.height).toBeLessThanOrEqual(toast.y);
  await page.keyboard.press("Escape");
  await expect(list).toBeVisible();
  await expect(reader).toHaveCount(0);
});

// Seit 22.12.2026 (v13) steht der Status als Kreis vor dem Namen; die Zuständigkeit folgt direkt auf den Namen.
test("Zuständigkeit unmittelbar nach Status, ohne Schieben", async ({ page }) => {
  await open(page, "tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await tracker.getByRole("button", { name: "New", exact: true }).last().click();
  await page.waitForFunction(() => document.activeElement?.matches("input, textarea, [contenteditable=true]"));
  await page.keyboard.type("Budget");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  const cells = tracker.getByRole("row").filter({ hasText: "Budget" }).getByRole("gridcell");
  await expect(cells.nth(1).getByRole("button", { name: "Status: Not started" })).toBeVisible();
  const owner = tracker.getByRole("columnheader").filter({ hasText: "Assignee" });
  await expect(owner).toBeInViewport({ ratio: 1 });
  await cells.nth(1).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("person-agent").filter({ hasText: "Main agent" })).toBeVisible();
  await page.keyboard.press("Escape");
  await tracker.getByRole("button", { name: "View settings" }).click();
  const menu = page.getByRole("dialog", { name: "View settings" });
  const name = menu.getByRole("textbox", { name: "View name" });
  await name.fill("Plan");
  await name.press("Tab");
  await expect(tracker.getByRole("columnheader").nth(2)).toContainText("Assignee");
  await menu.getByRole("menuitem", { name: "Properties" }).click();
  await menu.getByRole("button", { name: "Move Assignee down" }).click();
  await page.keyboard.press("Escape");
  const headers = tracker.getByRole("columnheader");
  await expect(headers.nth(2)).toContainText("Priority");
  await expect(headers.nth(3)).toContainText("Assignee");
  await tracker.getByRole("grid").click({ position: { x: 1, y: 1 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(headers.nth(2)).toContainText("Assignee");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(headers.nth(3)).toContainText("Assignee");
  await tracker.getByRole("button", { name: "View settings" }).click();
  await menu.getByRole("menuitem", { name: "Properties" }).click();
  for (let n = 0; n < 2; n++) await menu.getByRole("button", { name: "Move Assignee down" }).click();
  await expect(headers.nth(5)).toContainText("Assignee");
});

test("Eingang erfasst sofort, zeigt den lokalen Beleg und behält das Original", async ({ page }) => {
  await open(page, "notifications");
  await expect(page.getByTestId("notifications-empty")).toBeVisible();
  await page.keyboard.press("q");
  await expect(page.getByLabel("Note or link")).toBeFocused();
  await page.keyboard.type("Wochenplan");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator(".inbox-row[data-kind=capture]")).toContainText("Saved locally");
  await expect(page.getByTestId("notifications-detail")).toContainText("Saved locally");
  await page.getByRole("button", { name: "Open page" }).click();
  await expect(page.getByTestId("notifications-screen")).toBeHidden();
});

test("Agentenzeile nennt das letzte Ergebnis und öffnet Aufgabe und Antwortprüfung über den Lauf", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 2 as const, replyReview: true });
  await open(page, "team");
  await expect(page.getByTestId("team-agents")).toBeVisible();
  const ids = await page.evaluate(async () => {
    const c = (window as unknown as { __based: { client: {
      command(input: object): Promise<string>; agents(input: object): Promise<{ id: string }>;
    } } }).__based.client;
    const from = await c.command({ op: "createPage", title: "Post" });
    const task = await c.command({ op: "linkedTask", from, title: "Angebot beantworten" });
    const run = await c.agents({ op: "createRun", data: {
      kind: "schedule", status: "done", title: "Angebot", model: "claude/auto", result: "Antwort vorbereitet.",
      trigger: { kind: "event", event: "mail.received", mailTriage: true, mailAccountID: "home" }, mailTaskID: task,
    } });
    return { task, run: run.id };
  });
  const row = page.getByTestId("team-agents").getByRole("listitem", { name: "Main agent" });
  await expect(row).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("l");
  await expect(row.getByRole("button")).toHaveAttribute("aria-current", "true");
  const preview = page.getByTestId("agents-preview");
  await page.getByTestId("team-work").getByRole("option", { name: "Angebot" }).click();
  await expect(preview).toContainText("claude/auto");
  await expect(preview.getByTestId("agents-result")).toHaveText("Antwort vorbereitet.");
  await page.keyboard.press("w");
  // der Lauf öffnet sich als seine Seite; Aufgabe und Antwortprüfung stehen im ganzen Protokoll
  await expect(page).toHaveURL(/#page-/);
  await page.getByTestId("run-row").getByRole("button", { name: "Open the full log of this run" }).click();
  await expect(page).toHaveURL(new RegExp("#agentlog-" + ids.run));
  const detail = page.getByTestId("agent-detail");
  await expect(detail.getByRole("button", { name: "Review account replies" })).toBeVisible();
  await areaMore(page, /^Open task/);
  await expect(page).toHaveURL(new RegExp(ids.task));
  await page.goBack();
  await detail.getByRole("button", { name: "Review account replies" }).click();
  const review = page.getByTestId("mail-reply-review");
  await expect(review.getByLabel("Reply to leon@example.org")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __mailFake: { calls: { method: string; args: string[] }[] } })
    .__mailFake.calls.filter(c => c.method === "reviewBatch").at(-1)?.args[0])).toBe("home");
  expect(await page.evaluate(() => (window as unknown as { __mailFake: { calls: { method: string }[] } })
    .__mailFake.calls.some(c => c.method === "sendReviewed"))).toBe(false);
});

test("Mailvorlage setzt nur im neuen Dialog Auftrag und Auslöser", async ({ page }) => {
  await open(page, "team");
  // Im schmalen Fenster fehlt die Spalte des Bereichs: die Reiter stehen über dem Inhalt.
  await page.getByTestId("team-tabs").getByRole("tab", { name: "Routines" }).click();
  await page.getByRole("button", { name: "New routine" }).click();
  const dialog = page.getByTestId("team-routine-form");
  await dialog.getByRole("button", { name: "Prepare mail triage" }).click();
  await expect(dialog.getByLabel("From contains")).toBeVisible();
  await expect(dialog.getByLabel("Subject contains")).toBeVisible();
  await expect(dialog.getByLabel("What to do")).toHaveValue(/^Summarize the email/);
  await expect(dialog).toContainText("read mail, draft replies and add task rows");
  await expect(dialog.getByRole("button", { name: "Prepare mail triage" })).toHaveCount(0);
  const events = dialog.getByRole("checkbox", { name: /Suggest calendar events/ });
  const local = dialog.getByRole("checkbox", { name: /Use Ollama/ });
  await expect(events).not.toBeChecked();
  await expect(local).not.toBeChecked();
  await events.click();
  await local.click();
  const instructions = dialog.getByRole("textbox", { name: /^What to do/ });
  await instructions.fill("Summarise in English.");
  await dialog.getByRole("button", { name: /^Create routine/ }).click();
  const row = page.getByRole("list", { name: "Your routines" }).getByRole("listitem", { name: "Mail triage" });
  await row.getByRole("button", { name: /^Edit/ }).click();
  await expect(events).toBeChecked();
  await expect(local).toBeChecked();
  await expect(instructions).toHaveValue("Summarise in English.");
  await events.click();
  await expect(local).toBeChecked();
  await expect(instructions).toHaveValue("Summarise in English.");
});

async function connect(page: Page) {
  let ready = false;
  await page.context().route("https://home.example/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/providers") ? {
      providers: [{ id: "chatgpt", ready, summary: "Test" }],
      model: ready ? { ready, ref: "chatgpt/auto", source: "plan" } : { ready },
    } : path.endsWith("/pull") ? { records: [], deletions: [], next: 0, more: false }
      : path.endsWith("/push") ? { newer: [], deleted: [], seq: 0 } : path.endsWith("/accounts") ? { accounts: [] } : { seq: 0, oldestSeq: 0 };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  await page.goto("/#prefs-sync");
  await page.getByLabel("Server URL").fill("https://home.example");
  await page.getByLabel("Token", { exact: true }).fill("token-for-test");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-settings-status")).toContainText(/synced/i);
  return () => { ready = true; };
}

test("Chat wechselt ohne Neuladen von Serverhilfe zum Abo und bei Ausfall zurück", async ({ page }) => {
  const login = await connect(page);
  await page.goto("/#home");
  await expect(page.getByTestId("home-empty")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+j");
  const chat = page.getByTestId("chat-panel");
  const button = chat.getByRole("button", { name: /^Model:/ });
  await expect(button).toContainText("No model");
  await button.click();
  await expect(page.getByText("Check sign-in…", { exact: true })).toBeVisible();
  await expect(page.getByText("Set up a model…")).toBeHidden();
  await page.keyboard.press("Escape");
  login();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(button).toContainText("ChatGPT · Standard");
  await button.click();
  await expect(page.getByRole("option", { name: /Server default/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(button).toContainText("Server offline");
  await button.click();
  await chat.getByTestId("chat-model").getByText("Sync & server…", { exact: true }).click();
  await expect(page.getByLabel("Server URL")).toBeVisible();
});

test("Ablage zeigt Fortschritt, prüft den Wiederholungsauftrag und öffnet beide Seiten", async ({ page }) => {
  await connect(page);
  const requests: unknown[] = [];
  await page.route("**/agents/v1/capture-ideas", async route => {
    if (route.request().method() === "POST") requests.push(route.request().postDataJSON());
    await route.fulfill({ json: { ok: true }, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  await open(page, "notifications");
  await expect(page.getByTestId("notifications-empty")).toBeVisible();
  await page.keyboard.press("q");
  await page.getByLabel("Note or link").fill("Skizze");
  await page.keyboard.press("ControlOrMeta+Enter");
  const detail = page.getByTestId("notifications-detail");
  await expect(detail).toContainText("Saved locally");
  const row = page.locator(".inbox-row[data-kind=capture]");
  // Only the receipt is simulated. The original and the destination are real local pages. The worker does not know the
  // simulated state and may send its own list at any time (seen in WebKit), so it is put back after every such update.
  const progress = (state: string, pageID?: string) => page.evaluate(async ({ state, pageID }) => {
    type Receipt = { id: string; updatedAt: number; data: { kind: string; target: { id: string } } };
    const client = (window as unknown as { __based: { client: {
      getState(): { agents: { notifications: Receipt[] } }; set(patch: object): void;
      command(cmd: object): Promise<string>; subscribe(fn: () => void): () => void;
    } } }).__based.client;
    const destination = pageID ?? await client.command({ op: "createPage", title: "Ausarbeitung" });
    const { agents } = client.getState();
    const item = agents.notifications.find(n => n.data.kind === "capture")!;
    const captureIdea = {
      runID: "example-run", pageID: destination, stage: state === "synced" ? state : "transcribed",
      status: state === "synced" ? "waiting" : state, reason: state === "failed" ? "Keine Verbindung. " + "a".repeat(200) : undefined,
    };
    const shared = window as unknown as { receipt?: { captureIdea: object; updatedAt: number } };
    const first = !shared.receipt;
    shared.receipt = { captureIdea, updatedAt: Math.max(item.updatedAt, shared.receipt?.updatedAt ?? 0) + 1 };
    const apply = () => {
      const { agents: now } = client.getState();
      const { captureIdea: idea, updatedAt } = shared.receipt!;
      const at = now.notifications.find(n => n.id === item.id);
      if (!at || (at.data as { captureIdea?: object }).captureIdea === idea) return;
      client.set({ agents: { ...now, notifications: now.notifications.map(n => n === at ? { ...n, updatedAt, data: { ...n.data, captureIdea: idea } } : n) } });
    };
    apply();
    if (first) client.subscribe(apply);
    return { receipt: item.id, original: item.data.target.id, destination };
  }, { state, pageID });
  const ids = await progress("synced");
  // Der Worker kennt diesen erfundenen Stand nicht: Meldet er sich dazwischen, ist er wieder weg und wird noch einmal gesetzt.
  const shows = (state: string, where: Locator, words: string) => expect(async () => {
    await progress(state, ids.destination);
    await expect(where).toContainText(words, { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await shows("synced", row, "Synced");
  await shows("failed", detail, "Transcribed · Filing failed · Keine Verbindung.");
  expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const retry = detail.getByRole("button", { name: "Retry filing" });
  await retry.click();
  await page.keyboard.press("Escape");
  await expect(detail).toBeVisible();
  expect(requests).toEqual([]);
  await retry.click();
  await progress("failed", ids.destination);
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Retry filing" }).click();
  await expect(detail).toContainText("Retry requested.");
  await progress("failed", ids.destination);
  await expect(retry).toBeDisabled();
  await expect(row).toContainText("Failed");
  await detail.getByRole("button", { name: "Back", exact: true }).click();
  await row.click();
  await expect(retry).toBeDisabled();
  expect(requests).toEqual([{ retry: ids.receipt }]);
  await progress("synced", ids.destination);
  await expect(retry).toBeHidden();
  await progress("failed", ids.destination);
  await expect(retry).toBeEnabled();
  expect(requests).toHaveLength(1);
  await progress("filed", ids.destination);
  await expect(row).toContainText("Filed");
  await detail.getByRole("button", { name: "Open original" }).click();
  await expect(page).toHaveURL(new RegExp(ids.original));
  await page.goBack();
  await row.click();
  await progress("filed", ids.destination);
  await detail.getByRole("button", { name: "Open filed idea" }).click();
  await expect(page).toHaveURL(new RegExp(ids.destination));
});

test("Aktualisierung des gewählten Agenten erhält den Fokus auf dem letzten Ergebnis", async ({ page }) => {
  await open(page, "team");
  const row = page.getByTestId("team-agents").getByRole("listitem", { name: "Main agent" });
  await expect(row).toBeVisible();
  const add = (active: boolean) => page.evaluate(async active => {
    const c = (window as unknown as { __based: { client: { agents(cmd: object): Promise<unknown> } } }).__based.client;
    await c.agents({ op: "createRun", data: {
      kind: "subagent", status: active ? "running" : "done", title: active ? "Checking" : "Budget",
      agentID: "00000000-0000-4000-8000-0000000a6e17", model: "chatgpt/auto", external: true,
    } });
  }, active);
  await add(false);
  await row.getByRole("button").click();
  const last = page.getByTestId("team-agent-bar").getByRole("button", { name: /^Last run of Main agent/ });
  await last.focus();
  await add(true);
  await expect(row).toHaveAttribute("data-presence", "working");
  await expect(last).toBeFocused();
});
