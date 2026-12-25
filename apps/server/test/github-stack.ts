// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kette A4 im Browser (apps/web/e2e/github-connection.spec.ts) und zum Durchspielen von Hand: der echte Based-Server,
// ein nachgestelltes GitHub (github-fake.ts) und ein Testmodell, das die Anthropic-Schnittstelle spricht.
//
//   pnpm --filter @based/server exec tsx test/github-stack.ts --web http://localhost:4173 [--port 0]
//
// Der Prozess meldet seine Adressen als JSON (über `process.send`, sonst auf stdout). „Von außen“ auf GitHub ändert
// man über POST <github>/_control {op, args} (openIssue, comment, setIssueState, openPull, setCheck, setPull, hook,
// state). Nichts erreicht ein fremdes Netz: alles lauscht auf 127.0.0.1.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ServerAgents } from "../src/agent-engine.js";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { startFakeGithub } from "./github-fake.js";

export const GITHUB_STACK_TOKEN = "github-stack-token-0123456789";
const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};

const sse = (events: object[]) => new Response(events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const begin = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } };
const end = (stop: string) => [{ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 1 } }, { type: "message_stop" }];
let calls = 0;
const callTool = (name: string, input: object) => sse([begin,
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "call-" + ++calls, name, input: {} } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  { type: "content_block_stop", index: 0 }, ...end("tool_use")]);
const say = (text: string) => sse([begin,
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  { type: "content_block_stop", index: 0 }, ...end("end_turn")]);

/**
 * Testmodell für Aufgaben an einem GitHub-Issue: liest das Issue, will antworten, will schließen, meldet sich fertig.
 * Es entscheidet allein aus dem Gespräch (kein Zustand): nach einer Freigabe wiederholt es den freigegebenen Aufruf.
 */
export const issueModel = (async (_url: unknown, init?: { body?: unknown }) => {
  const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: { role: string; content: unknown }[] };
  const text = JSON.stringify(body.messages ?? []);
  const last = JSON.stringify(body.messages?.at(-1) ?? "");
  // Text kommt als Zeichenkette oder, mit einer Marke für den Prompt-Cache, als Liste von Blöcken; für die API ist beides dasselbe.
  const content = body.messages?.at(-1)?.content;
  const said = Array.isArray(content) ? content.map((b: { text?: unknown }) => (typeof b.text === "string" ? b.text : "")).join("") : String(content ?? "");
  const approved = /The user approved (\w+) once\. Run the pending call with exactly this input: (\{.*?\})\. Then finish/.exec(said);
  if (approved) return callTool(approved[1]!, JSON.parse(approved[2]!) as object);
  const issue = /github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/.exec(text);
  if (!issue) return say("Nothing to do.");
  const ref = `${issue[1]}#${issue[2]}`;
  if (/declined|denied/i.test(last)) return say("Stopped: the change was not approved.");
  if (!text.includes('"name":"github_issue"')) return callTool("github_issue", { issue: ref });
  if (!text.includes('"name":"github_comment"')) return callTool("github_comment", { issue: ref, body: "Thanks for the report. This is fixed in the next release." });
  if (!text.includes('"name":"github_close_issue"')) return callTool("github_close_issue", { issue: ref });
  return say("Answered and closed the issue.");
}) as unknown as NonNullable<ConstructorParameters<typeof ServerAgents>[1]["fetch"]>;

const web = arg("web", "http://localhost:4173");
const github = await startFakeGithub();
github.repo("studio/site");
github.repo("studio/docs");
const dir = mkdtempSync(join(tmpdir(), "based-github-stack-"));
const agents = (store: Parameters<NonNullable<Parameters<typeof createApp>[0]["agentModels"]>>[0], tools?: { github?: import("@based/brain").ToolHost | undefined }) =>
  new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-test" }, fetch: issueModel, github: tools?.github });
const app = createApp({
  token: GITHUB_STACK_TOKEN, log: silentLogger, db: join(dir, "based.sqlite"), allowedOrigin: web, compactEvery: false, scheduleEvery: 500, mail: false,
  shareURL: "https://based.example.test", github: { projects: {}, api: github.url, reconcileMs: 3_600_000 },
  agentEngine: (store, ctx) => agents(store, ctx).engine(), agentModels: (store) => agents(store),
});
const { port } = await app.listen(Number(arg("port", "0")), "127.0.0.1");
const info = { server: `http://127.0.0.1:${port}`, token: GITHUB_STACK_TOKEN, github: github.url, githubToken: github.token, login: github.login };
process.once("SIGTERM", () => { void Promise.all([app.close(), github.close()]).finally(() => process.exit()); });
if (process.send) process.send(info); else console.log(JSON.stringify(info));
