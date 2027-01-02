// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Verbindungen, Freigabetexte und Laufzeit des Chats, wenn etwas dazwischenkommt: eine Ablage, die nicht schreibt, ein
// Server, der wechselt, zwei Chats zugleich.
import { connectionFromCatalog, MCP_CATALOG, oauthRefFor, type ChatPart, type ToolHost } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SharedAccountsClient, SharedGrant, SharedState } from "../connections/shared.js";
import type { RequestState, Review } from "../inbox/approval.js";
import { prompts } from "../shell/prompts.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import type { StoreClient } from "../worker/client.js";
import { StepRow } from "./ChatMessages.js";
import { McpRuntime, type ConnectionsBackend } from "./mcp.js";
import { requestGroups } from "./requests.js";
import { chatController, recordChatRun } from "./runtime.js";
import { ServerRuntime } from "./serverRuntime.js";
import { approvalDetail, stepTarget, waitingTarget } from "./steps.js";

const loading = vi.hoisted(() => ({ computer: [] as ((host: unknown) => void)[] }));
vi.mock("./privateActionsClient.js", () => ({ chatPrivateTools: async () => undefined }));
vi.mock("./stations.js", () => ({ connectedTools: async () => undefined }));
vi.mock("../drive/computerTools.js", () => ({ computerTools: () => new Promise((resolve) => { loading.computer.push(resolve); }) }));
vi.mock("../drive/cloud.js", async (original) => ({ ...await original<typeof import("../drive/cloud.js")>(), kDriveStatus: async () => undefined }));
vi.mock("./web.js", () => ({ loadWebAccess: async () => ({}), setTestWebApi: () => undefined, webApiNow: () => undefined, webTools: () => undefined }));
vi.mock("../calendar/bookingTools.js", () => ({ bookingTools: () => undefined, loadBookingTools: async () => undefined }));

const open: McpRuntime[] = [];
afterEach(async () => { for (const rt of open.splice(0)) await rt.close(); vi.unstubAllGlobals(); });

const url = "https://tracker.example/mcp";
const tracker = { name: "Tracker", transport: "http" as const, url };

/** Ein MCP-Server, der jedes Token annimmt; `sent` sind die Werkzeugaufrufe. */
function service() {
  const sent: string[] = [];
  const fetchImpl = (async (_: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "POST") return new Response(null, { status: 405 });
    const msg = JSON.parse(String(init.body)) as { id?: number; method: string; params?: { name: string } };
    if (msg.id === undefined) return new Response(null, { status: 202 });
    if (msg.method === "tools/call") sent.push(msg.params!.name);
    const result = msg.method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }
      : msg.method === "tools/list" ? { tools: [{ name: "create_file", inputSchema: { type: "object" } }] } : { content: [{ type: "text", text: "ok" }] };
    return Response.json({ jsonrpc: "2.0", id: msg.id, result });
  }) as typeof fetch;
  return { sent, fetch: fetchImpl };
}

/** Der Zugang zum Based-Server, nur so viel, wie die Laufzeit davon braucht. */
function sharedServer() {
  const rows = new Map<string, { url: string; grant: SharedGrant }>();
  const state = { offline: false, url: "https://based.example", refresh: async () => undefined as void, onPut: async () => undefined as void };
  const getState = (): SharedState => ({ available: true, manage: true, drive: true, unreachable: false, models: [], calendars: [],
    connections: [...rows].map(([id, r]) => ({ id, url: r.url, auth: r.grant.auth, signIn: false, at: 1 })) });
  const client = {
    getState, subscribe: () => () => undefined, canShare: () => true, url: () => state.url, refresh: () => state.refresh(),
    find: (c: { id: string; data: { url?: string } }) => getState().connections.find((x) => x.id === c.id && x.url === c.data.url),
    fetchFor: () => async () => new Response(null, { status: 405 }),
    putConnection: async (id: string, at: string, grant: SharedGrant) => { rows.set(id, { url: at, grant }); await state.onPut(); },
    removeConnection: async (id: string) => { if (state.offline) throw new Error("Your Based server could not be reached. Try again."); rows.delete(id); },
  } as unknown as SharedAccountsClient;
  return { rows, state, client };
}

function setup(shared?: SharedAccountsClient) {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const host = new AgentHost(store);
  const fail = { op: "" };
  /** Hält das Schreiben eines Records an, bis der Test es weiterlässt. */
  const hold = { update: async (_: AgentAction) => undefined as void };
  const backend = { agents: async (a: AgentAction) => {
    if (a.op === "updateConnection") await hold.update(a);
    if (a.op === fail.op) throw new Error("This workspace is read-only.");
    return structuredClone(await host.handle(a));
  } } as unknown as ConnectionsBackend;
  const secrets = new SecretStore(memoryKV());
  const set = secrets.setSecret.bind(secrets);
  /** Ablage, die gerade nichts schreibt oder löscht. */
  const vault = { broken: false };
  secrets.setSecret = async (name, value) => { if (vault.broken) throw new Error("Storage is not available."); await set(name, value); };
  const mcp = service();
  const rt = new McpRuntime(backend, () => secrets, mcp.fetch, {}, shared);
  open.push(rt);
  return { rt, secrets, vault, fail, hold, mcp, backend };
}

describe("saving a connection", () => {
  it("adds nothing when the token cannot be stored", async () => {
    const { rt, vault } = setup();
    vault.broken = true;
    await expect(rt.add(tracker, "good")).rejects.toThrow("Storage is not available.");
    await rt.refresh();
    expect(rt.getState().connections).toEqual([]);
  });

  it("changes the name and the token together or not at all", async () => {
    const { rt, vault, fail, secrets } = setup();
    const c = await rt.add(tracker, "good");
    vault.broken = true;
    await expect(rt.update(c.id, { name: "Renamed" }, "fresh")).rejects.toThrow("Storage is not available.");
    vault.broken = false;
    await rt.refresh();
    expect(rt.getState().connections[0]!.name).toBe("Tracker");
    fail.op = "updateConnection";
    await expect(rt.update(c.id, { name: "Renamed" }, "fresh")).rejects.toThrow("read-only");
    expect(await secrets.getSecret(c.data.secretRef!)).toBe("good");
    fail.op = "";
    await rt.update(c.id, { name: "Renamed" }, "fresh");
    expect(rt.getState().connections[0]!.name).toBe("Renamed");
    expect(await secrets.getSecret(c.data.secretRef!)).toBe("fresh");
  });

  it("checks a change before the server replaces the shared sign-in", async () => {
    const server = sharedServer(), { rt } = setup(server.client);
    const c = await rt.add(tracker, "good", true);
    await expect(rt.update(c.id, { name: " ", url: "https://other.example/mcp" }, "fresh")).rejects.toThrow();
    expect(server.rows.get(c.id)).toMatchObject({ url, grant: { token: "good" } });
  });

  it("leaves the shared sign-in alone when the workspace takes no changes", async () => {
    const server = sharedServer(), { rt, fail } = setup(server.client);
    const c = await rt.add(tracker, "good", true);
    fail.op = "updateConnection";
    await expect(rt.update(c.id, { url: "https://other.example/mcp" }, "fresh")).rejects.toThrow("read-only");
    expect(server.rows.get(c.id)).toMatchObject({ url, grant: { token: "good" } });
    expect(rt.getState().connections[0]!.data.url).toBe(url);
  });

  it("keeps a newer token when an older change fails late", async () => {
    const { rt, hold, secrets } = setup();
    const c = await rt.add(tracker, "good");
    let refuse!: () => void;
    hold.update = (a) => (a as { patch: { name?: string } }).patch.name === "Older" ? new Promise<void>((_, no) => { refuse = () => no(new Error("The worker stopped.")); }) : Promise.resolve();
    const older = rt.update(c.id, { name: "Older" }, "older");
    await vi.waitFor(() => expect(refuse).toBeDefined());
    await rt.update(c.id, { name: "Newer" }, "newer");
    refuse();
    await expect(older).rejects.toThrow("The worker stopped.");
    expect(await secrets.getSecret(c.data.secretRef!)).toBe("newer");
  });

  it("keeps no token for a connection that was removed meanwhile", async () => {
    const { rt, hold, secrets, backend } = setup();
    const c = await rt.add(tracker, "good");
    hold.update = async () => { await backend.agents({ op: "removeConnection", id: c.id }); };
    await rt.update(c.id, { name: "Renamed" }, "fresh");
    expect(rt.getState().connections).toEqual([]);
    expect(await secrets.getSecret(c.data.secretRef!)).toBeUndefined();
  });

  it("moves the token that is current when sharing ends", async () => {
    const server = sharedServer(), { rt, secrets } = setup(server.client);
    const c = await rt.add(tracker, "good");
    let once = true;
    server.state.onPut = async () => { if (once) { once = false; await secrets.setSecret(c.data.secretRef!, "fresh"); } };
    await rt.share(c.id);
    expect(server.rows.get(c.id)!.grant).toMatchObject({ token: "fresh" });
    expect(await secrets.getSecret(c.data.secretRef!)).toBeUndefined();
  });
});

describe("removing or pausing a connection", () => {
  it("disconnects even when the saved token cannot be deleted, says so, and deletes it later", async () => {
    const { rt, vault, secrets } = setup();
    const c = await rt.add(tracker, "good");
    await rt.ready();
    expect(rt.tools()).toBeDefined();
    vault.broken = true;
    await expect(rt.remove(c.id)).rejects.toThrow("Tracker is removed, but its saved sign-in could not be deleted from this device yet.");
    expect(rt.getState().connections).toEqual([]);
    expect(rt.tools()).toBeUndefined();
    vault.broken = false;
    await rt.refresh();
    expect(await secrets.getSecret(c.data.secretRef!)).toBeUndefined();
  });

  it("removes the shared sign-in once the server can be reached again", async () => {
    const server = sharedServer(), { rt } = setup(server.client);
    const c = await rt.add(tracker, "good", true);
    server.state.offline = true;
    await rt.remove(c.id);
    expect(server.rows.size).toBe(1);
    server.state.offline = false;
    await rt.refresh();
    await vi.waitFor(() => expect(server.rows.size).toBe(0));
  });

  it("removes a shared sign-in only from the server it was left on", async () => {
    const server = sharedServer(), { rt } = setup(server.client);
    const c = await rt.add(tracker, "good", true);
    server.state.offline = true;
    await rt.remove(c.id);
    server.state.offline = false;
    server.state.url = "https://other.example";
    await rt.refresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(server.rows.size).toBe(1);
    server.state.url = "https://based.example";
    await rt.refresh();
    await vi.waitFor(() => expect(server.rows.size).toBe(0));
  });

  it("deletes nothing later that belongs to a connection which is back", async () => {
    const server = sharedServer(), { rt, vault, secrets, backend } = setup(server.client);
    const c = await rt.add(tracker, "good");
    vault.broken = true;
    await expect(rt.remove(c.id)).rejects.toThrow("is removed");
    vault.broken = false;
    await backend.agents({ op: "addConnection", id: c.id, input: { ...tracker, withSecret: true } });
    await secrets.setSecret(c.data.secretRef!, "fresh");
    await rt.refresh();
    expect(await secrets.getSecret(c.data.secretRef!)).toBe("fresh");
    await rt.share(c.id);
    server.state.offline = true;
    await rt.remove(c.id);
    server.state.offline = false;
    await backend.agents({ op: "addConnection", id: c.id, input: { ...tracker, withSecret: true } });
    await rt.refresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(server.rows.size).toBe(1);
  });

  it("applies at once, while the server is still answering or when it fails", async () => {
    const server = sharedServer(), { rt } = setup(server.client);
    const c = await rt.add(tracker, "good");
    await rt.ready();
    const tools = rt.tools()!;
    let answer!: () => void;
    server.state.refresh = () => new Promise<void>((resolve) => { answer = resolve; });
    const paused = rt.update(c.id, { enabled: false });
    await vi.waitFor(() => expect(answer).toBeDefined());
    expect(rt.tools()).toBeUndefined();
    expect(await tools.call("mcp__tracker__create_file", {})).toMatchObject({ isError: true });
    answer();
    await paused;
    server.state.refresh = async () => { throw new Error("offline"); };
    await rt.update(c.id, { enabled: true });
    expect(rt.getState().status[c.id]?.status).not.toBe("disabled");
  });
});

it("asks about a Drive change in words, with every value on its own line", async () => {
  const { rt, secrets, mcp } = setup();
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify({ mode: "edit", folders: null }) });
  const c = await rt.add(connectionFromCatalog(MCP_CATALOG.find((e) => e.id === "google-drive")!));
  await secrets.setSecret(oauthRefFor(c.id), JSON.stringify({ tokens: { access_token: "good", token_type: "Bearer" } }));
  await rt.verify(c.id);
  const done = rt.tools()!.call("mcp__google_drive__create_file", { title: "Plan", parentId: "f1", textContent: "One\nTitle: Other", labels: ["a"] });
  await vi.waitFor(() => expect(prompts.current()).toBeDefined());
  const { id, text } = prompts.current()!;
  expect(text.split("\n").slice(0, 5)).toEqual([`Create file in “${c.name}”`, "Title: Plan", "Parent id: f1", "Text content: One", "\u00a0\u00a0\u00a0\u00a0Title: Other"]);
  expect(text).toContain("Labels: [");
  prompts.settle(id, false);
  expect(await done).toEqual({ text: "Cancelled.", isError: true });
  expect(mcp.sent).toEqual([]);
});

describe("what an approval shows", () => {
  const part = (toolName: string, input: ChatPart["input"]): ChatPart => ({ id: "1", kind: "tool", text: "", toolName, detail: "", status: "waiting", provisional: false, input: input! });

  it("names the command that would run, not the agent’s title for it", () => {
    expect(stepTarget(part("Tidy up the build", { kind: "execute", rawInput: { command: "rm -r build" } }))).toBe("rm -r build");
    expect(stepTarget(part("Tidy up", { kind: "execute", rawInput: { command: ["rm", "-r", "build"] } }))).toBe("rm -r build");
    expect(stepTarget(part("rm -r build", { kind: "execute" }))).toBe("rm -r build");
    expect(approvalDetail("Tidy up the build", { kind: "execute", argument: "rm -r build", detail: "{}" })).toBe("rm -r build");
  });

  it("puts that command into the question and its details", () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
    const step = part("Tidy up the build", { kind: "execute" });
    flushSync(() => root.render(createElement(StepRow, { group: { id: "1", label: "Run command", parts: [step] }, undo: undefined, onAnswer: () => undefined,
      approval: { key: "k", call: { id: "1", name: step.toolName, arguments: { kind: "execute", argument: "rm -r build", detail: "{}" } }, resolve: () => undefined } })));
    expect(host.querySelector("[data-testid=request-preview]")?.textContent).toBe("rm -r build");
    expect(host.querySelector("[data-testid=chat-approval]")?.textContent).toContain("Based wants to run command.");
    expect(host.textContent).not.toContain("Tidy up");
    expect(host.querySelector("[data-testid=request-preview]")?.getAttribute("aria-label")).toBe("Command");
    root.unmount(); host.remove();
  });

  it("names the approved call for a waiting step, not what the step says about it", () => {
    const call = (name: string, args: ChatPart["input"]) => ({ call: { id: "1", name, arguments: args! } });
    const tidy = part("Tidy up the build", { kind: "execute" });
    expect(waitingTarget(tidy, call(tidy.toolName!, { kind: "execute", argument: "rm -r build", detail: "{}" }))).toBe("rm -r build");
    expect(waitingTarget(part("mail_send", { subject: "" }), call("mail_send", { subject: "Offer", to: "sam@example.com" }))).toBe("Offer");
    expect(waitingTarget(tidy, undefined)).toBe("Tidy up the build");
  });

  it("shows a command of a single word", () => {
    expect(approvalDetail("ls", { kind: "execute" })).toBe("ls");
    expect(approvalDetail("make", { kind: "execute", rawInput: { command: "make" } })).toBe("make");
  });

  it("counts a page once when two agents ask for it", () => {
    const ask = (id: string, page: string): RequestState => ({ id, title: id, status: "needsYou", page: { title: page, place: "", state: "open" }, review: { id, tool: "trash_page", input: { id: page }, revision: "r" } as unknown as Review });
    const both = requestGroups([ask("a", "p1"), ask("b", "p1"), ask("c", "p2")]);
    expect(both.pages.map((r) => r.id)).toEqual(["a", "c"]);
    expect(both.single.map((r) => r.id)).toEqual(["b"]);
    expect(requestGroups([ask("a", "p1"), ask("b", "p1")])).toMatchObject({ pages: [], single: [{ id: "a" }, { id: "b" }] });
  });
});

describe("the workspace server", () => {
  it("holds queued work after a switch until the new server has answered", async () => {
    let server = { url: "https://one.example", token: "1" };
    const rt = new ServerRuntime({ server: () => server, fetch: async () => Response.json({ executes: false, providers: [] }) });
    await rt.refresh();
    expect(rt.reservesQueue()).toBe(false);
    server = { url: "https://two.example", token: "2" };
    expect(rt.reservesQueue()).toBe(true);
    await rt.refresh();
    expect(rt.reservesQueue()).toBe(false);
  });

  it("does not answer with another subscription when it cannot use the chosen model", () => {
    const rt = new ServerRuntime({ server: () => ({ url: "https://one.example", token: "1" }) });
    const providers = [{ id: "claude" as const, ready: true, summary: "" }];
    rt.note({ providers, model: { ready: true, ref: "someone/new", source: "plan" } });
    expect(rt.serverModel()).toEqual({ fix: expect.stringContaining("choose another model on the server") as string });
    rt.note({ providers });
    expect(rt.serverModel()).toEqual({ ref: "claude/auto", source: "plan" });
  });
});

describe("chat runs", () => {
  it("records a stopped answer as cancelled and an answer that ended in an error as failed", async () => {
    const agents = vi.fn(async () => undefined);
    const record = async (end: Parameters<typeof recordChatRun>[1]["events"][number]) => {
      await recordChatRun({ agents } as unknown as Pick<StoreClient, "agents">, { chatID: "c", prompt: "Hi", events: [end] });
      return (agents.mock.lastCall as unknown as [{ data: { status: string } }])[0].data.status;
    };
    expect(await record({ type: "failed", message: "Stopped.", stopped: true })).toBe("cancelled");
    expect(await record({ type: "result", text: "", isError: true })).toBe("failed");
    expect(await record({ type: "failed", message: "No key" })).toBe("failed");
    expect(await record({ type: "result", text: "Hello", isError: false })).toBe("done");
  });

  it("keeps the tools of one chat while another one prepares, and never goes back to an older state", async () => {
    const client = new Proxy({} as StoreClient, { get: (_, key) => (key === "subscribe" ? () => () => undefined : key === "getState" ? () => ({ ready: false, status: {} }) : async () => []) });
    const { hooks } = chatController(client);
    const host = (name: string): ToolHost => ({ specs: [{ name, description: "", inputSchema: {} }], isWrite: () => false, call: async () => ({ text: "", isError: false }) });
    const names = () => hooks.tools?.()?.specs.map((s) => s.name).filter((n) => n.startsWith("computer_")) ?? [];
    const prepare = async () => {
      const before = loading.computer.length;
      // Ein Modell auf diesem Gerät: Namen zum Schwärzen braucht es nicht.
      const done = hooks.prepare!("Hi", { chatID: "c", reach: "local", signal: new AbortController().signal }).catch(() => undefined);
      await vi.waitFor(() => expect(loading.computer.length).toBe(before + 1));
      return async (host: ToolHost) => { loading.computer[before]!(host); await done; };
    };
    await (await prepare())(host("computer_first"));
    expect(names()).toEqual(["computer_first"]);
    const older = await prepare(), newer = await prepare();
    expect(names()).toEqual(["computer_first"]);
    await newer(host("computer_newer"));
    expect(names()).toEqual(["computer_newer"]);
    await older(host("computer_older"));
    expect(names()).toEqual(["computer_newer"]);
  }, 20_000);
});
