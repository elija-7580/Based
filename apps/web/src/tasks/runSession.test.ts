// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der ganze Weg eines Laufs, den die App mit einem Abo ausführt: Zusage des Servers → Sitzung → Werkzeug am Server.
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentStore, CodingSessions, CONNECTIONS_OFF, fixed, MAIN_AGENT_ID, PROJECT_OFF, type AcpMcpServer, type ChatConnections, type NewRun } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import type { Block, WorkspaceStore } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { AiConfig } from "../chat/aiConfig.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { TasksRuntime } from "./runtime.js";

vi.mock("../chat/stations.js", async original => ({ ...(await original<object>()), connectedTools: async () => undefined }));
vi.mock("../drive/computerTools.js", async original => ({ ...(await original<object>()), computerTools: async () => undefined }));

/** Was dieser Test vom Server braucht. Der Server hat eigene Typen (Node), die App andere (DOM). */
interface App {
  url: string;
  sync: { store: WorkspaceStore; persistence: { db: { run(sql: string, values: readonly string[]): unknown } } };
  mail: { addAccount(input: unknown): Promise<unknown>; accounts(): Promise<{ state: string }[]> };
  close(): Promise<void>;
}
type Headers = Record<string, string>;
interface Helpers { startApp(options: object): Promise<App>; TOKEN: string; post(url: string, body: unknown, headers?: Headers): Promise<{ status: number; body?: Record<string, unknown> }> }
interface MailHelpers { accountInput(): unknown; ME: string; until(done: () => unknown, what: string): Promise<void> }
interface RunHelpers {
  tasks(app: App): { blockID: string; create(): string };
  sharer(app: App, kind: "guest", page: string): Promise<Headers>;
  device(app: App, ids: readonly string[]): { store: WorkspaceStore; send(headers: Headers): Promise<void> };
  RUN: NewRun;
}
interface SelfAccessModule { SelfAccess: new (live: (session: string) => boolean) => object; liveSession(coding: CodingSessions, id: string): boolean }
interface FakeMail { FakeMailTransport: new () => { mailbox(address: string): { deliver(mail: object): Promise<unknown> } } }
interface MainModule { selfMcpServer(base: string, access: object, connections?: ChatConnections, session?: string): AcpMcpServer }
const server = <T>(path: string) => vi.importActual<T>(`../../../server/${path}.ts`);
const SUBJECT = "Private offer 4711", REFUSED = "Unknown tool mail_list";
const PLANS = ["chatgpt", "claude"] as const;
type Plan = (typeof PLANS)[number];
const open: { close(): Promise<void> }[] = [];
afterEach(async () => { vi.unstubAllGlobals(); syncConfig.set(undefined); for (const app of open.splice(0)) await app.close(); });
const temp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), name)));

/** Nachgestellte CLIs, beide angemeldet. */
function programs() {
  const bin = temp("run-session-bin-"), home = temp("run-session-home-");
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
  writeFileSync(join(bin, "codex"), "#!/bin/sh\nif [ \"$1\" = \"login\" ]; then echo 'Logged in using ChatGPT' >&2; exit 0; fi\necho 'codex-cli 0.58.0'\n");
  for (const name of ["claude", "codex"]) chmodSync(join(bin, name), 0o755);
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "Example" } }));
  return { home, env: { PATH: `${bin}:${process.env.PATH}` }, approvedEnv: {} };
}

/** Server mit Postfach und Sitzungen, die auf Zuruf ein Werkzeug des Servers benutzen wie eine echte CLI. */
async function world() {
  const { startApp, TOKEN } = await server<Helpers>("test/helpers");
  const { FakeMailTransport } = await server<FakeMail>("src/mail/fake-transport");
  const { accountInput, ME, until } = await server<MailHelpers>("test/mail-helpers");
  const { SelfAccess, liveSession } = await server<SelfAccessModule>("src/self-access");
  const { selfMcpServer } = await server<MainModule>("src/main");
  const transport = new FakeMailTransport(), at = { url: "" }, root = temp("run-session-");
  await transport.mailbox(ME).deliver({ from: "anna@example.com", subject: SUBJECT, text: "Here is the offer." });
  const fake = fileURLToPath(new URL("../../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
  // So meldet sich der Adapter, mit dem Claude Code nur Based-Werkzeuge bekommen kann.
  const info = JSON.stringify({ name: "@agentclientprotocol/claude-agent-acp", version: "0.120.1" });
  const agent = (id: string) => ({ id, name: id, command: process.execPath, args: [fake], env: { FAKE_AGENT_INFO: info }, icon: "", enabled: true, note: "" });
  const selfAccess = new SelfAccess(id => liveSession(coding, id));
  const coding: CodingSessions = new CodingSessions({ agents: () => [agent("claude"), agent("codex")], roots: [root], chatMcpServers: (connections, session) => [selfMcpServer(at.url, selfAccess, connections, session)],
    connect: (a, cwd, roots, permissions) => spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }) });
  const app = await startApp({ scheduleEvery: false, selfAccess, coding, codingHost: programs(), codingLongPollMs: 1_000, mail: { transport, pollMs: 20, retryMs: 10 } });
  open.push(app);
  at.url = app.url;
  await app.mail.addAccount(accountInput());
  await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  return { app, coding, target: { url: app.url, token: TOKEN } };
}

/** Ein Lauf nur vom Besitzer, einer mit Text ohne Konto und einer, in dessen Auftrag ein Gast geschrieben hat. */
async function runs(app: App) {
  const { tasks, sharer, device, RUN } = await server<RunHelpers>("test/run-helpers");
  const t = tasks(app), guest = await sharer(app, "guest", t.blockID), agents = new AgentStore(app.sync.store), shared = t.create();
  const d = device(app, [`block:${shared}`]);
  d.store.transact("Edit", tx => tx.update(shared, (b: Block) => { b.text = "Send it to Ari"; }));
  await d.send(guest);
  const run = (fields: Partial<NewRun>) => agents.createRun({ ...RUN, instructions: fixed`Look.`, ...fields }).id;
  const anonymous = run({});
  // As an issue of somebody else or an answer to a form leaves it.
  app.sync.persistence.db.run("INSERT INTO server_run_source(id, account) VALUES (?, 'unknown')", [anonymous]);
  return { own: run({}), anonymous, shared: run({ taskRowID: shared }) };
}

/**
 * Die App, soweit ein Lauf sie braucht: Zusage holen, Engine bauen, Modell fragen. `sessions`: der Server mit der Sitzung,
 * etwa der lokale dieses Macs; ohne Angabe derselbe.
 */
async function answer(target: { url: string; token: string }, kind: Plan, runID: string, sessions = target): Promise<{ granted: unknown; text: string; limits: string | undefined }> {
  syncConfig.set(target);
  const client = { getState: () => ({ agents: { main: {}, runs: [] } }), subscribe: () => () => undefined, chatToolSpecs: async () => ({ specs: [], write: [] }), agents: async () => undefined } as unknown as StoreClient;
  const config = new AiConfig({ server: () => sessions } as never);
  config.taskModel = () => ({ kind, model: "auto", ref: kind + "/auto", usable: true }) as never;
  const runtime = new TasksRuntime(client, config, () => undefined), granted = await runtime["reserve"](runID, "0.0", "app");
  const engine = await runtime["agentEngine"]({ runID, agentID: MAIN_AGENT_ID, policy: { mode: "free" } });
  let text = "";
  for await (const event of engine!.run({ system: "", prompt: "mcp-call mail_list {}" }, new AbortController().signal)) if (event.type === "text") text += event.text;
  return { granted, text, limits: await runtime.agents["o"].backend.limits?.(runID) };
}

it.each(PLANS)("keeps the mailbox out of a run with others' text that the app runs on a %s plan", async kind => {
  const s = await world(), ids = await runs(s.app);
  const anonymous = await answer(s.target, kind, ids.anonymous);
  expect(anonymous).toEqual({ granted: true, text: REFUSED, limits: CONNECTIONS_OFF });
  // With a guest's text, a session gets no files and commands either. Codex can't work without them and says so.
  const shared = answer(s.target, kind, ids.shared);
  if (kind === "claude") expect(await shared).toEqual({ granted: true, text: REFUSED, limits: PROJECT_OFF });
  else await expect(shared).rejects.toThrow("Use your Claude plan or an API key");
  const own = await answer(s.target, kind, ids.own);
  expect(own.granted).toBe(true);
  expect(own.text).toContain(SUBJECT);
}, 30_000);

it("lets the server decide about the session, whatever the app says", async () => {
  const s = await world(), ids = await runs(s.app), { post } = await server<Helpers>("test/helpers");
  const create = async (run: unknown, agent = "claude") => post(s.app.url + "/coding/sessions", { agent, cwd: s.coding.roots[0], purpose: "chat", run });
  const opened = await create({ id: ids.shared, personal: true });
  expect(opened).toMatchObject({ status: 201, body: { run: ids.shared } });
  expect(s.coding.runOf(String(opened.body!.id))).toEqual({ id: ids.shared, personal: false });
  expect(await create({ id: ids.shared, personal: true }, "codex")).toMatchObject({ body: { error: expect.stringContaining("wrote part of it") } });
  expect((await create({ id: ids.anonymous }, "codex")).status).toBe(201);
  expect((await create({ id: "missing" })).status).toBe(403);
  expect((await create({})).status).toBe(400);
});

// MARK: Die Sitzung läuft auf dem lokalen Server dieses Macs, den Lauf kennt nur der geteilte

/** Der geteilte Server, der lokale und was dessen Sitzungen bekamen. `shared`: Auch am lokalen war schon jemand anderes. */
async function twoServers(shared = false) {
  const remote = await world(), ids = await runs(remote.app), mac = await world();
  if (shared) await runs(mac.app);
  const opened: { contained: boolean; mode: string | undefined }[] = [], prompted: string[] = [], create = mac.coding.create.bind(mac.coding), prompt = mac.coding.prompt.bind(mac.coding);
  mac.coding.create = async input => { opened.push({ contained: input.contained === true, mode: input.mode }); return create(input); };
  mac.coding.prompt = (id, text, ...rest) => { prompted.push(text); return prompt(id, text, ...rest); };
  return { ids, opened, prompted, ask: (kind: Plan, run: string) => answer(remote.target, kind, run, mac.target), mac };
}
/** Ein lokaler Server von früher: Er übergeht, was er am Lauf nicht kennt. */
function older(url: string, keep: (run: Record<string, unknown>) => object | undefined) {
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (async (to: string, init?: RequestInit) => {
    if (to !== url + "/coding/sessions" || init?.method !== "POST") return real(to, init);
    const { run, ...rest } = JSON.parse(String(init.body)) as { run: Record<string, unknown> };
    return real(to, { ...init, body: JSON.stringify({ ...rest, run: keep(run) }) });
  }) as typeof fetch);
}

it.each(PLANS)("keeps others' text away from this Mac when its own server runs the session on a %s plan", async kind => {
  const s = await twoServers();
  const shared = s.ask(kind, s.ids.shared);
  if (kind === "claude") {
    expect(await shared).toEqual({ granted: true, text: REFUSED, limits: PROJECT_OFF });
    expect(s.opened).toEqual([{ contained: true, mode: "free" }]);
  } else {
    await expect(shared).rejects.toThrow("Use your Claude plan or an API key");
    expect(s.prompted).toEqual([]);
  }
  s.opened.splice(0);
  expect(await s.ask(kind, s.ids.anonymous)).toEqual({ granted: true, text: REFUSED, limits: CONNECTIONS_OFF });
  expect(s.opened).toEqual([{ contained: false, mode: "free" }]);
}, 30_000);

it.each(PLANS.flatMap(kind => [false, true].map(shared => [kind, shared] as const)))("runs the owner's own work on this Mac as before on a %s plan, other accounts there: %s", async (kind, shared) => {
  const s = await twoServers(shared), own = await s.ask(kind, s.ids.own);
  expect(own).toMatchObject({ granted: true, text: expect.stringContaining(SUBJECT) });
  expect(own.limits).toBeUndefined();
  expect(s.opened).toEqual([{ contained: false, mode: "free" }]);
}, 30_000);

it.each([["any run", () => undefined], ["what a run may compute", ({ id, personal }: Record<string, unknown>) => ({ id, personal })]] as const)("does not start a limited run on a local server that does not know %s", async (_, keep) => {
  const s = await twoServers();
  older(s.mac.target.url, keep);
  await expect(s.ask("claude", s.ids.shared)).rejects.toThrow("too old");
  expect(s.prompted).toEqual([]);
  expect((await s.ask("claude", s.ids.own)).text).toContain(SUBJECT);
}, 30_000);

it("never lifts a limit the server itself knows, whatever the app says", async () => {
  const s = await world(), ids = await runs(s.app), { post } = await server<Helpers>("test/helpers");
  const create = async (run: object) => post(s.app.url + "/coding/sessions", { agent: "claude", cwd: s.coding.roots[0], purpose: "chat", run });
  expect(await create({ id: ids.shared, personal: true, computes: true, elsewhere: true })).toMatchObject({ status: 201, body: { contained: true } });
  expect((await create({ id: ids.own, personal: true, computes: false })).body).toMatchObject({ contained: true });
  expect((await create({ id: ids.own, personal: true, computes: true })).body).not.toHaveProperty("contained");
});
