// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Jede Stelle, an der ein Lauf eine persönliche Verbindung bekommt, einzeln: mit und ohne Anteil eines anderen Kontos.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRunner, AgentStore, ChatStore, CHECK_IN_ID, CHECK_IN_ROLE, MAIN_AGENT_ID, readBriefing, ScriptedEngine, type ChatRequest, type ToolHost } from "@based/brain";
import { afterEach, expect, it, vi } from "vitest";
import { ServerAgents, type ServerAgentConfig } from "../src/agent-engine.js";
import { ROUTINE_UNCLEAR, storeRunBackend } from "../src/scheduler.js";
import { SharedAccounts } from "../src/shared-accounts.js";
import { SharedConnectionTools } from "../src/shared-tools.js";
import { stationConfig } from "../src/stations/config.js";
import { StationHost } from "../src/stations/host.js";
import { companion } from "../src/stations/transport.js";
import { FakeMailTransport } from "../src/mail/index.js";
import { auth, post, startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";
import { access, apps, callTool, RUN, say, type App } from "./run-helpers.js";

const dirs: string[] = [], servers: Server[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) server.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = (name: string) => { const dir = mkdtempSync(join(tmpdir(), name)); dirs.push(dir); return dir; };
const listen = async (server: Server) => {
  servers.push(server.listen(0, "127.0.0.1"));
  await once(server, "listening");
  return (server.address() as { port: number }).port;
};
const tool = (name: string): ToolHost => ({ specs: [{ name, description: name, inputSchema: { type: "object", properties: {} } }], isWrite: () => false, call: async () => ({ text: "", isError: false }) });
/** Ein anderes Konto hat am Auftrag mitgeschrieben. */
const foreign = (app: App, id: string) => app.sync.persistence.db.run("INSERT INTO server_run_source(id, account) VALUES (?, 'somebody')", [id]);

const AGENT = "00000000-0000-4000-8000-0000000A6E17";
const TOKEN = "t".repeat(43);

function cloud() {
  const path = join(folder("based-guard-cloud-"), "Quotes");
  mkdirSync(path);
  return async () => [{ path, provider: "icloud" as const, backgroundAgents: [MAIN_AGENT_ID, AGENT] }];
}
function accounts() {
  const shared = new SharedAccounts();
  vi.spyOn(shared, "kDrive").mockReturnValue({ agents: true, chat: true } as unknown as ReturnType<SharedAccounts["kDrive"]>);
  return shared;
}

it("gives folders, devices, private actions, services, drive, browser and sign-ins only to the owner's own run", async () => {
  const directory = folder("based-guard-");
  const station = stationConfig.parse({ directory, token: TOKEN, grants: [{ id: AGENT, origins: ["https://unit.test"] }] });
  const stations = join(directory, "registry"), actions = join(directory, "bridge");
  let asked = 0, looked = 0;
  const folders = cloud();
  const broker = createServer((_req, res) => { asked++; res.end(JSON.stringify({ actions: [{ id: "verify", title: "Verify", fields: [], destination: "GET https://api.test/status" }] })); });
  writeFileSync(stations, JSON.stringify([{ id: "mac", name: "Mac", url: "http://127.0.0.1:" + await listen(companion(station, new StationHost(station))), token: TOKEN, agents: [AGENT] }]), { mode: 0o600 });
  writeFileSync(actions, JSON.stringify({ port: await listen(broker), ownerOrigin: "https://approve.test", token: TOKEN, clients: [] }), { mode: 0o600 });

  const app = await startApp({ scheduleEvery: false, mail: false });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store);
  agents.saveMain(d => { d.permissions = { mode: "free", rules: "" }; });
  const agentID = agents.createAgent({ name: "Helper" }, AGENT).id;
  const services = vi.fn(async () => tool("mcp__notes__read"));
  const bodies: string[] = [], next: (() => Response)[] = [];
  let personal = true;
  const engine = new ServerAgents(store, {
    env: { BASED_ANTHROPIC_API_KEY: "sk-test", BASED_STATIONS_FILE: stations, BASED_PRIVATE_ACTIONS_FILE: actions },
    fetch: (async (_url: unknown, init?: { body?: unknown }) => { bodies.push(String(init?.body ?? "")); return next.shift()?.() ?? say("Done."); }) as unknown as NonNullable<ServerAgentConfig["fetch"]>,
    cloudRoots: () => { looked++; return folders(); }, shared: accounts(), browser: { tools: () => tool("browser_page") } as unknown as NonNullable<ServerAgentConfig["browser"]>,
    connections: { host: services } as unknown as SharedConnectionTools,
    // `limit` lets everything through here, so that each place has to hold by itself.
    access: { personal: () => personal, limit: (_run, host) => host },
  }).engine();
  const offered = async () => {
    const id = agents.createRun({ ...RUN, agentID, status: "queued" }).id;
    await new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(store)), engine }).tick();
    await until(() => agents.run(id)!.data.status === "done", "run to end");
    return (JSON.parse(bodies.at(-1)!) as { tools: { name: string }[] }).tools.map(t => t.name);
  };
  const PERSONAL = [/^computer_list$/, /^device_status$/, /^private_request$/, /^mcp__notes__read$/, /^cloud_drive_/, /^browser_page$/, /^secret_list$|^secrets?_/];
  const mine = await offered();
  expect(PERSONAL.filter(name => !mine.some(n => name.test(n)))).toEqual([]);
  // A part that is added while the run is going counts from the next call on.
  next.push(() => callTool("t1", "computer_list", {}));
  await offered();
  expect(bodies.at(-1)).toContain("Quotes");
  next.push(() => { personal = false; return callTool("t1", "computer_list", {}); });
  await offered();
  expect(bodies.at(-1)).not.toContain("Quotes");
  const calls = [services.mock.calls.length, asked, looked];
  expect(calls.map(Boolean)).toEqual([true, true, true]);
  const theirs = await offered();
  expect(theirs).toContain("search");
  expect(theirs.filter(n => PERSONAL.some(name => name.test(n)))).toEqual([]);
  // Not even asked for: no device and no service hears about such a run.
  expect([services.mock.calls.length, asked, looked]).toEqual(calls);
});

it("keeps folders and services out of a subscription run another account had a part in", async () => {
  const services = vi.spyOn(SharedConnectionTools.prototype, "host").mockResolvedValue(tool("mcp__notes__read"));
  const app = await startApp({ scheduleEvery: false, mail: false, runFolders: cloud(), shared: accounts() });
  apps.push(app);
  const agents = new AgentStore(app.sync.store);
  const own = agents.createRun({ ...RUN, status: "running" }).id, theirs = agents.createRun({ ...RUN, status: "running" }).id;
  foreign(app, theirs);
  const names = async (run: string) => ((await post(app.url + "/mcp?run=" + run, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { ...auth, Accept: "application/json, text/event-stream" }))
    .body as { result: { tools: { name: string }[] } }).result.tools.map(t => t.name);
  const mine = await names(own);
  for (const name of ["computer_list", "mcp__notes__read", "cloud_drive_list"]) expect(mine).toContain(name);
  const calls = services.mock.calls.length, others = await names(theirs);
  expect(others).toContain("search");
  expect(others.filter(n => /^computer_|^mcp__|^cloud_drive_|^secret/.test(n))).toEqual([]);
  expect(services.mock.calls.length).toBe(calls);
});

async function withMail(prompt: string, script: () => void = () => {}) {
  const transport = new FakeMailTransport(), box = transport.mailbox(ME);
  const model = Object.assign(new ScriptedEngine({ script: (_: ChatRequest) => { script(); return [{ text: JSON.stringify({ draft: "", summary: "Anna asks.", task: "" }) }]; } }), { modelRef: "chatgpt/auto" });
  const app = await startApp({ scheduleEvery: false, mail: { transport, pollMs: 20, retryMs: 10 }, agentEngine: () => () => model });
  apps.push(app);
  const agents = new AgentStore(app.sync.store);
  agents.saveMain(d => { d.permissions.mode = "free"; });
  const routine = agents.createSchedule("Reply", "", prompt, { trigger: { kind: "event", event: "mail.received", titleContains: "Plan" } }).id;
  await app.mail.addAccount(accountInput());
  await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  return { app, agents, routine, deliver: () => box.deliver({ from: "anna@example.org", subject: "Plan", text: "Lunch?", date: Date.now() }) };
}

it("reads mail into a briefing only for the owner's own check-in", async () => {
  const { app, agents, deliver } = await withMail("Nothing.");
  agents.setCheckIn({ enabled: true, everyHours: 1 }, "Europe/Vienna");
  await deliver();
  const noon = new Date().setUTCHours(12, 0, 0, 0); // never in the quiet hours
  const briefing = async (mark: boolean) => {
    const run = agents.createRun({ ...RUN, kind: "schedule", scheduleID: CHECK_IN_ID, role: CHECK_IN_ROLE, status: "running", lease: { owner: "local", until: agents.store.now() + 600 } }).id;
    if (mark) foreign(app, run);
    return JSON.stringify(await readBriefing(app.sync.store, run, noon));
  };
  const spy = vi.spyOn(app.mail, "threads");
  const mine = await briefing(false), read = spy.mock.calls.length;
  expect(read).toBeGreaterThan(0);
  expect(mine).toBeDefined();
  await briefing(true);
  expect(spy.mock.calls.length).toBe(read);
});

it("starts a mail routine only while it is the owner's alone", async () => {
  const { app, agents, routine, deliver } = await withMail("Sum it up.");
  const event = { messageId: "1", key: "one", accountID: "a", account: ME, subject: "Plan", from: { address: "anna@example.org" } };
  const [fire] = app.scheduler.mailRules(event);
  expect(fire?.routineID).toBe(routine);
  foreign(app, routine);
  expect(app.scheduler.mailRules(event)).toEqual([]);
  // Also when the change came between the arrival of the mail and its delivery to the routine.
  expect(app.scheduler.deliverMail({ ...fire!, mail: event })).toBeUndefined();
  await deliver();
  await until(async () => (await app.mail.folders()).some(f => f.role === "inbox" && f.total > 0), "mail to arrive");
  expect(agents.runs()).toEqual([]);
});

it("never shows a message to a triage run another account had a part in", async () => {
  let asked = 0;
  const { app, agents, deliver } = await withMail("[mail:triage] Summarise.", () => { asked++; });
  await deliver();
  const run = (await until(() => agents.runs()[0], "triage run")).id;
  foreign(app, run);
  await app.scheduler.cycle();
  await until(() => agents.run(run)!.data.status === "failed", "triage run to stop");
  expect(agents.run(run)!.data.result).toContain("another account");
  expect(asked).toBe(0);
});

it("tells the owner once about routines whose change an older version did not describe", async () => {
  const db = join(folder("based-guard-db-"), "workspace.sqlite");
  const open = async () => { const app = await startApp({ db, scheduleEvery: 3_600_000, mail: false }); return { app, agents: new AgentStore(app.sync.store) }; };
  const first = await open();
  const moved = first.agents.createSchedule("Digest", "every 10m", "Read the mail.").id, own = first.agents.createSchedule("Weather", "every 10m", "Look outside.").id;
  // As main left it: an admin had moved the next date, the newer tables do not exist.
  const sql = first.app.sync.persistence.db;
  const columns = sql.all("PRAGMA table_info(member_accounts)").map(c => String(c.name));
  const values = columns.map(c => c === "role" ? "'admin'" : c === "id" ? "'helper'" : c === "login" ? "'helper@example.org'" : "0");
  sql.exec(`INSERT INTO member_accounts(${columns.join(", ")}) VALUES (${values.join(", ")})`);
  sql.run("INSERT INTO server_run_access(id, account) VALUES (?, 'helper')", [moved]);
  for (const table of ["server_run_source", "server_routine_unclear"]) sql.exec("DROP TABLE " + table);
  await first.app.close();
  for (let i = 0; i < 2; i++) {
    const { app, agents } = await open();
    const notes = agents.runs().filter(r => r.data.result === ROUTINE_UNCLEAR);
    expect(notes.map(r => r.data.scheduleID)).toEqual([moved]);
    expect([access(app).personal(moved), access(app).personal(own)]).toEqual([false, true]);
    await app.close();
  }
});
