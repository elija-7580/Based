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

test.beforeEach(async ({ baseURL }) => {
  child = fork("test/github-stack.ts", ["--web", baseURL!], { cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"] });
  stack = await new Promise<Stack>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Stack));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
});
test.afterEach(() => { child?.kill(); });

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
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(stack.server);
  await page.getByLabel("Token").fill(stack.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.keyboard.press("Escape");
}

for (const v of ["wie es ist", "ohne Stylesheet-Wächter"]) test(`Probe GitHub: ${v}`, async ({ page }) => {
  if (v !== "wie es ist") await page.addInitScript(() => Object.defineProperty(navigator, "vendor", { get: () => "" }));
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
  const t0 = Date.now();
  await page.goto("/#tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker.getByRole("row").filter({ hasText: "#1 Gallery does not load" })).toBeVisible({ timeout: 20_000 });
  const seen = Date.now() - t0;
  console.log(`PROBE gh ${v}: Zeile nach ${seen} ms; Aufgaben ` + await based(page, async (c) => { const t = performance.now(), out: string[] = []; let was = ""; while (performance.now() - t < 5000) { const p = c.getState().agents?.projects.find((x) => x.name === "site"); const n = p ? ((await c.agents<{ tasks: unknown[] } | undefined>({ op: "projectTasks", id: p.id }))?.tasks.length ?? "undef") : "kein Projekt"; if (String(n) !== was) { was = String(n); out.push(Math.round(performance.now() - t) + "ms:" + n); } await new Promise((r) => setTimeout(r, 20)); } return out.join(" "); }));
});
