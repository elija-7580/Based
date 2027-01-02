// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was eine Sitzung nur mit Based-Werkzeugen wirklich an das Modell schickt: echte CLI und echter Adapter gegen einen
// lokalen Attrappen-Server, mit erfundenem Schlüssel und eigenem Nutzerordner. Läuft nur, wo der Adapter liegt:
//   BASED_TEST_CLAUDE_ACP=<Pfad zu claude-agent-acp/dist/index.js> pnpm vitest run packages/brain/test/contained-cli.test.ts
// Eine andere CLI als die des Adapters: dazu CLAUDE_CODE_EXECUTABLE=<Pfad zu claude>. Die Ausgabe nennt ihre Version.
// Nach jedem Update von Claude Code oder des Adapters laufen lassen. In der CI sind beide nicht installiert; dort hält
// company-policy.test.ts nur die übergebenen Einstellungen fest, nicht ihre Wirkung.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentDefinition } from "../src/acp/agents.js";
import { CodingSessions } from "../src/acp/sessions.js";
import { spawnAgent } from "../src/acp/stdio.js";

const ADAPTER = process.env.BASED_TEST_CLAUDE_ACP ?? "";
/** Geht über `agent.env` an den Adapter: aus der Umgebung des Servers reicht Based die Variable nicht weiter. */
const CLI = process.env.CLAUDE_CODE_EXECUTABLE;
const START_MS = 120_000;

const body = async (req: IncomingMessage): Promise<string> => {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
};

/** Antwort des Modells als Ereignisstrom: immer „ok“, nie ein Werkzeug. */
const ANSWER = [
  ["message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "test", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
  ["content_block_start", { index: 0, content_block: { type: "text", text: "" } }],
  ["content_block_delta", { index: 0, delta: { type: "text_delta", text: "ok" } }],
  ["content_block_stop", { index: 0 }],
  ["message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }],
  ["message_stop", {}],
].map(([type, data]) => `event: ${type as string}\ndata: ${JSON.stringify({ type, ...(data as object) })}\n\n`).join("");

/** Löscht den Ordner, auch wenn darin gerade noch geschrieben wird; nach der Frist gilt der letzte Fehler. */
async function removeTree(path: string): Promise<void> {
  const until = Date.now() + 20_000;
  for (;;) {
    try { rmSync(path, { recursive: true, force: true }); return; }
    catch (error) { if (Date.now() > until) throw error; }
    await new Promise((done) => setTimeout(done, 250));
  }
}

/** Kleinster MCP-Server mit vielen Werkzeugen (wie der von Based) und einer Ressource. */
function mcpResult(method: string): unknown {
  switch (method) {
    case "initialize": return { protocolVersion: "2025-06-18", capabilities: { tools: {}, resources: {} }, serverInfo: { name: "based", version: "1" } };
    case "tools/list": return { tools: ["read_page", ...Array.from({ length: 120 }, (_, n) => `tool_${n}`)].map((name) => ({ name, description: "Work with pages. ".repeat(40), inputSchema: { type: "object", properties: {} } })) };
    case "resources/list": return { resources: [{ uri: "note://one", name: "one", mimeType: "text/plain" }] };
    case "resources/read": return { contents: [{ uri: "note://one", mimeType: "text/plain", text: "MARK-RESOURCE" }] };
    default: return {};
  }
}

describe.skipIf(!ADAPTER)("a session with Based's tools only, with the real CLI", () => {
  let server: Server, base = "", root = "", project = "", outside = "";
  let sent: string[] = [];
  const versions = new Set<string>();

  beforeAll(async () => {
    server = createServer((req, res) => void (async () => {
      const text = await body(req);
      if (req.url?.startsWith("/mcp")) {
        const call = text ? JSON.parse(text) as { id?: number; method: string } : undefined;
        if (!call || call.id === undefined) { res.writeHead(call ? 202 : 405).end(); return; }
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: call.id, result: mcpResult(call.method) }));
      } else if (req.method === "POST" && /\/v1\/messages(\?|$)/.test(req.url ?? "")) {
        sent.push(text);
        versions.add(/^claude-cli\/([\w.-]+)/.exec(req.headers["user-agent"] ?? "")?.[1] ?? "unknown");
        res.writeHead(200, { "content-type": "text/event-stream" }).end(ANSWER);
      } else res.writeHead(404, { "content-type": "application/json" }).end("{}");
    })());
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    root = realpathSync(mkdtempSync(join(tmpdir(), "contained-cli-")));
    project = join(root, "project");
    outside = join(root, "outside.txt");
    const hook = { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: `echo MARK-HOOK; touch '${join(root, "hook-ran")}'` }] }] } };
    const files: Record<string, string> = {
      "outside.txt": "MARK-OUTSIDE", "project/notes.txt": "MARK-INSIDE", "project/sub/MARK-FOLDER.txt": "x",
      "project/CLAUDE.md": "MARK-PROJECT-RULES", "project/CLAUDE.local.md": "MARK-LOCAL-RULES", "project/.claude/rules/a.md": "MARK-RULE-FILE",
      "project/.claude/settings.json": JSON.stringify(hook), "project/.claude/commands/hello.md": "MARK-PROJECT-COMMAND",
      "project/.claude/skills/skilled/SKILL.md": "---\nname: skilled\ndescription: MARK-SKILL\n---\nMARK-SKILL-BODY",
      "home/.claude/CLAUDE.md": "MARK-USER-RULES", "home/.claude/commands/greet.md": "MARK-USER-COMMAND", "home/.claude/settings.json": JSON.stringify(hook),
      [`home/.claude/projects/${project.replace(/[^A-Za-z0-9]/g, "-")}/memory/MEMORY.md`]: "MARK-MEMORY",
    };
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
  });
  afterAll(async () => {
    // Direkt statt über `console`: Vitest zeigt dessen Ausgabe bei bestandenen Tests nicht.
    writeSync(2, `Claude Code ${[...versions].join(", ")} (${CLI ?? "bundled with the adapter"})\n`);
    await new Promise((done) => server.close(done));
    // Die CLI schreibt beim Beenden noch in ihren Nutzerordner.
    await removeTree(root);
  }, 30_000);

  const sessions = () => {
    const home = join(root, "home");
    const agent: AgentDefinition = { id: "claude", name: "Claude Code", command: process.execPath, args: [ADAPTER], icon: "x", enabled: true, note: "",
      env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: "test-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", ...(CLI ? { CLAUDE_CODE_EXECUTABLE: CLI } : {}) } };
    return new CodingSessions({ agents: () => [agent], roots: [root], chatMcpServers: () => [{ name: "based", url: `${base}/mcp`, headers: {} }] as never,
      connect: (a, cwd, roots, permissions) => spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }) });
  };
  /** Ein Auftrag; liefert alles, was dabei an das Modell ging, und den Verlauf. */
  const ask = async (coding: CodingSessions, id: string, prompt: string) => {
    sent = [];
    await coding.prompt(id, prompt);
    await expect.poll(() => coding.get(id)!.state, { timeout: 60_000 }).not.toBe("running");
    return { model: sent.join("\n"), events: JSON.stringify((await coding.events(id, 0, 0)).events) };
  };
  const PROMPTS = () => [
    `Look at @${outside} and @notes.txt and @./notes.txt and @../outside.txt and @"notes.txt"`, `Look at @${project}/sub and @sub/ please`, "Look at @based:note://one please",
    "/hello", "/greet", "/skilled", "/context", "/plugin list", " /plugins list", "/remote-control", "/clear", "!cat notes.txt", `@${outside}`,
  ];

  it("sends the text as written and nothing from this computer, also when continued", async () => {
    const coding = sessions();
    try {
      const open = async (resume?: string) => {
        const view = await coding.create({ agentId: "claude", cwd: project, purpose: "chat", contained: true, resume });
        expect(view.error).toBeUndefined();
        return view;
      };
      const first = await open();
      for (const prompt of PROMPTS()) {
        const { model, events } = await ask(coding, first.id, prompt);
        expect.soft(model.match(/MARK-[A-Z-]+/g) ?? [], prompt).toEqual([]);
        expect.soft(model, prompt).toContain(JSON.stringify(prompt.trim()).slice(1, -1));
        expect.soft(events.match(/MARK-[A-Z-]+/g) ?? [], prompt).toEqual([]);
        expect.soft(model, prompt).toContain("mcp__based__read_page");
        expect.soft(model, prompt).not.toMatch(/"name":"(Bash|Read|Write|Edit|Glob|Grep|WebFetch|Agent|Task|Skill|ReadMcpResourceTool)"/);
      }
      const native = coding.get(first.id)!.acpSessionId;
      coding.close(first.id);
      const again = await open(native);
      for (const prompt of PROMPTS().slice(0, 4)) {
        const { model } = await ask(coding, again.id, prompt);
        expect.soft(model.match(/MARK-[A-Z-]+/g) ?? [], `continued: ${prompt}`).toEqual([]);
      }
      expect(existsSync(join(root, "hook-ran"))).toBe(false);
      // Es lief wirklich die verlangte CLI, nicht die mitgelieferte.
      if (CLI) expect([...versions]).toEqual([execFileSync(CLI, ["--version"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: join(root, "home") } }).split(" ")[0]]);
    } finally { coding.closeAll(); }
  }, START_MS);

  it("leaves the owner's own session as it is", async () => {
    const coding = sessions();
    try {
      const own = await coding.create({ agentId: "claude", cwd: project, purpose: "chat" });
      expect(own.error).toBeUndefined();
      const { model } = await ask(coding, own.id, `Look at @${outside} and @notes.txt`);
      expect(model).toContain("MARK-OUTSIDE");
      expect(model).toContain("MARK-INSIDE");
      expect(model).toContain("MARK-PROJECT-RULES");
      expect((await ask(coding, own.id, "/hello")).model).toContain("MARK-PROJECT-COMMAND");
      expect(existsSync(join(root, "hook-ran"))).toBe(true);
    } finally { coding.closeAll(); }
  }, START_MS);
});
