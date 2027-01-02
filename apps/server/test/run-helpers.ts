// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server mit einem Postfach, einem Modell nach Skript und Konten: für Tests, was ein Lauf von wem benutzen darf.
import { AgentStore, MAIN_AGENT_ID } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach } from "vitest";
import { ServerAgents } from "../src/agent-engine.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { get, post, startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

export const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

export const SUBJECT = "Private offer 4711";
const sse = (events: { type: string }[]) => new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
  { status: 200, headers: { "content-type": "text/event-stream" } });
const begin = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } };
const end = (stop: string) => [{ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 1 } }, { type: "message_stop" }];
export const callTool = (id: string, name: string, input: object) => sse([begin,
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name, input: {} } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  { type: "content_block_stop", index: 0 }, ...end("tool_use")] as { type: string }[]);
export const say = (text: string) => sse([begin,
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  { type: "content_block_stop", index: 0 }, ...end("end_turn")] as { type: string }[]);

export async function setup(script: (() => Response)[], scheduleEvery: number | false = false) {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.com", subject: SUBJECT, text: "Here is the offer." });
  const bodies: string[] = [];
  const fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(String(init?.body ?? ""));
    return (script[bodies.length - 1] ?? (() => say("Done.")))();
  }) as unknown as NonNullable<ConstructorParameters<typeof ServerAgents>[1]["fetch"]>;
  const app = await startApp({ scheduleEvery, mail: { transport, pollMs: 20, retryMs: 10 },
    agentEngine: (store, ctx) => new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-test" }, fetch, ...ctx }).engine() });
  apps.push(app);
  await app.mail.addAccount(accountInput());
  await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  const server = new AgentStore(app.sync.store);
  server.saveMain(d => { d.permissions = { mode: "free", rules: "" }; });
  const finish = async (id: string) => {
    await app.scheduler.cycle();
    await until(() => ["done", "failed", "needsYou"].includes(server.run(id)!.data.status), "run to settle");
    return server.run(id)!.data;
  };
  return { app, box, bodies, server, finish };
}

export async function join(url: string, role: "admin" | "member", name: string = role) {
  const password = "correct horse battery";
  await post(url + "/account/v1/setup", { login: "owner@example.org", password });
  const login = `${name}@example.org`;
  const invite = await post(url + "/members/v1/invites", { login, role });
  const joined = await post(url + "/members/v1/join", { code: invite.body!.code, password }, {});
  const member = ((await get(url + "/members/v1")).body!.members as { id: string; login: string; shareUser?: string }[]).find(m => m.login === login)!;
  return { headers: { Authorization: "Bearer " + String(joined.body!.token) }, account: member.id, shareUser: member.shareUser };
}

export const joinAdmin = async (url: string) => (await join(url, "admin")).headers;

export const clientStore = () => new AgentStore(new WorkspaceStore({ node: "client", persistence: new MemoryPersistence() }));
export const RUN = { kind: "subagent", status: "queued", title: "Mail", agentID: MAIN_AGENT_ID, instructions: "Look at the mail." } as const;
