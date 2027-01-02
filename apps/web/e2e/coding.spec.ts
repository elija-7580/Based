import { expect, test, type WebSocket as PageSocket } from "@playwright/test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Coding-Agenten (BSD-223): TS-based-server mit --coding-root und einem Fake-ACP-Agenten (--coding-agents),
// Sitzung im Web-Client starten, Prompt, Freigabe in der Inbox erteilen → Datei geändert, Diff in der Konsole.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-coding-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));

let server: ChildProcess;
let dataDir: string;
let root: string;
let serverURL: string;
let home: string;

const j = (o: unknown) => JSON.stringify(o);
/** BSD-251: ein Claude-Code- und ein Codex-Gespräch im (falschen) Home des Servers. */
function writeCliHistory(h: string, cwd: string) {
  mkdirSync(join(h, ".claude", "projects", "-p-web"), { recursive: true });
  writeFileSync(join(h, ".claude", "projects", "-p-web", "abc-1.jsonl"), [
    j({ type: "summary", summary: "Fix the login bug", leafUuid: "x" }),
    j({ type: "user", sessionId: "abc-1", cwd, gitBranch: "main", timestamp: "2026-11-01T10:00:01.000Z", message: { role: "user", content: "Why does login fail?" } }),
    j({ type: "assistant", timestamp: "2026-11-01T10:00:05.000Z", message: { role: "assistant", content: [{ type: "text", text: "Let me look." }, { type: "tool_use", id: "tu1", name: "Read", input: { file_path: `${cwd}/a.txt` } }] } }),
    j({ type: "user", timestamp: "2026-11-01T10:00:06.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: "old" }] }] } }),
    j({ type: "assistant", timestamp: "2026-11-01T10:00:09.000Z", message: { role: "assistant", content: [{ type: "text", text: "The token expired." }] } }),
  ].join("\n"));
  mkdirSync(join(h, ".codex", "sessions", "2026", "11", "02"), { recursive: true });
  writeFileSync(join(h, ".codex", "sessions", "2026", "11", "02", "rollout-2026-11-02T08-00-00-0199-uuid.jsonl"), [
    j({ timestamp: "2026-11-02T08:00:00.000Z", type: "session_meta", payload: { id: "0199-uuid", cwd, timestamp: "2026-11-02T08:00:00.000Z" } }),
    j({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Add a health route with a very long description that has to be shortened in the list because it does not fit" }] } }),
    j({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Done." }] } }),
  ].join("\n"));
}

test.beforeAll(async ({ browserName }) => {
  const serverPort = 20_000 + webPort + 200 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${serverPort}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-coding-"));
  root = realpathSync(mkdtempSync(join(tmpdir(), "based-e2e-code-")));
  writeFileSync(join(root, "a.txt"), "old\n");
  home = mkdtempSync(join(tmpdir(), "based-e2e-home-"));
  writeCliHistory(home, root);
  const agents = join(dataDir, "agents.json");
  writeFileSync(agents, JSON.stringify([{ id: "fake", name: "Fake Agent", command: process.execPath, args: [FAKE] }, { id: "claude", enabled: false }, { id: "codex", enabled: false }, { id: "gemini", enabled: false }, { id: "opencode", enabled: false }, { id: "antigravity", enabled: false }]));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(serverPort), "--host", "127.0.0.1",
    "--public-url", `http://localhost:${webPort}`, "--coding-root", root, "--coding-agents", agents], {
    cwd: serverDir,
    env: { ...process.env, HOME: home, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" },
    stdio: ["ignore", "ignore", "inherit"],
    detached: true,
  });
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(`${serverURL}/health`)).ok) return;
    } catch {
      // startet noch
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("based-server did not start");
});

test.afterAll(async () => {
  // BSD-314: erst warten, bis der Server (und mit ihm die Terminal-Shell) beendet ist – die Shell schreibt beim
  // Beenden noch ihren Verlauf ins Home.
  // Prozessgruppe beenden (pnpm → tsx → Server → Shell), nicht nur pnpm.
  if (server?.pid && server.exitCode === null) {
    await new Promise<void>((r) => { server.once("exit", () => r()); try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); } setTimeout(r, 5000); });
  }
  // Aufräumen in /tmp darf den Lauf nicht rot machen (eine Shell kann ihren Verlauf noch schreiben).
  const rm = (p: string) => { try { rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* bleibt in /tmp */ } };
  if (dataDir) rm(dataDir);
  if (root) rm(root);
  if (home) rm(home);
});

test("ohne Server: ehrlicher Hinweis", async ({ page }) => {
  await page.goto("/#coding");
  await expect(page.getByRole("heading", { name: "Connect a based-server" })).toBeVisible();
});

test("Sitzung starten, Prompt, Freigabe aus der Inbox → Datei geändert", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

  // BSD-281: Coding steht nur im erweiterten Agenten-Modus in der Leiste – sonst über ⌘K
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").fill("coding");
  await page.getByTestId("qf-command").filter({ hasText: "Go to" }).click();
  await expect(page.getByTestId("coding-screen")).toBeVisible();
  await page.getByLabel("Folder on the server").fill(root);
  await page.getByTestId("coding-start").click();
  await expect(page.getByTestId("coding-sessions").getByText("Fake Agent")).toBeVisible();

  await page.getByLabel("Message", { exact: true }).fill("hello");
  await page.getByTestId("coding-send").click();
  await expect(page.getByTestId("coding-console").getByText("Hi there")).toBeVisible({ timeout: 15_000 });

  await page.getByLabel("Message", { exact: true }).fill(`edit ${root}/a.txt`);
  await page.getByTestId("coding-send").click();
  const ask = page.getByTestId("coding-permission");
  await expect(ask).toContainText("Fake Agent wants to: Edit");
  if (browserName === "chromium") await page.screenshot({ path: join(screens, "web-coding-light.png") });
  await ask.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByTestId("coding-console").getByText("edited")).toBeVisible({ timeout: 15_000 });
  const step = page.getByTestId("coding-console").getByTestId("tool-card").filter({ hasText: root + "/a.txt" });
  await expect(step).toHaveCount(1);
  expect((await step.innerText()).split(root + "/a.txt")).toHaveLength(2);
  await expect(page.getByTestId("coding-inbox")).toHaveCount(0);
  expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("new\n");

  await page.getByTestId("coding-nav-setup").click();
  await expect(page.getByTestId("coding-setup").getByText("Fake Agent")).toBeVisible({ timeout: 20_000 });
});

// Elijá 28.12.2026: „bei Coding draufgegangen, aber dann öffnet sich der Agents-Tab“
test("Bestehende Coding-Links öffnen weiterhin Sitzungen, die Hauptleiste bleibt aufgeräumt", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  // Ein Gespräch ohne erkennbaren Inhalt und die Mitschrift eines Unteragenten
  const dir = join(home, ".claude", "projects", "-p-web");
  const at = "2026-11-01T09:00:00.000Z";
  writeFileSync(join(dir, "bare-1.jsonl"), j({ type: "user", sessionId: "bare-1", cwd: root, timestamp: at, message: { role: "user", content: "<job>timer</job>" } }));
  writeFileSync(join(dir, "agent-9.jsonl"), j({ type: "user", isSidechain: true, sessionId: "abc-1", cwd: root, timestamp: at, message: { role: "user", content: "Search the repo" } }));
  try {
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.addInitScript(() => { if (!localStorage.getItem("based.appearance")) localStorage.setItem("based.appearance", JSON.stringify({ theme: "system", agentDetails: true })); });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
    await page.getByLabel("Server URL").fill(serverURL);
    await page.getByLabel("Token").fill(TOKEN);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

    // Agents führt Coding nicht mehr
    await page.evaluate(() => { location.hash = "#team"; });
    const column = page.getByTestId("area-column");
    await expect(column.getByTestId("team-tab-agents")).toBeVisible();
    await column.getByTestId("team-more").click();
    await expect(column.getByText("Coding", { exact: true })).toHaveCount(0);

    await expect(page.getByTestId("rail").getByRole("button", { name: "Coding", exact: true })).toHaveCount(0);
    await page.evaluate(() => { location.hash = "#coding"; });
    await expect(page.getByTestId("area-column-head")).toHaveText("Coding");
    await expect(column.getByTestId("team-tab-agents")).toHaveCount(0);
    const history = column.getByTestId("coding-history");
    await expect(history.getByText("Fix the login bug")).toBeVisible({ timeout: 15_000 });
    await expect(history.getByRole("listitem")).toHaveCount(3);
    await expect(history.getByText("Claude Code session")).toHaveCount(0);
    await expect(history.getByText(/^Started 1 Nov/)).toBeVisible();

    await page.getByLabel("Folder on the server").fill(root);
    await page.getByTestId("coding-start").click();
    await page.getByLabel("Message", { exact: true }).fill("hello");
    await page.getByTestId("coding-send").click();
    await expect(page.getByTestId("coding-console").getByText("Hi there")).toBeVisible({ timeout: 15_000 });
    // Die Sitzung heißt nach dem, worum es geht
    await expect(column.getByTestId("coding-sessions").getByRole("button", { name: /^hello/ }).first()).toBeVisible({ timeout: 10_000 });
    const shot = async (name: string) => {
      if (browserName !== "chromium") return;
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await page.waitForTimeout(400); // die Farben blenden über
        for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
          await page.setViewportSize({ width: w, height: h });
          await expect(page.getByTestId("coding-screen")).toBeVisible();
          expect(await page.getByTestId("coding-screen").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
          await page.screenshot({ path: join(screens, `web-coding-area-${name}-${theme}-${w}.png`) });
        }
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    };
    // Die offene Zeile ist markiert
    await expect(column.getByTestId("coding-sessions").locator('li[aria-current="true"]')).toHaveCount(1);
    await shot("session");
    await history.getByText("Fix the login bug").click();
    await expect(page.getByTestId("cli-chat-messages").getByText("The token expired.")).toBeVisible();
    await expect(page.getByTestId("coding-console")).toHaveCount(0);
    await shot("cli");
    await column.getByTestId("coding-sessions").getByRole("button", { name: /^hello/ }).first().click();
    await expect(page.getByTestId("coding-console")).toBeVisible();
    await column.getByTestId("coding-nav-new").click();
    await expect(page.getByTestId("coding-start")).toBeVisible();
    await shot("new");

    // Der Chat zeigt den CLI-Verlauf auch bei erreichbarer alter Coding-Ansicht.
    await page.evaluate(() => { location.hash = "#chat"; });
    await expect(page.getByTestId("chat-page")).toBeVisible();
    await page.getByTestId("cli-chats").getByText("Claude Code & Codex").click();
    await expect(page.getByTestId("cli-chats").getByText("Fix the login bug")).toBeVisible();
  } finally {
    rmSync(join(dir, "bare-1.jsonl")); rmSync(join(dir, "agent-9.jsonl"));
  }
});

// 28.12.2026: Coding hängt an Aufgaben und Projekten
test("„Start coding“ an der Aufgabe: Sitzung, Frage und Ergebnis stehen an ihr", async ({ page, browserName }) => {
  test.setTimeout(60_000);
  const agents = <T,>(q: unknown) => page.evaluate((x) => {
    type Client = { agents: (a: unknown) => Promise<unknown> };
    return (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client.agents(x);
  }, q) as Promise<T>;
  const shot = async (name: string, ready: () => Promise<void>) => {
    if (browserName !== "chromium") return;
    for (const theme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForTimeout(400);
      for (const [w, h] of [[1728, 1000], [900, 600], [1280, 820]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await ready();
        await page.waitForTimeout(150);
        await page.screenshot({ path: join(screens, `web-coding-task-${name}-${theme}-${w}.png`) });
      }
    }
  };
  writeFileSync(join(root, "a.txt"), "old\n");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

  // Aufgabe im Projekt „Login app“
  await page.evaluate(() => { location.hash = "#tasks"; });
  await page.getByRole("button", { name: "New task", exact: true }).first().click();
  await page.keyboard.type("Fix the login button");
  await page.waitForFunction(() => (document.activeElement as HTMLInputElement | null)?.value === "Fix the login button");
  await page.keyboard.press("Enter");
  const found = () => agents<{ id: string }[]>({ op: "searchTasks", q: "Fix the login button" });
  await expect.poll(async () => (await found()).length).toBe(1);
  const rowID = (await found())[0]!.id;
  const project = await agents<{ id: string }>({ op: "createProject", name: "Login app" });
  await page.evaluate((id) => { location.hash = "#page-" + id; }, rowID);
  const coding = page.getByTestId("task-coding");
  await expect(page.getByTestId("task-activity")).toBeVisible();
  // Ohne Code-Ordner und ohne „Erweitert“ steht nichts von Coding an der Aufgabe
  await expect(coding).toHaveCount(0);
  await page.locator(".dbui-root, main").getByText("Empty", { exact: true }).nth(2).click();
  await page.keyboard.type("Login app");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await agents<{ project?: { id: string } }>({ op: "codingTask", rowID })).project?.id).toBe(project.id);

  // Der Ordner kommt über „Edit project“
  await page.evaluate((id) => { location.hash = "#project-" + id; }, project.id);
  await expect(page.getByTestId("project-detail")).toBeVisible();
  await page.keyboard.press("F2");
  await page.getByLabel("Code folder").fill(root);
  await page.getByTestId("project-edit-dialog").getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByTestId("project-edit-dialog")).toHaveCount(0);

  await page.evaluate((id) => { location.hash = "#page-" + id; }, rowID);
  await coding.getByRole("button", { name: "Start coding" }).click();
  await expect(page.getByText("Task: Fix the login button")).toBeVisible();
  await expect(page.getByLabel("Folder on the server")).toHaveValue(root);
  await page.getByLabel("Instructions").fill("Keep it small");
  await shot("new", () => expect(page.getByTestId("coding-start")).toBeVisible());
  await page.getByTestId("coding-start").click();
  const head = page.getByTestId("coding-session-task");
  await expect(head).toContainText("Working on");
  // Der Agent bekam die Aufgabe, und die Werkzeuge des Workspaces
  await expect(page.getByTestId("coding-console")).toContainText("Fix the login button", { timeout: 15_000 });
  await expect(page.getByTestId("coding-console")).toContainText("Keep it small");
  await expect(head.getByRole("button", { name: "Add result to task…" })).toBeEnabled({ timeout: 15_000 });
  const send = async (text: string) => { await page.getByLabel("Message", { exact: true }).fill(text); await page.getByTestId("coding-send").click(); };
  await send("mcp");
  await expect(page.getByTestId("coding-console").getByText('["based"]')).toBeVisible({ timeout: 15_000 });
  await send(`edit ${root}/a.txt`);
  await expect(page.getByTestId("coding-permission")).toBeVisible();

  // Die Frage lässt sich an der Aufgabe beantworten
  await head.getByRole("button", { name: "Open task Fix the login button" }).click();
  await expect(coding).toContainText("Fake Agent waits for you", { timeout: 15_000 });
  const ask = coding.getByTestId("coding-permission");
  await ask.scrollIntoViewIfNeeded();
  await shot("ask", () => ask.scrollIntoViewIfNeeded());
  await ask.getByRole("button", { name: "Allow" }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => readFileSync(join(root, "a.txt"), "utf8")).toBe("new\n");

  // Ergebnis einreichen
  await coding.getByRole("button", { name: "Open session" }).click();
  await head.getByRole("button", { name: "Add result to task…" }).click();
  const dialog = page.getByTestId("coding-hand-in");
  await expect(dialog.getByLabel("Result")).toHaveValue("edited");
  await dialog.getByLabel("Result").fill("The button works again.");
  await shot("result", () => expect(dialog.getByLabel("Result")).toBeVisible());
  await dialog.getByRole("button", { name: /^Add to task/ }).click();
  await expect(coding).toContainText("Fake Agent added its result", { timeout: 15_000 });
  await expect(page.getByText("The button works again.").first()).toBeVisible();
  await expect(page.getByText("In review").first()).toBeVisible();
  await expect(coding.getByRole("button", { name: "Start coding" })).toBeVisible();
  await shot("done", () => coding.scrollIntoViewIfNeeded());
});

test("BSD-251: Gespräche aus Claude Code und Codex stehen im Chat, lassen sich lesen; Fortsetzen sagt ehrlich, was fehlt", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  // ohne Server: im Browser kein Angebot und keine leere Gruppe
  await page.evaluate(() => { location.hash = "#chat"; });
  await expect(page.getByTestId("chat-page")).toBeVisible();
  await expect(page.getByTestId("cli-chats")).toHaveCount(0);
  await expect(page.getByTestId("cli-chats-offer")).toHaveCount(0);

  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

  await page.evaluate(() => { location.hash = "#chat"; });
  const group = page.getByTestId("cli-chats");
  await expect(group.getByText("Claude Code & Codex")).toBeVisible({ timeout: 15_000 });
  await expect(group.getByText("Fix the login bug")).toHaveCount(0);
  await group.getByText("Claude Code & Codex").click();
  // neuestes zuerst: Codex (2.11.) vor Claude Code (1.11.)
  const rows = group.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Add a health route");
  await expect(rows.nth(0)).toContainText("Codex");
  await expect(rows.nth(1)).toContainText("Fix the login bug");
  await expect(rows.nth(1)).toContainText("Claude Code");

  await group.getByText("Fix the login bug").click();
  const messages = page.getByTestId("cli-chat-messages");
  await expect(messages.getByText("Why does login fail?")).toBeVisible();
  await expect(messages.getByText("The token expired.")).toBeVisible();
  await expect(page.getByTestId("cli-chat-bar")).toContainText("Claude Code");
  // nur lesen: kein Eingabefeld, solange ein CLI-Gespräch offen ist
  await expect(page.locator("#chat-input-page")).toHaveCount(0);
  // kein hängendes „… is thinking“ in einem abgeschlossenen Gespräch
  await expect(messages.getByText(/is thinking/)).toHaveCount(0);

  // Live: schreibt das CLI im Terminal weiter, erscheint die neue Nachricht ohne Neuladen, mit „Live“-Marker
  await expect(page.getByTestId("cli-chat-live")).toHaveCount(0);
  appendFileSync(join(home, ".claude", "projects", "-p-web", "abc-1.jsonl"), "\n" + [
    j({ type: "user", timestamp: "2026-11-01T10:01:00.000Z", message: { role: "user", content: "And how do I renew it?" } }),
    j({ type: "assistant", timestamp: "2026-11-01T10:01:04.000Z", message: { role: "assistant", content: [{ type: "text", text: "Run the refresh script." }] } }),
  ].join("\n"));
  await expect(messages.getByText("And how do I renew it?")).toBeVisible({ timeout: 5000 });
  await expect(messages.getByText("Run the refresh script.")).toBeVisible();
  await expect(page.getByTestId("cli-chat-live")).toBeVisible();

  // Fortsetzen: der Agent „claude“ ist in diesem Test nicht eingerichtet → klare Meldung statt stillem Nichts
  await page.getByRole("button", { name: "Continue in Based" }).click();
  await expect(messages.getByRole("alert")).toContainText("Claude Code isn't set up as a coding agent here");

  // ein Based-Chat übernimmt wieder: neuer Chat zeigt das Eingabefeld
  await page.getByTestId("chat-page").getByRole("button", { name: "New chat" }).click();
  await expect(page.getByTestId("cli-chat-bar")).toHaveCount(0);
  await expect(page.getByTestId("chat-messages")).toBeVisible();

  // Checkliste „Fertig heißt poliert“: hell und dunkel in drei Fenstergrößen ansehen
  if (browserName === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.evaluate(() => { location.hash = "#chat"; });
      await page.getByTestId("cli-chats").getByText("Claude Code & Codex").click();
      await page.getByTestId("cli-chats").getByText("Fix the login bug").click();
      await expect(page.getByTestId("cli-chat-messages").getByText("The token expired.")).toBeVisible();
      // Zustand „Live“ mitfotografieren: das CLI schreibt gerade
      appendFileSync(join(home, ".claude", "projects", "-p-web", "abc-1.jsonl"), "\n" + j({ type: "assistant", timestamp: "2026-11-01T10:02:00.000Z", message: { role: "assistant", content: [{ type: "text", text: `Still working (${theme}).` }] } }));
      await expect(page.getByTestId("cli-chat-live")).toBeVisible({ timeout: 5000 });
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        // nichts läuft waagrecht heraus, die Knöpfe bleiben ganz sichtbar
        const bar = (await page.getByTestId("cli-chat-bar").boundingBox())!;
        const go = (await page.getByRole("button", { name: "Continue in Based" }).boundingBox())!;
        expect(go.x + go.width).toBeLessThanOrEqual(bar.x + bar.width + 1);
        const liveBox = (await page.getByTestId("cli-chat-live").boundingBox())!;
        expect(liveBox.x + liveBox.width).toBeLessThanOrEqual(bar.x + bar.width + 1);
        expect(await page.getByTestId("chat-page").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await page.screenshot({ path: join(screens, `web-chat-cli-${theme}${w === 1280 ? "" : `-${w}`}.png`) });
      }
    }
  }
});

// BSD-313: Slash-Befehle des Agenten, @Dateien als Chip (resource_link), ⇧Tab schaltet die Modi des Agenten.
test("BSD-313: / zeigt die Befehle, @ sucht Dateien im Ordner, ⇧Tab wechselt den Modus", async ({ page, browserName }) => {
  test.setTimeout(60_000);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "main.ts"), "export {};\n");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.goto("/#coding");
  await expect(page.getByTestId("coding-screen")).toBeVisible();
  await page.getByLabel("Folder on the server").fill(root);
  await page.getByTestId("coding-start").click();
  const mode = page.getByTestId("coding-agent-mode");
  await expect(mode.getByRole("button", { name: "Mode: Default" })).toBeVisible({ timeout: 15_000 });

  const input = page.getByLabel("Message", { exact: true });
  // ⇧Tab im Eingabefeld: nächster Modus des Agenten, Fokus bleibt
  await input.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(mode.getByRole("button", { name: "Mode: Accept edits" })).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(mode.getByRole("button", { name: "Mode: Plan" })).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect(mode.getByRole("button", { name: "Mode: Default" })).toBeVisible();

  // „/“: Befehle des Agenten mit Beschreibung; Pfeil + Enter übernimmt, Esc schließt
  await input.pressSequentially("/");
  const cmds = page.getByTestId("coding-commands");
  await expect(cmds.getByText("/review")).toBeVisible({ timeout: 10_000 });
  await expect(cmds.getByText("Review the current changes")).toBeVisible();
  await expect(cmds.getByText("/compact")).toBeVisible();
  await input.pressSequentially("co");
  await expect(cmds.getByText("/review")).toHaveCount(0);
  await expect(cmds.getByText("/compact")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cmds).toHaveCount(0);
  await input.fill("");
  await input.pressSequentially("/");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue("/init ");
  await expect(cmds).toHaveCount(0);

  // „@“: Dateien aus dem Arbeitsordner, Auswahl wird Chip, der Text bleibt ohne „@…“
  await input.fill("");
  await input.pressSequentially("look at @mai");
  const files = page.getByTestId("coding-files");
  await expect(files.getByText("main.ts", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(files.getByText("src/main.ts")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue("look at ");
  const chips = page.getByTestId("coding-file-chips");
  await expect(chips.getByText("@main.ts")).toBeVisible();
  if (browserName === "chromium") await page.screenshot({ path: join(screens, "web-coding-chip-light.png") });
  await page.getByTestId("coding-send").click();
  // Fake-Agent wiederholt die Prompt-Blöcke: Text und Verweis auf die Datei
  await expect(page.getByTestId("coding-console").getByText(/resource_link/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("coding-console").getByText(/src\/main\.ts/).first()).toBeVisible();
  await expect(chips).toHaveCount(0);

  // Checkliste „Fertig heißt poliert“: Datei-Menü hell und dunkel in drei Fenstergrößen; nichts läuft heraus
  if (browserName === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.getByTestId("coding-sessions").getByRole("listitem").first().click();
      await input.fill("");
      await input.pressSequentially("look at @mai");
      await expect(files.getByText("main.ts", { exact: true })).toBeVisible({ timeout: 10_000 });
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await input.scrollIntoViewIfNeeded();
        const menu = (await files.boundingBox())!;
        const field = (await input.boundingBox())!;
        expect(menu.x + menu.width).toBeLessThanOrEqual(w);
        expect(menu.y + menu.height).toBeLessThanOrEqual(field.y + 1);
        await expect(page.getByTestId("coding-agent-mode")).toBeInViewport();
        await expect(page.getByTestId("coding-send")).toBeInViewport({ ratio: 1 });
        const status = page.getByTestId("coding-sessions").locator('[aria-current="true"] .connected-label');
        await expect(status).toHaveText("Ready");
        expect(await status.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        expect(await page.getByTestId("coding-screen").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await page.screenshot({ path: join(screens, `web-coding-files-${theme}${w === 1280 ? "" : `-${w}`}.png`) });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    }
    await page.evaluate(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "light" })));
  }
});

// BSD-314: echtes Terminal je Sitzung (xterm.js + PTY auf dem Server), im Arbeitsordner der Sitzung.
test("BSD-314: Terminal-Reiter – echo im Arbeitsordner, Farben hell/dunkel, Größe folgt dem Fenster", async ({ page, browserName }) => {
  test.setTimeout(60_000);
  const sockets = new Set<PageSocket>();
  page.on("websocket", (w) => { if (/terminal/.test(w.url())) sockets.add(w); });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.goto("/#coding");
  await page.getByLabel("Folder on the server").fill(root);
  await page.getByTestId("coding-start").click();
  await expect(page.getByTestId("coding-agent-mode")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("radio", { name: "Terminal" }).click();
  const term = page.getByTestId("coding-terminal");
  await expect(term.locator(".xterm-rows")).toBeVisible({ timeout: 15_000 });
  await term.click();
  await page.keyboard.type("pwd; echo hi-$((40+2))");
  await page.keyboard.press("Enter");
  await expect(term.locator(".xterm-rows")).toContainText("hi-42", { timeout: 15_000 });
  await expect(term.locator(".xterm-rows")).toContainText(root.split("/").pop()!);
  // Zurück zum Transkript und wieder hin: dieselbe Shell, alte Ausgabe noch da
  await page.getByRole("radio", { name: "Transcript" }).click();
  await expect(page.getByTestId("coding-console")).toBeVisible();
  await page.getByRole("radio", { name: "Terminal" }).click();
  await expect(term.locator(".xterm-rows")).toContainText("hi-42", { timeout: 15_000 });
  // Jeder Wechsel baut die vorige Ansicht ab: ein Terminal mit einer Verbindung, einmal „Changes“, ein Eingabefeld.
  for (let round = 0; round < 3; round += 1) {
    await page.getByRole("radio", { name: "Changes" }).click();
    await expect(page.getByRole("region", { name: "Session changes" })).toHaveCount(1);
    await expect(term).toHaveCount(0);
    await page.getByRole("radio", { name: "Terminal" }).click();
    await expect(term).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Session changes" })).toHaveCount(0);
  }
  await expect(page.getByTestId("coding-send")).toHaveCount(1);
  await expect.poll(() => [...sockets].filter((w) => !w.isClosed()).length).toBe(1);
  if (browserName === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.getByTestId("coding-sessions").getByRole("listitem").last().click();
      await page.getByRole("radio", { name: "Terminal" }).click();
      // Nicht auf die alte Ausgabe warten: nach den Größenwechseln der vorigen Runde zeichnet die Shell (readline) ihre
      // Zeile neu und kann dabei frühere Zeilen überschreiben (auf GitHub mit längerem Prompt gesehen). Neu tippen.
      await expect(term.locator(".xterm-rows")).toContainText("$((40+2))", { timeout: 15_000 });
      await term.click();
      await page.keyboard.type(`echo ${theme}-$((1+1))`);
      await page.keyboard.press("Enter");
      await expect(term.locator(".xterm-rows")).toContainText(`${theme}-2`, { timeout: 15_000 });
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        const box = (await term.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(w);
        // xterm füllt die Fläche (Größe folgt dem Fenster)
        // Beide im selben Moment messen: ab 1120 px kommt die Spalte des Bereichs einen Takt später dazu und macht die Fläche schmaler
        await expect.poll(() => term.evaluate((el) => el.querySelector(".xterm-screen")!.getBoundingClientRect().width / el.getBoundingClientRect().width)).toBeGreaterThan(0.85);
        await expect(page.getByTestId("coding-agent-mode")).toBeInViewport();
        await expect(page.getByTestId("coding-send")).toBeInViewport({ ratio: 1 });
        const status = page.getByTestId("coding-sessions").locator('[aria-current="true"] .connected-label');
        await expect(status).toHaveText("Ready");
        expect(await status.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        expect(await page.getByTestId("coding-screen").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await page.screenshot({ path: join(screens, `web-coding-terminal-${theme}${w === 1280 ? "" : `-${w}`}.png`) });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    }
    await page.evaluate(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "light" })));
  }
});

// BSD-315: vom Handy (390 × 844) bedienbar – Sitzung starten, Freigabe mit großen Knöpfen, nichts läuft waagrecht heraus.
test("BSD-315: #coding auf dem Handy (390 × 844)", async ({ page, browserName }) => {
  test.setTimeout(60_000);
  // verbinden im großen Fenster, dann aufs Handy-Format
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#coding");
  await expect(page.getByTestId("coding-screen")).toBeVisible();
  await page.getByLabel("Folder on the server").fill(root);
  await page.getByTestId("coding-start").click();
  await expect(page.getByTestId("coding-agent-mode")).toBeVisible({ timeout: 15_000 });
  writeFileSync(join(root, "a.txt"), "old\n");
  await page.getByLabel("Message", { exact: true }).fill(`edit ${root}/a.txt`);
  await page.getByTestId("coding-send").click();
  const ask = page.getByTestId("coding-permission");
  await expect(ask).toContainText("wants to: Edit");
  const allow = ask.getByRole("button", { name: "Allow", exact: true });
  await allow.scrollIntoViewIfNeeded();
  // große Knöpfe zum Tippen (≥ 44 px hoch)
  expect((await allow.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  // Reiter oben nicht abgeschnitten (kein „Sess…“)
  for (const name of ["Sessions", "CLI history", "Setup"]) {
    const r = page.getByRole("radio", { name });
    expect(await r.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), name).toBe(true);
  }
  expect(await overflow()).toBeLessThanOrEqual(1);
  if (browserName === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.reload();
      await expect(page.getByTestId("coding-permission")).toBeVisible({ timeout: 15_000 });
      await page.screenshot({ path: join(screens, `web-coding-phone-${theme}.png`) });
    }
    await page.evaluate(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "light" })));
  }
  await allow.click();
  await expect(page.getByTestId("coding-inbox")).toHaveCount(0);
});

test("owner can start a separate Git worktree, review its diff and remove only when clean",async({request})=>{
  const dir=mkdtempSync(join(root,"repo-"));
  function git(...args:string[]){
    execFileSync("git",["-c","user.name=Test","-c","user.email=test@example.invalid","-c","core.hooksPath=/dev/null",...args],{cwd:dir});
  }
  git("init","-q");
  writeFileSync(join(dir,"text"),"before\n");
  git("add","text");git("commit","-qm","fixture");
  const headers={Authorization:"Bearer "+TOKEN};
  const url=serverURL+"/coding/worktrees";
  expect((await request.post(url,{data:{agent:"fake",cwd:dir}})).ok()).toBe(false);
  const started=await request.post(url,{headers,data:{agent:"fake",cwd:dir}});
  expect(started.status()).toBe(201);
  const session=await started.json();
  const api=serverURL+"/coding/sessions/"+session.id;
  expect(session.cwd).not.toBe(dir);
  writeFileSync(join(session.cwd,"text"),"after\n");
  expect(readFileSync(join(dir,"text"),"utf8")).toBe("before\n");
  expect((await (await request.get(api+"/changes",{headers})).json()).diff).toContain("+after");
  expect((await request.delete(api+"/changes",{headers})).status()).toBe(409);
  expect((await request.delete(api,{headers})).ok()).toBe(true);
  expect((await request.delete(api+"/changes",{headers})).status()).toBe(409);
  writeFileSync(join(session.cwd,"text"),"before\n");
  expect((await request.delete(api+"/changes",{headers})).ok()).toBe(true);
});
