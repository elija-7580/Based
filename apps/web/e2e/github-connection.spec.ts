// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Runde 2, Abschnitt 5 (C4, BSD-678, Kette A4): GitHub in Connections einrichten und die Kette an der
// laufenden App durchspielen – gegen den echten Based-Server mit nachgestelltem GitHub und Testmodell
// (apps/server/test/github-stack.ts). Token eintragen → Repository einem Projekt zuordnen → Issue wird Aufgabe →
// Agent will kommentieren und schließen → Freigabe → GitHub hat beides → außen wieder geöffnet → Pull Request mit
// rotem, dann grünem CI an der Aufgabe → der Mensch kommentiert selbst nach Bestätigung.
// Fotos: GH_SHOTS=<Ordner> (drei Größen, hell und dunkel).
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

interface Stack { server: string; token: string; github: string; githubToken: string; login: string }
let child: ChildProcess | undefined;
let stack: Stack;

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ baseURL }) => {
  child = fork("test/github-stack.ts", ["--web", baseURL!], { cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"] });
  stack = await new Promise<Stack>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Stack));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
});
test.afterAll(() => { child?.kill(); });

type Snapshot = Record<string, { issues: { number: number; title: string; state: string; labels: string[]; comments: { user: string; body: string }[] }[]; pulls: { number: number; state: string }[] }>;
const outside = async <T = unknown>(page: Page, op: string, ...args: unknown[]) => ((await (await page.request.post(stack.github + "/_control", { data: { op, args } })).json()) as { result: T }).result;
const github = async (page: Page) => (await (await page.request.post(stack.github + "/_control", { data: { op: "state", args: [] } })).json()) as Snapshot;
type Client = { agents<T>(q: unknown): Promise<T>; getState(): { agents?: { projects: { id: string; name: string }[]; runs: { id: string; data: { status: string; taskRowID?: string } }[] } } };
const based = <T,>(page: Page, f: (c: Client, arg: string) => Promise<T> | T, arg = "") =>
  page.evaluate(([code, a]) => (new Function("c", "arg", `return (${code})(c, arg)`) as (c: unknown, arg: string) => Promise<T>)((globalThis as unknown as { __based: { client: unknown } }).__based.client, a!), [f.toString(), arg] as const);

async function shots(page: Page, name: string) {
  const dir = process.env.GH_SHOTS;
  if (!dir) return;
  const before = page.viewportSize()!;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${dir}/r2-gh-${name}-${colorScheme}-${width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(before);
}

async function connectServer(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(stack.server);
  await page.getByLabel("Token").fill(stack.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.keyboard.press("Escape");
}

test("GitHub in Connections einrichten und die Kette Issue → Aufgabe → Agent → Freigabe → GitHub durchspielen", async ({ page }) => {
  test.setTimeout(240_000);
  await connectServer(page);

  // 1 · Connections: Angebot, falsches Token, richtiges Token, Repository → neues Projekt, Schreiben erlauben
  await page.goto("/#connections");
  await page.getByRole("searchbox", { name: "Search connections" }).fill("GitHub issues");
  const offer = page.getByTestId("connection-offer").filter({ hasText: "GitHub issues and pull requests" });
  await expect(offer).toBeVisible({ timeout: 15_000 });
  await offer.getByRole("button", { name: /^Connect/ }).click();
  const dialog = page.getByTestId("connection-dialog");
  const tokenField = dialog.getByLabel("Access token");
  await expect(tokenField).toBeVisible();
  await shots(page, "connect-token");
  await tokenField.fill("github_pat_wrong_0123456789abcdef");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("GitHub rejected this token");
  await shots(page, "connect-token-rejected");
  await tokenField.fill(stack.githubToken);
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog.getByTestId("github-login")).toContainText("@" + stack.login);
  const repo = dialog.getByTestId("github-repo").filter({ hasText: "studio/site" });
  await repo.getByRole("button", { name: /Project/ }).click();
  await page.getByRole("menuitem", { name: /New project/ }).click();
  await repo.getByRole("checkbox", { name: /Allow changes/ }).check();
  await shots(page, "connect-repositories");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByTestId("github-saved")).toBeVisible();
  await expect(dialog.getByTestId("github-webhook-url")).toHaveText("https://based.example.test/github/v1/webhook");
  const secret = await dialog.getByTestId("github-webhook-secret").innerText();
  expect(secret).toMatch(/^[a-f0-9]{64}$/);
  await shots(page, "connect-webhook");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search connections" }).fill("");
  const row = page.getByTestId("connection").filter({ hasText: "studio/site" });
  await expect(row).toHaveAttribute("data-state", "connected");
  await expect(row).toContainText("@" + stack.login);
  // Das Token steht nirgends in der App: nicht im DOM, nicht im Speicher des Browsers.
  expect(await page.evaluate((t) => document.documentElement.outerHTML.includes(t) || JSON.stringify({ ...localStorage }).includes(t), stack.githubToken)).toBe(false);
  await shots(page, "connections-row");

  // „Als GitHub“: der Webhook zeigt auf diesen Server (im Test direkt, ohne öffentliches Tor)
  await outside(page, "hook", { url: stack.server + "/github/v1/webhook", secret });

  // 2 · Issue entsteht auf GitHub → Zeile im Tracker
  await outside(page, "openIssue", "studio/site", "Gallery does not load", "Steps: open /gallery.", ["bug", "ui"]);
  const tracker = page.getByTestId("tasks-tracker");
  const openProjectBacklog = async () => {
    await page.goto("/#tasks");
    await expect(tracker).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("tasks-count")).toContainText("Personal", { timeout: 20_000 });
    await expect(tracker.getByRole("row").filter({ hasText: "#1 Gallery does not load" })).toHaveCount(0);
    await page.locator("[data-area-more] button").click();
    await page.getByRole("menuitem", { name: /^Include all GitHub issues/ }).click();
    await expect(page.getByTestId("tasks-count")).toContainText("All tasks");
  };
  await openProjectBacklog();
  await expect(tracker.getByRole("row").filter({ hasText: "#1 Gallery does not load" })).toBeVisible({ timeout: 20_000 });
  const rowID = await based(page, async (c) => {
    const project = c.getState().agents!.projects.find((p) => p.name === "site")!;
    return (await c.agents<{ tasks: { id: string }[] }>({ op: "projectTasks", id: project.id })).tasks[0]!.id;
  });
  await page.goto("/#page-" + rowID);
  const panel = page.getByTestId("task-github");
  await expect(panel.getByTestId("task-github-issue")).toHaveText("studio/site #1");
  await expect(panel.getByTestId("task-github-issue")).toHaveAttribute("href", "https://github.com/studio/site/issues/1");
  await expect(panel.getByTestId("task-github-state")).toHaveCount(0); // offen ist der Normalfall
  await expect(panel.getByTestId("task-github-labels")).toContainText("bug");
  await expect(panel.getByRole("button", { name: "Plan a response" })).toBeVisible(); // still in Tasks, der Plan beginnt hier (28.12.2026)
  if (process.env.BASED_SCREENSHOTS === "1") for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/screens/web-task-github-plan-${colorScheme}.png` });
  }

  // 3 · einem Agenten zugewiesen (Erwähnung im Kommentar) → der Lauf am Server will kommentieren → Freigabe
  await based(page, (c) => c.agents({ op: "createAgent", input: { name: "Triage", role: "Answers issues" } }));
  await based(page, (c, id) => c.agents({ op: "taskComment", rowID: id, body: "@Triage answer the reporter and close this issue" }), rowID);
  const runID = await based(page, (c, id) => c.getState().agents!.runs.find((r) => r.data.taskRowID === id)!.id, rowID);
  await page.goto("/#agent-" + runID);
  const approval = page.getByTestId("run-approval");
  await expect(approval).toContainText("github comment", { timeout: 40_000 });
  expect((await github(page))["studio/site"]!.issues[0]!.comments).toEqual([]);
  await shots(page, "approval-comment");
  await approval.getByRole("button", { name: /^Allow/ }).first().click();
  await expect(approval).toContainText("github close issue", { timeout: 40_000 });
  expect((await github(page))["studio/site"]!.issues[0]).toMatchObject({ state: "open", comments: [{ user: stack.login, body: "Thanks for the report. This is fixed in the next release." }] });
  await approval.getByRole("button", { name: /^Allow/ }).first().click();
  await expect.poll(async () => (await github(page))["studio/site"]!.issues[0]!.state, { timeout: 40_000 }).toBe("closed");

  // 4 · die Aufgabe ist erledigt, der Kommentar steht im Verlauf; außen wieder geöffnet → Aufgabe offen
  await page.goto("/#page-" + rowID);
  await expect(panel.getByTestId("task-github-state")).toHaveText("Closed", { timeout: 20_000 });
  await expect(page.getByTestId("task-activity")).toContainText(stack.login + " on GitHub");
  await outside(page, "setIssueState", "studio/site", 1, "open");
  await expect(panel.getByTestId("task-github-state")).toHaveCount(0, { timeout: 20_000 });

  // 5 · Pull Request mit rotem, dann grünem CI
  const sha = "b".repeat(40);
  await outside(page, "setCheck", "studio/site", sha, "build", "failure");
  await outside(page, "openPull", "studio/site", "Fix the gallery", "Fixes #1", sha);
  const pulls = panel.getByTestId("task-github-pulls");
  await expect(pulls).toContainText("#2 open · checks failing", { timeout: 20_000 });
  await expect(pulls.getByRole("link", { name: "Fix the gallery" })).toHaveAttribute("href", "https://github.com/studio/site/pull/2");
  await panel.scrollIntoViewIfNeeded();
  await shots(page, "task-pr-failing");
  await outside(page, "setCheck", "studio/site", sha, "build", "success");
  await expect(pulls).toContainText("#2 open · checks passing", { timeout: 20_000 });
  await panel.scrollIntoViewIfNeeded();
  await shots(page, "task-pr-passing");
  // dieselbe Angabe steht als Feld an der Zeile im Tracker
  await openProjectBacklog();
  await expect(tracker.getByRole("row").filter({ hasText: "#1 Gallery does not load" })).toContainText("#2 open · checks passing", { timeout: 20_000 });
  await shots(page, "tasks-row");

  // 6 · der Mensch kommentiert selbst: erst der Dialog, gesendet wird nur nach „Post to GitHub“
  await page.goto("/#page-" + rowID);
  await panel.getByRole("button", { name: "GitHub actions" }).click();
  await shots(page, "task-actions-menu");
  await page.getByRole("menuitem", { name: /^Comment…/ }).click();
  const comment = page.getByTestId("github-comment-dialog");
  await comment.getByLabel("Comment").fill("We shipped the fix in 2.4.1.");
  await shots(page, "comment-dialog");
  expect((await github(page))["studio/site"]!.issues[0]!.comments).toHaveLength(1);
  await comment.getByRole("button", { name: /^Post to GitHub/ }).click();
  await expect(panel.getByTestId("task-github-note")).toHaveText("Comment posted on GitHub.");
  expect((await github(page))["studio/site"]!.issues[0]!.comments.map((c) => c.body)).toContain("We shipped the fix in 2.4.1.");
  await expect(page.getByTestId("task-activity")).toContainText("We shipped the fix in 2.4.1.", { timeout: 20_000 });
  // Labels setzen
  await panel.getByRole("button", { name: "GitHub actions" }).click();
  await page.getByRole("menuitem", { name: /^Set labels…/ }).click();
  const labels = page.getByTestId("github-labels-dialog");
  await labels.getByLabel("Labels").fill("bug, shipped");
  await labels.getByRole("button", { name: "Set labels on GitHub" }).click();
  await expect(panel.getByTestId("task-github-labels")).toContainText("shipped", { timeout: 20_000 });
  expect((await github(page))["studio/site"]!.issues[0]!.labels).toEqual(["bug", "shipped"]);
  await panel.scrollIntoViewIfNeeded();
  await shots(page, "task-detail");

  // 7 · trennen: Rückfrage, danach steht das Angebot wieder da
  await page.goto("/#connections");
  await row.getByTestId("connection-menu").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Disconnect" }).click();
  await shots(page, "disconnect-confirm");
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(row).toHaveCount(0);
});
