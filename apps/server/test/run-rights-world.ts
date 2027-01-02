// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Server mit Postfach, GitHub, Code-Projekt und genau einem Modellzugang (API-Schlüssel, ChatGPT- oder Claude-Abo).
// Hält je Lauf fest, was `run-rights.test.ts` prüft: startet er, mit welchen Projektwerkzeugen, mit Mail, welche Meldung.
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentStore, CodingSessions, fromOpen, MAIN_AGENT_ID, said } from "@based/brain";
import { changeWorkspaceEvent } from "@based/brain/calendar";
import { spawnAgent } from "@based/brain/acp-node";
import { addView, agentPerson, plainText, pv, setValue, updateView, type Block } from "@based/core";
import { expect, vi } from "vitest";
import { ServerAgents } from "../src/agent-engine.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { auth, get, post, startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";
import { apps, HOUR, say, tasks } from "./run-helpers.js";

/** Was hier vom Code der App gebraucht wird. Sie hat eigene Typen (DOM), dieser Server andere (Node). */
export interface ViewContext { key: string; label: string; prompt: string }
interface ViewContextModule {
  contextOfRoute(route: { name: "page"; id: string }, titles: ReadonlyMap<string, string>): ViewContext | undefined;
  markedContext(page: { id: string; title: string }, marked: { blocks: readonly string[]; text: string }): ViewContext;
  viewContextPrompt(state: { context: ViewContext; dismissed: boolean }): string | undefined;
  routeOfView(key: string): { name: string; id?: string } | undefined;
}
const { contextOfRoute, markedContext, viewContextPrompt, routeOfView } = await vi.importActual<ViewContextModule>("../../web/src/chat/viewContext.ts");
export const openedPage = (context: ViewContext) => { const route = routeOfView(context.key); return route?.name === "page" ? route.id : undefined; };

export type Access = "key" | "chatgpt" | "claude";
export const ACCESS: readonly Access[] = ["key", "chatgpt", "claude"];
export const OWN_LOGIN = "owner", REPO = "studio/site";

const FAKE_AGENT = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
/** So meldet sich der Adapter, mit dem Claude Code nur Based-Werkzeuge bekommen kann. */
const ADAPTER_INFO = JSON.stringify({ name: "@agentclientprotocol/claude-agent-acp", version: "0.120.1" });
const ENDED = ["done", "failed", "needsYou", "cancelled"];
const LEAD_MINUTES = 15, MINUTE = 60_000;
const temp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), name)));

/** Was ein Lauf bekam. `project`: Arbeitet die Sitzung im Ordner des Projekts und mit den Werkzeugen der CLI? */
export interface Outcome { starts: boolean; tools: boolean; mail: boolean; message: string }

/** Nachgestellte CLIs: genau eine ist angemeldet. */
function programs(access: Access) {
  const bin = temp("rights-bin-"), home = temp("rights-home-");
  const codex = access === "chatgpt" ? "echo 'Logged in using ChatGPT' >&2; exit 0" : "echo 'Not logged in' >&2; exit 1";
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
  writeFileSync(join(bin, "codex"), `#!/bin/sh\nif [ "$1" = "login" ]; then ${codex}; fi\necho 'codex-cli 0.58.0'\n`);
  for (const name of ["claude", "codex"]) chmodSync(join(bin, name), 0o755);
  if (access === "claude") writeFileSync(join(home, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "Example" } }));
  return { home, env: { PATH: `${bin}:${process.env.PATH}` }, approvedEnv: {} };
}

export async function rightsWorld(access: Access) {
  const transport = new FakeMailTransport(), box = transport.mailbox(ME), bodies: string[] = [], issues: object[] = [];
  let clock = Date.now(), url = "", folder: string | undefined;
  const root = temp("rights-root-"), code = join(root, "site");
  mkdirSync(code);
  /** Je Sitzung, was sie bekam. */
  const sessions: { tools: boolean; mail: boolean }[] = [];
  const agent = (id: string, name: string) => ({ id, name, command: process.execPath, args: [FAKE_AGENT], env: { FAKE_AGENT_INFO: ADAPTER_INFO }, icon: "", enabled: true, note: "" });
  const coding = new CodingSessions({ agents: () => [agent("claude", "Claude Code"), agent("codex", "Codex")], roots: [root], chatMcpServers: () => [],
    connect: (a, cwd, roots, permissions) => spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }) });
  const create = coding.create.bind(coding);
  coding.create = async input => {
    const run = typeof input.connections === "object" ? input.connections.run : "";
    // So fragt die CLI während des Laufs selbst nach ihren Werkzeugen.
    const listed = await post(`${url}/mcp?run=${run}`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "mail_list", arguments: {} } }, { ...auth, Accept: "application/json, text/event-stream" });
    const answer = (listed.body?.result ?? {}) as { isError?: boolean };
    sessions.push({ tools: (input as { contained?: boolean }).contained !== true && input.cwd === (folder ?? root), mail: listed.status === 200 && !!listed.body?.result && answer.isError !== true });
    return create(input);
  };
  const plan = access === "key" ? {} : { coding, codingHost: programs(access) };
  const model = (async (_url: unknown, init?: { body?: unknown }) => { bodies.push(String(init?.body ?? "")); return say("Done."); }) as unknown as NonNullable<ConstructorParameters<typeof ServerAgents>[1]["fetch"]>;
  const github = (async (input: unknown) => {
    const at = new URL(String(input)).pathname;
    return Response.json(at === "/user" ? { login: OWN_LOGIN } : at.endsWith("/issues") ? issues : []);
  }) as typeof globalThis.fetch;
  const app = await startApp({ scheduleEvery: HOUR, shareURL: "https://share.example", nowMillis: () => clock, backupDir: temp("rights-backup-"), backupEvery: HOUR, backupDelay: HOUR,
    mail: { transport, pollMs: 20, retryMs: 10 }, github: { projects: {}, fetch: github }, ...plan,
    agentEngine: (store, ctx) => new ServerAgents(store, { ...ctx, env: access === "key" ? { BASED_ANTHROPIC_API_KEY: "sk-test" } : {}, ...plan, fetch: model }).engine() });
  url = app.url;
  apps.push(app);
  await app.mail.addAccount(accountInput());
  await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  const store = app.sync.store, server = new AgentStore(store, () => clock);
  server.saveMain(d => { d.permissions = { mode: "free", rules: "" }; });
  const projectID = server.createProject("Website").id, t = tasks(app);

  /** Den Lauf zu Ende führen und festhalten, was er bekam. */
  const settle = async (find: () => string | undefined): Promise<Outcome> => {
    const seen = bodies.length, opened = sessions.length;
    for (let i = 0; i < 200 && !find(); i++) { await app.scheduler.cycle(); await new Promise(resolve => setTimeout(resolve, 10)); }
    const id = find();
    if (!id) return { starts: false, tools: false, mail: false, message: "No run was created." };
    for (let i = 0; i < 400 && !ENDED.includes(server.run(id)!.data.status); i++) { await app.scheduler.cycle(); await new Promise(resolve => setTimeout(resolve, 10)); }
    const { status, result } = server.run(id)!.data, asked = bodies.slice(seen), session = sessions[opened];
    clock += 1000;
    return { starts: status === "done", tools: access === "key" ? asked.some(b => b.includes('"create_page"')) : session?.tools === true,
      mail: access === "key" ? asked.some(b => b.includes('"mail_list"')) : session?.mail === true, message: status === "done" ? "" : result ?? status };
  };
  const connect = async () => {
    const r = await fetch(url + "/github/v1/connection", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ token: crypto.randomUUID(), repositories: [{ repo: REPO, projectID }] }) });
    expect(r.status).toBe(200);
  };
  const issue = async (number: number, title: string, login: string) => {
    issues.push({ number, title, user: { login }, updated_at: new Date(clock + number * 1000).toISOString(), state: "open", assignees: [] });
    expect((await post(url + "/github/v1/sync", { repo: REPO })).status).toBe(200);
    return server.tasks().find(x => x.data.githubIssue?.number === number)!.id;
  };
  /** `open`: was die App an die Nachricht hängt, weil es gerade offen ist. */
  const ask = (text: string, open?: ViewContext) => {
    const prompt = open && viewContextPrompt({ context: open, dismissed: false });
    const id = server.say(said(text), prompt ? { context: fromOpen(store, prompt) } : {}).id;
    return () => id;
  };
  const titleOf = (id: string) => plainText(store.blocks.get(id)?.text);
  const openPage = (id: string) => contextOfRoute({ name: "page", id }, new Map([[id, titleOf(id)]]))!;
  const markedOn = (id: string, block: string) => markedContext({ id, title: titleOf(id) }, { blocks: [block], text: titleOf(block) });
  const assignRow = (row: string) => { setValue(store, row, t.person, pv("person", [agentPerson(MAIN_AGENT_ID)])); return () => server.runs().find(r => r.data.taskRowID === row)?.id; };
  const ofRoutine = (id: string) => () => server.runs().find(r => r.data.scheduleID === id)?.id;
  return {
    app, server, store, t, projectID, box, bodies, settle, connect, issue, ask, openPage, markedOn, assignRow, ofRoutine, code,
    /** Projekte mit Ordner: dort arbeitet die CLI. */
    useFolder: () => { folder = code; server.updateProject(projectID, { codeFolder: code }); },
    useRoot: () => { folder = undefined; },
    assignIssue: (task: string) => { const { run } = server.assignIssue(task, { agentID: MAIN_AGENT_ID }, said("Fix it.")); return () => run.id; },
    mailRoutine: async () => {
      const id = server.createSchedule("Mail", "", "Sum it up.", { trigger: { kind: "event", event: "mail.received", titleContains: "Plan" } }).id;
      await box.deliver({ from: "anna@example.com", messageId: `<${crypto.randomUUID()}@example.com>`, subject: "Plan", text: "Meeting?", date: clock });
      return ofRoutine(id);
    },
    eventRoutine: (title: string) => {
      const id = server.createSchedule("Meeting", "", "Prepare it.", { trigger: { kind: "event", event: "calendar.event", serverCalendar: true, leadMinutes: LEAD_MINUTES } }).id;
      const startMs = Math.ceil(clock / MINUTE) * MINUTE + LEAD_MINUTES * MINUTE;
      changeWorkspaceEvent(store, { kind: "create", fields: { title, allDay: false, startMs, endMs: startMs + HOUR, zone: "Europe/Vienna" } });
      clock = startMs - LEAD_MINUTES * MINUTE + 1000;
      return ofRoutine(id);
    },
    formAnswer: async (answer: string) => {
      const view = addView(store, t.blockID, "form")!, db = store.databases.get(t.databaseID)!, title = db.properties.find(p => p.type === "title")!.id;
      updateView(store, view, v => { v.properties = db.properties.map(p => ({ id: p.id, visible: p.type === "title" })) as never; });
      const link = (await post(url + "/forms/v1/links/" + view, {})).body as { link: { url: string } };
      const known = new Set(store.blocks.keys());
      expect((await post(url + new URL(link.link.url).pathname, { key: "k".repeat(24), answers: { [title]: answer } }, {})).status).toBe(201);
      return [...store.blocks.values()].find((b: Block) => !known.has(b.id) && b.parent === "d:" + t.databaseID)!.id;
    },
    plan: () => {
      const id = server.createPlan({ name: "Letters", nodes: [{ id: "a", title: "Read letters", instructions: "Read the letters." }] }).id;
      server.startPlan(id);
      return () => server.runs().find(r => r.data.planNodeID === "a")?.id;
    },
    background: () => {
      const turn = server.say(said("Start it")).id;
      server.updateRun(turn, { status: "running" });
      const { id } = server.startBackground(turn, { agentID: MAIN_AGENT_ID }, said("Collect the numbers."));
      server.updateRun(turn, { status: "done", result: "Started." });
      return () => id;
    },
    importPage: async () => {
      const tools = app.pages.tools({ assets: app.assets });
      const ref = /based-asset:[0-9a-f]{64}/.exec((await tools.call("upload_file", { name: "Trip.md", data: Buffer.from("# Trip\n\nPack the bags.").toString("base64") })).text)![0];
      const imported = await tools.call("import_files", { refs: [ref] });
      expect(imported.isError, imported.text).toBe(false);
    },
    restore: async () => {
      const made = await post(url + "/backups", {});
      expect(made.status).toBe(201);
      const { name } = made.body!.snapshot as { name: string };
      store.transact("Later", tx => tx.update(t.create(), (b: Block) => { b.text = "Later"; }));
      await new Promise(resolve => setTimeout(resolve, 1100));
      expect((await get(`${url}/backups/${name}/preview`)).status).toBe(200);
      expect((await post(`${url}/backups/${name}/restore`, {})).status).toBe(200);
    },
  };
}
export type RightsWorld = Awaited<ReturnType<typeof rightsWorld>>;
