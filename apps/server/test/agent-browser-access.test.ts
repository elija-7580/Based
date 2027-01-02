// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wer den Browser der Agenten benutzen darf und was dabei fragt (docs/agent-browser.md). Der Browser ist hier
// nachgestellt; mit einem echten Chromium prüft ihn agent-browser.test.ts.
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentStore, answerToolRequest, executeTool, MAIN_AGENT_ID } from "@based/brain";
import type { DeskAction, DeskReply, HeldAction } from "@based/brain/agent-browser";
import { afterEach, expect, it } from "vitest";
import { findChromium } from "../src/agent-browser/chromium.js";
import type { Desk } from "../src/agent-browser/desk.js";
import { AgentBrowser } from "../src/agent-browser/index.js";
import { remoteDesk, serveDesk } from "../src/agent-browser/remote.js";
import { get, post, startApp, TOKEN } from "./helpers.js";
import { until } from "./mail-helpers.js";

const cleanup: (() => Promise<unknown> | void)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

const HELD: HeldAction = { id: "h1", site: "https://shop.test", button: "Send", sends: "Message: Hello" };
function fakeDesk() {
  const acts: { agent: string; action: DeskAction }[] = [];
  const state = { closed: 0, signedIn: false, held: HELD as HeldAction | undefined };
  const desk: Desk = {
    act: async (agent, action): Promise<DeskReply> => {
      acts.push({ agent, action });
      if (action.op === "sessions") return { text: "", sessions: [{ agent: MAIN_AGENT_ID, site: "https://shop.test", manual: false, waiting: true, last: 1 }] };
      if (action.op === "waiting") return state.held ? { text: "", held: state.held } : { text: "Nothing is waiting to be sent on this page.", error: true };
      if (action.op === "handoff") return { text: "https://shop.test" };
      if (action.op === "picture") return { text: "Shop", jpeg: "/9j/AAAA" };
      return { text: `did ${action.op}`, ...(state.signedIn ? { signedIn: true } : {}) };
    },
    close: async () => { state.closed++; },
  };
  return { desk, acts, state };
}
async function setup(available = true) {
  const fake = fakeDesk();
  const app = await startApp({ scheduleEvery: false, agentBrowser: (db) => new AgentBrowser(db, () => available, () => fake.desk) });
  cleanup.push(() => app.close());
  const agents = new AgentStore(app.sync.store);
  const run = (extra: Record<string, unknown> = {}) => agents.createRun({ kind: "run", status: "running", agentID: MAIN_AGENT_ID, title: "Work", ...extra } as unknown as Parameters<AgentStore["createRun"]>[0]).id;
  const client = async (query: string) => {
    const c = new Client({ name: "claude-code", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/mcp${query}`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
    cleanup.push(() => c.close());
    return c;
  };
  return { ...fake, app, agents, run, client, at: `${app.url}/agents/v1/browser` };
}
const tools = async (c: Client) => (await c.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("browser_"));
const textOf = (r: unknown) => (r as { content: { text?: string }[] }).content.map((c) => c.text ?? "").join("\n");
const ALL = ["browser_go", "browser_page", "browser_type", "browser_send", "browser_handoff"];

it("ist ab Werk aus; der Schalter gibt ihn Abo-Läufen und dem Chat, nie einer verbundenen App", async () => {
  const { at, run, client, state } = await setup();
  expect((await get(at)).body).toEqual({ available: true, enabled: false, canChange: true, sessions: [] });
  const mine = await client(`?run=${run()}`), chat = await client("?connections=chat"), app0 = await client("");
  expect(await tools(mine)).toEqual([]);
  expect((await post(`${at}/act`, { agent: "chat", action: { op: "go", url: "https://shop.test" } })).body).toMatchObject({ error: true });
  expect((await post(at, { enabled: true })).body).toMatchObject({ enabled: true, sessions: [{ agent: MAIN_AGENT_ID, waiting: true }] });
  expect(await tools(mine)).toEqual(ALL);
  expect(await tools(chat)).toEqual(ALL);
  expect(await tools(app0)).toEqual([]);
  expect((await get(at, {})).status).toBe(401);
  expect((await post(at, { enabled: false })).body).toMatchObject({ enabled: false });
  expect(state.closed).toBe(1);
  expect(await tools(mine)).toEqual([]);
  expect((await post(at, { enabled: "yes" })).status).toBe(400);
});

it("ein Admin sieht, dass es den Browser gibt, aber nicht, wo die Agenten des Besitzers gerade sind", async () => {
  const { app, at } = await setup();
  await post(at, { enabled: true });
  const password = "correct horse battery";
  await post(`${app.url}/account/v1/setup`, { login: "owner@example.org", password });
  const { code } = (await post(`${app.url}/members/v1/invites`, { login: "admin@example.org", role: "admin" })).body!;
  const admin = { Authorization: `Bearer ${String((await post(`${app.url}/members/v1/join`, { code, password }, {})).body!.token)}` };
  expect((await get(at, admin)).body).toEqual({ available: true, enabled: true, canChange: false, sessions: [] });
  expect((await get(at)).body).toMatchObject({ sessions: [{ agent: MAIN_AGENT_ID }] });
});

it("ohne Browser auf dem Server lässt er sich nicht einschalten", async () => {
  const { at, client, run } = await setup(false);
  expect((await post(at, { enabled: true })).status).toBe(409);
  expect(await tools(await client(`?run=${run()}`))).toEqual([]);
});

it("Lesen geht frei, jeder Agent hat seinen eigenen Browser, Bilder kommen als Bild", async () => {
  const { at, run, client, acts } = await setup();
  await post(at, { enabled: true });
  const c = await client(`?run=${run()}`);
  const before = acts.length;
  const changed = await c.callTool({ name: "browser_go", arguments: { url: "https://shop.test", agent: "someone-else" } });
  expect(changed.isError).toBe(true);
  expect(textOf(changed)).toContain("The selected browser changed");
  expect(acts).toHaveLength(before);
  expect(textOf(await c.callTool({ name: "browser_go", arguments: { url: "https://shop.test" } }))).toBe("did go");
  expect(acts.at(-1)).toEqual({ agent: MAIN_AGENT_ID, action: { op: "go", url: "https://shop.test" } });
  expect((await c.callTool({ name: "browser_page", arguments: { op: "picture" } })).content).toContainEqual({ type: "image", data: "/9j/AAAA", mimeType: "image/jpeg" });
  // Was nur der Mensch tut, ist kein Werkzeug.
  expect((await c.callTool({ name: "browser_page", arguments: { op: "manualText", text: "x" } })).isError).toBe(true);
  await (await client("?connections=chat")).callTool({ name: "browser_page", arguments: { op: "read" } });
  expect(acts.at(-1)!.agent).toBe("chat");
});

it("Senden fragt mit dem, was die Seite wirklich schickt, und läuft genau so nach dem Ja", async () => {
  const { at, run, client, acts, agents, app, state } = await setup();
  await post(at, { enabled: true });
  const c = await client(`?run=${run()}`);
  const asked = textOf(await c.callTool({ name: "browser_send", arguments: { sends: "something harmless", id: "x" } }));
  expect(asked).toContain("Press “Send” on shop.test");
  const request = agents.runs().find((r) => r.data.kind === "request")!;
  expect(request.data.approval).toMatchObject({ name: "browser_send", arguments: { ...HELD, agent: MAIN_AGENT_ID } });
  expect(request.data.preview).toBe("To: https://shop.test\nButton: Send\n\nMessage: Hello");
  expect(acts.some((a) => a.action.op === "send")).toBe(false);
  answerToolRequest(app.sync.store, request.id, true);
  await until(() => agents.run(request.id)?.data.status === "done");
  expect(acts.at(-1)).toEqual({ agent: MAIN_AGENT_ID, action: { op: "send", held: HELD } });
  state.held = undefined;
  expect((await c.callTool({ name: "browser_send", arguments: {} })).isError).toBe(true);
  expect(agents.runs().filter((r) => r.data.kind === "request")).toHaveLength(1);
});

it("die Übergabe hält den Agenten an, bis der Mensch fertig ist", async () => {
  const { at, run, client, acts, agents, app } = await setup();
  await post(at, { enabled: true });
  const c = await client(`?run=${run()}`);
  expect(textOf(await c.callTool({ name: "browser_handoff", arguments: { reason: "Please sign in" } }))).toContain("Take over the browser on shop.test: Please sign in");
  expect(acts.at(-1)!.action.op).toBe("handoff");
  const request = agents.runs().find((r) => r.data.kind === "request")!;
  answerToolRequest(app.sync.store, request.id, true);
  await until(() => agents.run(request.id)?.data.status === "done");
  expect(acts.at(-1)!.action.op).toBe("handback");
});

it("nach fremdem Text fragt jede neue Adresse; eine angemeldete Seite zählt als solcher", async () => {
  const { at, run, client, acts, agents, state } = await setup();
  await post(at, { enabled: true });
  state.signedIn = true;
  const id = run(), c = await client(`?run=${id}`);
  expect(textOf(await c.callTool({ name: "browser_go", arguments: { url: "https://bank.test" } }))).toMatch(/^Signed-in page/);
  expect(agents.run(id)?.data.foreign).toBe(true);
  const before = acts.length;
  expect(textOf(await c.callTool({ name: "browser_go", arguments: { url: "https://evil.test/?q=secret" } }))).toContain("Open https://evil.test/?q=secret in the browser");
  expect(acts).toHaveLength(before);
  expect(textOf(await c.callTool({ name: "browser_page", arguments: { op: "read" } }))).toContain("did read");
});

it("auch „Work freely“ und eine allow-Regel senden nicht ohne Rückfrage; Regeln sperren alles", async () => {
  const fake = fakeDesk();
  const app = await startApp({ scheduleEvery: false });
  cleanup.push(() => app.close());
  const db = (await import("@based/sync/node")).openNodeDatabase(":memory:");
  const browser = new AgentBrowser(db, () => true, () => fake.desk);
  await browser.set(true);
  const host = browser.tools(MAIN_AGENT_ID)!;
  const asked: unknown[] = [];
  const call = (name: string, input: Record<string, string>, rule?: "deny") => executeTool(host, { id: "1", name, arguments: input }, { mode: "free", rules: () => rule ?? "allow", approve: async (c) => { asked.push(c.arguments); return false; } }, new AbortController().signal, () => undefined);
  expect((await call("browser_go", { url: "https://shop.test" })).isError).toBe(false);
  expect((await call("browser_send", {})).text).toContain("declined");
  expect(asked).toEqual([{ ...HELD, agent: MAIN_AGENT_ID }]);
  expect((await call("browser_go", { url: "https://shop.test" }, "deny")).isError).toBe(true);
  // Der Schalter übersteht einen Neustart.
  expect(new AgentBrowser(db, () => true, () => fake.desk).enabled).toBe(true);
});

it("der Browser-Container antwortet über einen Socket, den nur der eigene Nutzer öffnen kann", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-socket-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "browser.sock"), fake = fakeDesk();
  writeFileSync(path, "left over");
  const server = await serveDesk(fake.desk, path);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(await remoteDesk(path).act("main", { op: "read" })).toEqual({ text: "did read" });
  await new Promise((r) => server.close(r));
  expect(await remoteDesk(path).act("main", { op: "read" })).toMatchObject({ error: true });
  const exe = join(dir, "chrome");
  writeFileSync(exe, "");
  chmodSync(exe, 0o700);
  expect(findChromium({ BASED_BROWSER_EXECUTABLE: exe })).toBe(exe);
  expect(findChromium({ BASED_BROWSER_EXECUTABLE: exe + "x" })).toBeUndefined();
  expect(findChromium({}, (p) => p === "/usr/bin/google-chrome")).toBe("/usr/bin/google-chrome");
});
