// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Start der Abo-CLIs: bereite CLI, hängende CLI, Stopp während des Starts, lange Zeilen auf stdio.
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AcpClient, CodexChatEngine, CodingSessions, JsonRpcPeer, runTurn, type AgentDefinition, type ChatEvent, type CodexChatBackend, type CodingSessionView, type Permissions } from "../src/index.js";
import { codexLoginState, spawnAgent, testAgent, toolVersion, which } from "../src/acp/stdio.js";

const FAKE = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const fake: AgentDefinition = { id: "codex", name: "Codex", command: process.execPath, args: [FAKE], env: {}, icon: "", enabled: true, note: "" };
it.skipIf(process.platform === "win32")("prefers a configured OpenCode CLI over the desktop bundle", async () => {
  const dir = mkdtempSync(join(tmpdir(), "opencode-path-"));
  try {
    const path = join(dir, "opencode");
    writeFileSync(path, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    expect(await which("opencode", { PATH: dir })).toBe(path);
    const bundled = "/Applications/OpenCode.app/Contents/Resources/opencode-cli";
    const fallback = process.platform === "darwin" && existsSync(bundled) ? bundled : undefined;
    expect(await which("opencode", { PATH: "" })).toBe(fallback);
    expect(await which("another-cli", { PATH: "" })).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const cleanup: (() => void)[] = [];
afterEach(() => { for (const c of cleanup.splice(0)) c(); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!ok()) { if (Date.now() > end) throw new Error("timeout"); await sleep(20); }
}

function sessions(extra: Partial<ConstructorParameters<typeof CodingSessions>[0]> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "acp-start-")));
  const at = { login: "a" as string | undefined };
  const started: { permissions: () => Permissions; pid: number; alive: () => boolean }[] = [];
  const coding = new CodingSessions({ agents: () => [fake], roots: [root], loginKey: async () => at.login, ...extra,
    connect: async (a, cwd, roots, permissions) => {
      const p = await spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } });
      started.push({ permissions, pid: p.process.pid!, alive: () => p.process.exitCode === null && p.process.signalCode === null });
      return p;
    } });
  cleanup.push(() => coding.closeAll());
  const turn = async (effort?: "low" | "high") => {
    const v = await coding.create({ agentId: "codex", cwd: root, mode: "free", ...(effort ? { effort } : {}) });
    coding.prompt(v.id, "hello");
    await until(() => coding.get(v.id)?.state === "idle");
    coding.close(v.id);
    return v;
  };
  return { coding, root, at, started, turn };
}

describe("bereite CLI", () => {
  it("die nächste Sitzung übernimmt sie; bis dahin darf sie nichts schreiben", async () => {
    const { started, turn } = sessions({ spareMs: 60_000 });
    await turn();
    await until(() => started.length === 2);
    const spare = started[1]!;
    expect(spare.permissions().decide({ tool: "Edit", argument: "/x" }, true).effect).toBe("deny");
    const v = await turn();
    expect(v.state).toBe("idle");
    // Kein dritter Start für die zweite Sitzung, und es gelten jetzt deren Berechtigungen.
    expect(started).toHaveLength(2);
    expect(spare.permissions().mode).toBe("free");
  });

  it("andere Anmeldung, andere Denkstufe oder geänderte Regeln: frisch gestartet", async () => {
    const { coding, started, at, turn } = sessions({ spareMs: 60_000 });
    await turn();
    await until(() => started.length === 2);
    at.login = "b";
    await turn();
    expect(started).toHaveLength(3);
    await until(() => started.length === 4);
    // Die alte bereite CLI ist weg, es bleibt immer nur eine.
    await until(() => !started[1]!.alive());
    await turn("high");
    expect(started).toHaveLength(5);
    await until(() => started.length === 6);
    coding.closeAll(); // auch der Weg bei neuen Regeln für alle (app.ts)
    await until(() => started.every((s) => !s.alive()));
  });

  it("nur auf Wunsch, nur mit erkennbarer Anmeldung, nicht nach dem Beenden, und sie läuft ab", async () => {
    const off = sessions(), unknown = sessions({ spareMs: 60_000 }), ended = sessions({ spareMs: 60_000 }), short = sessions({ spareMs: 50 });
    unknown.at.login = undefined;
    await Promise.all([off, unknown, ended, short].map((s) => s.turn()));
    ended.coding.closeAll();
    await until(() => short.started.length === 2);
    await until(() => !short.started[1]!.alive());
    await sleep(300);
    expect([off, unknown, ended].map((s) => s.started.length)).toEqual([1, 1, 1]);
  });
});

describe("hängende CLI", () => {
  /** Übergeht SIGTERM und antwortet nie. */
  const stuck = () => {
    const path = join(mkdtempSync(join(tmpdir(), "stuck-")), "codex");
    writeFileSync(path, `#!${process.execPath}\nprocess.on("SIGTERM", () => {});\nsetTimeout(() => {}, 20000);\n`);
    chmodSync(path, 0o755);
    return path;
  };

  it("Version und Anmeldung stehen nach der Frist fest, auch wenn die CLI SIGTERM übergeht", async () => {
    const path = stuck(), env = { PATH: process.env.PATH };
    expect(await Promise.all([codexLoginState(path, env, 200), toolVersion(path, env, 200)])).toEqual(["unknown", undefined]);
  });

  it("ohne Antwort auf initialize endet der Prozess", async () => {
    const agent = { ...fake, command: stuck(), args: [] };
    await expect(spawnAgent(agent, { cwd: tmpdir(), baseEnv: { PATH: process.env.PATH }, initializeMs: 200 })).rejects.toThrow(/did not answer/);
    expect(await testAgent(agent, { cwd: tmpdir(), baseEnv: { PATH: process.env.PATH }, timeoutMs: 200 })).toMatchObject({ ok: false });
  });

  it("eine Sitzung, die nie entsteht, gibt ihren Platz frei", async () => {
    let stopped = 0;
    const { coding, root } = sessions({ startMs: 100, maxSessions: 1 });
    const peer = new JsonRpcPeer(() => {}); // antwortet nie
    (coding as unknown as { o: { connect: unknown } }).o.connect = async () => ({ client: new AcpClient(peer), stop: () => { stopped++; peer.close(); } });
    expect(await coding.create({ agentId: "codex", cwd: root })).toMatchObject({ state: "failed", error: expect.stringContaining("in time") });
    expect(stopped).toBe(1);
    expect(await coding.create({ agentId: "codex", cwd: root })).toMatchObject({ state: "failed" });
  });

  it("Stopp während des Starts wirkt sofort; die Sitzung wird danach beendet und bekommt keinen Prompt", async () => {
    let ready!: (v: CodingSessionView) => void;
    const calls: string[] = [];
    const backend = {
      chatgpt: async () => ({ ready: true, summary: "", fix: undefined, agent: "codex", cwd: "/w" }),
      create: () => { calls.push("create"); return new Promise<CodingSessionView>((r) => { ready = r; }); },
      prompt: async () => { calls.push("prompt"); },
      close: async (id: string) => { calls.push("close " + id); },
    } as unknown as CodexChatBackend;
    const stop = new AbortController(), events: ChatEvent[] = [];
    const engine = new CodexChatEngine({ backend, level: "auto", sessions: new Map(), key: "chat" });
    const done = (async () => { for await (const e of runTurn(engine, { prompt: "x" }, stop.signal)) events.push(e); })();
    await until(() => calls.length === 1);
    stop.abort();
    await done;
    expect(events.at(-1)).toMatchObject({ type: "failed", stopped: true });
    ready({ id: "late", state: "idle" } as CodingSessionView);
    await until(() => calls.length > 1);
    expect(calls).toEqual(["create", "close late"]);
  });
});

it("JSON-RPC: Zeilen in beliebigen Stücken, eine lange Zeile sucht nur im neuen Stück", () => {
  const peer = new JsonRpcPeer(() => {}), got: unknown[] = [];
  peer.onNotification = (method, params) => got.push([method, params]);
  const text = [{ a: 1 }, { b: "x\ny" }, { c: "ü".repeat(50) }].map((params, i) => JSON.stringify({ jsonrpc: "2.0", method: "m" + i, params })).join("\r\n") + "\n\n";
  for (const size of [1, 7, 64, text.length]) {
    got.length = 0;
    for (let i = 0; i < text.length; i += size) peer.receive(text.slice(i, i + size));
    expect(got).toEqual([["m0", { a: 1 }], ["m1", { b: "x\ny" }], ["m2", { c: "ü".repeat(50) }]]);
  }
  // 200 Stücke einer Zeile: jedes wird genau einmal nach dem Zeilenende abgesucht, das Angesammelte nie.
  let searched = 0;
  const find = String.prototype.indexOf;
  String.prototype.indexOf = function (this: string, ...a: [string, number?]) { if (a[0] === "\n") searched += this.length - (a[1] ?? 0); return find.apply(this, a); };
  try {
    for (let i = 0; i < 200; i++) peer.receive("x".repeat(1000));
  } finally {
    String.prototype.indexOf = find;
  }
  expect(searched).toBe(200_000);
});
