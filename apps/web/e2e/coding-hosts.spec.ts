// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten in anderen Programmen (28.12.2026): ein nachgestelltes Herdr am Socket des Servers. Einschalten, eine Aufgabe
// dort beginnen, die Rückfrage dort beantworten, weiterschreiben, geschlossen. Dazu nachgestellte Kommandos von T3 Code und Orca.
import { expectAgentClear } from "./agent-geometry.js";
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-hosts-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));

interface Pane { terminal_id: string; pane_id: string; agent: string; agent_status: string; cwd: string; terminal_title_stripped?: string; completion_seq?: number }

/** Herdr, so weit Based es braucht (Protokoll 22). */
class FakeHerdr {
  panes: Pane[] = [];
  screen = "";
  readonly got: { method: string; params: Record<string, unknown> }[] = [];
  private readonly subscribers = new Set<Socket>();
  private readonly server: Server;
  constructor(path: string, private readonly cwd: string) {
    this.server = createServer((socket) => {
      socket.on("error", () => undefined);
      socket.once("data", (chunk) => {
        const { id, method, params } = JSON.parse(chunk.toString()) as { id: string; method: string; params: Record<string, unknown> };
        this.got.push({ method, params });
        if (method === "events.subscribe") {
          this.subscribers.add(socket);
          socket.on("close", () => this.subscribers.delete(socket));
          socket.write(JSON.stringify({ id, result: { type: "subscription_started" } }) + "\n");
          return;
        }
        socket.end(JSON.stringify({ id, result: this.answer(method, params) }) + "\n");
      });
    }).listen(path, () => chmodSync(path, 0o600));
  }
  private answer(method: string, params: Record<string, unknown>): unknown {
    if (method === "ping") return { type: "pong", protocol: 22 };
    if (method === "agent.list") return { agents: this.panes };
    if (method === "workspace.create") return { root_pane: { pane_id: "w9:p1", cwd: this.cwd } };
    if (method === "agent.start") {
      const pane: Pane = { terminal_id: "term_9", pane_id: "w9:p1", agent: String(params.kind), agent_status: "working", cwd: this.cwd };
      this.panes = [pane, ...this.panes];
      return { agent: pane };
    }
    if (method === "agent.read") return { read: { pane_id: params.target, text: this.screen } };
    if (method === "agent.prompt") this.set("term_9", "working");
    return {};
  }
  set(terminal: string, status: string, more: Partial<Pane> = {}) {
    this.panes = this.panes.map((p) => p.terminal_id === terminal ? { ...p, ...more, agent_status: status } : p);
    this.tell();
  }
  close(terminal: string) { this.panes = this.panes.filter((p) => p.terminal_id !== terminal); this.tell(); }
  private tell() { for (const s of this.subscribers) s.write(JSON.stringify({ event: "pane.agent_status_changed", data: {} }) + "\n"); }
  stop() { for (const s of this.subscribers) s.destroy(); this.server.close(); }
}

/** T3 Code und Orca: der Stand liegt neben dem Kommando. */
const local = (file: string) => join(dir, "home", ".local", "bin", file);
/** In einem Schritt: Das Kommando kann gerade lesen. */
const put = (file: string, s: unknown) => { writeFileSync(local("new.json"), JSON.stringify(s)); renameSync(local("new.json"), local(file)); };
const inOrca = (change: Record<string, unknown>) => {
  const s = JSON.parse(readFileSync(local("orca.json"), "utf8")) as { agents: Record<string, unknown>[] };
  Object.assign(s.agents[0]!, change);
  put("orca.json", s);
};
const inT3 = (change: Record<string, unknown>) => {
  const s = JSON.parse(readFileSync(local("state.json"), "utf8")) as { projects: Record<string, Record<string, unknown>[]> };
  Object.assign(s.projects[root]!.find((x) => x.threadId === "mcp:new")!, change);
  put("state.json", s);
};
const t3Calls = () => readFileSync(local("calls"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; input?: string });

let server: ChildProcess, herdr: FakeHerdr, dir: string, root: string, serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 7000 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dir = mkdtempSync(join(tmpdir(), "based-e2e-hosts-"));
  root = join(realpathSync(dir), "login-app");
  const home = join(dir, "home"), socketDir = join(home, ".config", "herdr");
  mkdirSync(root);
  mkdirSync(socketDir, { recursive: true });
  herdr = new FakeHerdr(join(socketDir, "herdr.sock"), root);
  herdr.panes = [{ terminal_id: "term_1", pane_id: "w1:p1", agent: "codex", agent_status: "working", cwd: root, terminal_title_stripped: "Clean up the build scripts" }];
  mkdirSync(local("."), { recursive: true });
  writeFileSync(local("t3"), `#!${process.execPath}\n` + readFileSync(join(serverDir, "test", "fake-t3.cjs"), "utf8"), { mode: 0o755 });
  // Unter Linux heißt das Kommando `orca-ide`, sonst `orca`.
  for (const name of ["orca", "orca-ide"]) writeFileSync(local(name), `#!${process.execPath}\n` + readFileSync(join(serverDir, "test", "fake-orca.cjs"), "utf8"), { mode: 0o755 });
  writeFileSync(local("orca.json"), JSON.stringify({ running: true, repos: [{ id: "r1", path: root }], agents: [{ orcaSessionId: "chat1", kind: "chat", agent: "claude", state: "done", worktreeId: "r1::" + root, hostId: "local", paneKey: "chat:leaf", title: "Tidy up the release notes", lastAssistantMessage: "Tidied." }] }));
  writeFileSync(local("calls"), "");
  writeFileSync(local("state.json"), JSON.stringify({ running: true, projects: { [root]: [{ threadId: "old", title: "Rename the settings page", status: "completed", latestRunId: "run:0", providerInstanceId: "codex", model: "gpt-x", settled: false, updatedAt: "2026-12-27T10:00:00Z" }] } }));
  const agents = join(dir, "agents.json");
  // Nur die Programme zählen, die auch für Based eingeschaltet sind. Gestartet wird hier keines davon.
  writeFileSync(agents, JSON.stringify(["codex", "gemini", "opencode"].map((id) => ({ id, enabled: false }))));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1",
    "--public-url", `http://localhost:${webPort}`, "--coding-root", root, "--coding-agents", agents], {
    cwd: serverDir, env: { ...process.env, HOME: home, PATH: `${local(".")}:${process.env.PATH}`, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" }, stdio: ["ignore", "ignore", "inherit"], detached: true,
  });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${serverURL}/health`)).ok) return; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("based-server did not start");
});

test.afterAll(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>((r) => { server.once("exit", () => r()); try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); } setTimeout(r, 5000); });
  herdr?.stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** Verbunden, mit einer Aufgabe dieses Titels. Beide Tests teilen sich den Server. */
async function open(page: Page, browserName: string, program: string, title: string) {
  const agents = <T,>(q: unknown) => page.evaluate((x) => {
    type Client = { agents: (a: unknown) => Promise<unknown> };
    return (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client.agents(x);
  }, q) as Promise<T>;
  const shot = async (name: string) => {
    if (browserName !== "chromium") return;
    for (const theme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForTimeout(400);
      for (const [w, h] of [[1728, 1000], [900, 600], [1280, 820]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(250);
        await page.screenshot({ path: join(screens, `web-coding-${program}-${name}-${theme}-${w}.png`) });
      }
    }
  };
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.evaluate(() => { location.hash = "#tasks"; });
  await page.getByRole("button", { name: "New task", exact: true }).first().click();
  await page.keyboard.type(title);
  await page.waitForFunction((x) => (document.activeElement as HTMLInputElement | null)?.value === x, title);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const found = () => agents<{ id: string }[]>({ op: "searchTasks", q: title });
  await expect.poll(async () => (await found()).length).toBe(1);
  return { rowID: (await found())[0]!.id, shot };
}

test("Herdr: einschalten, eine Aufgabe dort beginnen, Rückfrage dort, weiterschreiben", async ({ page, browserName }) => {
  test.setTimeout(75_000);
  const { rowID, shot } = await open(page, browserName, "herdr", "Fix the login button");

  // Einschalten: vorher fragt Based Herdr nichts
  await page.evaluate(() => { location.hash = "#coding"; });
  await page.getByTestId("coding-nav-setup").click();
  expect(herdr.got).toEqual([]);
  const on = page.getByRole("checkbox", { name: "Connect to Herdr" });
  await on.click();
  await expect(on).toBeChecked();
  const list = page.getByTestId("coding-host-herdr");
  await expect(list).toContainText("Clean up the build scripts");
  await expect(list).toContainText("Working");
  await shot("setup");

  // An der Aufgabe: „Runs in“ steht erst da, wenn es etwas zu wählen gibt
  await page.evaluate((id) => { location.hash = "#coding/task/" + id; }, rowID);
  await expect(page.getByText("Task: Fix the login button")).toBeVisible();
  await page.getByRole("button", { name: /^Runs in/ }).click();
  await page.getByRole("menuitemradio", { name: "Herdr" }).or(page.getByRole("option", { name: "Herdr" })).or(page.getByRole("menuitem", { name: "Herdr" })).first().click();
  await page.getByLabel("Folder on the server").fill(root);
  await page.getByLabel("Instructions").fill("Keep it small");
  await shot("new");
  herdr.screen = "> Fix the login button\n\nBash(npm test)\n\nDo you want to proceed?\n  1. Yes\n  2. No";
  await page.getByTestId("coding-start").click();
  const session = page.getByTestId("coding-host-session");
  await expect(session).toContainText("Do you want to proceed?");
  await expect(page.getByTestId("coding-session-task")).toContainText("Fix the login button");
  // Die Aufgabe ging als Startargument mit, getippt wurde nichts
  const started = herdr.got.find((c) => c.method === "agent.start")!.params;
  expect(started.kind).toBe("claude");
  expect(String(started.args)).toContain("Keep it small");
  expect(String(started.args)).toContain("call update_run with that id");
  expect(herdr.got.some((c) => c.method === "agent.prompt")).toBe(false);

  // Rückfrage: ohne Zutun da, hier nur der Weg nach Herdr
  herdr.set("term_9", "blocked");
  await expect(session).toContainText("Claude Code waits for your answer. Give it in Herdr.");
  const send = session.getByRole("button", { name: "Send" });
  await expect(send).toBeDisabled();
  await expect(list).toContainText("Fix the login button");
  // Der Hauptagent darf neben „Send“ ausweichen. Die gesamte Schaltfläche muss frei bleiben.
  const expectSendClear = async () => {
    await expect(send).toBeInViewport({ ratio: 1 });
    await expectAgentClear(send);
  };
  await page.setViewportSize({ width: 900, height: 600 });
  await expectSendClear();
  await page.setViewportSize({ width: 1280, height: 820 });
  await shot("needs");
  await session.getByRole("button", { name: "Open in Herdr" }).click();
  await expect.poll(() => herdr.got.filter((c) => c.method === "agent.focus").length).toBe(1);
  await page.evaluate((id) => { location.hash = "#page-" + id; }, rowID);
  const coding = page.getByTestId("task-coding");
  await expect(coding).toContainText("Claude Code waits for you");
  await expect(coding.getByRole("button", { name: "Answer in Herdr" })).toBeVisible();
  await shot("task");
  await coding.getByRole("button", { name: "Open session" }).click();

  // Fertig: weiterschreiben, dann das Ergebnis in die Aufgabe
  herdr.screen = "Done. The button works again.";
  herdr.set("term_9", "done");
  await expect(session).toContainText("Done. The button works again.");
  await session.getByLabel("Message", { exact: true }).fill("Add a test, please");
  await page.setViewportSize({ width: 900, height: 600 });
  await expectSendClear();
  await send.click();
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(session.getByRole("button", { name: "Stop" })).toBeVisible();
  expect(herdr.got.find((c) => c.method === "agent.prompt")!.params.text).toBe("Add a test, please");
  await expect(session.getByLabel("Message", { exact: true })).toHaveValue("");
  herdr.set("term_9", "done");
  await page.getByRole("button", { name: "Add result to task…" }).click();
  await page.getByRole("textbox", { name: "Result" }).fill("The button works, with a test.");
  await page.getByTestId("coding-hand-in").getByRole("button", { name: "Add to task" }).click();
  await expect(coding).toContainText("Claude Code added its result");

  // In Herdr geschlossen
  await page.evaluate(() => { location.hash = "#coding/herdr%3Aterm_9"; });
  await expect(session).toBeVisible();
  herdr.close("term_9");
  await expect(page.getByRole("heading", { name: "This agent is no longer open" })).toBeVisible();
});

test("T3 Code: eine Aufgabe dort beginnen, Rückfrage dort, weiterschreiben, anhalten nur dort", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  const { rowID, shot } = await open(page, browserName, "t3", "Add a dark mode");
  await page.evaluate(() => { location.hash = "#coding"; });
  await page.getByTestId("coding-nav-setup").click();
  await page.getByRole("checkbox", { name: "Connect to T3 Code" }).click();
  await expect(page.getByTestId("coding-host-t3")).toContainText("Rename the settings page", { timeout: 15_000 });
  await shot("setup");

  await page.evaluate((id) => { location.hash = "#coding/task/" + id; }, rowID);
  await expect(page.getByText("Task: Add a dark mode")).toBeVisible();
  await page.getByRole("button", { name: /^Runs in/ }).click();
  await page.getByRole("menuitemradio", { name: "T3 Code" }).or(page.getByRole("option", { name: "T3 Code" })).or(page.getByRole("menuitem", { name: "T3 Code" })).first().click();
  await page.getByRole("button", { name: /^Agent:/ }).click();
  await page.getByRole("menuitemradio", { name: "Codex · gpt-x" }).or(page.getByRole("option", { name: "Codex · gpt-x" })).or(page.getByRole("menuitem", { name: "Codex · gpt-x" })).first().click();
  await page.getByLabel("Folder on the server").fill(root);
  await shot("new");
  await page.getByTestId("coding-start").click();
  const session = page.getByTestId("coding-host-session");
  await expect(session).toContainText("To stop Codex, open it in T3 Code.", { timeout: 15_000 });
  await expect(session.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await shot("working");
  const start = t3Calls().find((c) => c.args[1] === "start")!;
  expect(start.args).toContain("--model=gpt-x");
  expect(start.input).toContain("Add a dark mode");

  // Den Stand holt der Server in Abständen
  inT3({ waitingForInput: true });
  await expect(session).toContainText("Codex waits for your answer. Give it in T3 Code.", { timeout: 20_000 });
  await expect(session.getByRole("button", { name: "Send" })).toBeDisabled();
  await shot("needs");
  inT3({ waitingForInput: false, status: "completed" });
  const message = session.getByLabel("Message", { exact: true });
  await message.fill("Add a test, please");
  await expect(session.getByRole("button", { name: "Send" })).toBeEnabled({ timeout: 20_000 });
  await session.getByRole("button", { name: "Send" }).click();
  await expect(message).toHaveValue("");
  expect(t3Calls().find((c) => c.args[1] === "send")!.input).toBe("Add a test, please");
});

test("Orca: sehen, was dort läuft, eine Aufgabe dort beginnen, Rückfrage dort", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  const { rowID, shot } = await open(page, browserName, "orca", "Speed up the search");
  await page.evaluate(() => { location.hash = "#coding"; });
  await page.getByTestId("coding-nav-setup").click();
  await page.getByRole("checkbox", { name: "Connect to Orca" }).click();
  const list = page.getByTestId("coding-host-orca");
  await expect(list).toContainText("Tidy up the release notes", { timeout: 15_000 });
  await shot("setup");
  await page.evaluate((id) => { location.hash = "#coding/task/" + id; }, rowID);
  await expect(page.getByText("Task: Speed up the search")).toBeVisible();
  await page.getByRole("button", { name: /^Runs in/ }).click();
  await page.getByRole("menuitemradio", { name: "Orca" }).or(page.getByRole("option", { name: "Orca" })).or(page.getByRole("menuitem", { name: "Orca" })).first().click();
  // Womit Orca selbst neue Agenten öffnet, steht vorne
  await expect(page.getByRole("button", { name: "Agent: Codex" })).toBeVisible();
  await page.getByLabel("Folder on the server").fill(root);
  await page.getByTestId("coding-start").click();
  const session = page.getByTestId("coding-host-session");
  await expect(session).toContainText("To stop Codex, open it in Orca.", { timeout: 15_000 });
  await expect(list).toContainText("Speed up the search");
  inOrca({ state: "blocked" });
  await expect(session).toContainText("Codex waits for your answer. Give it in Orca.", { timeout: 20_000 });
  await session.getByRole("button", { name: "Open in Orca" }).click();
  await expect(session.getByRole("alert")).toContainText("No Orca window is open on that computer.");
  await shot("needs");
});
