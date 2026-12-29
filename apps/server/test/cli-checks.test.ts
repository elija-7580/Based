// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Abfragen der Abo-CLIs: wie oft Based `claude` und `codex` startet, und dass An- und Abmelden trotzdem sofort zählt.
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CodingSessions, DEFAULT_AGENTS, type CodexChatEngine } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { ServerAgents } from "../src/agent-engine.js";
import { CliChecks } from "../src/cli-checks.js";
import { chatgptStatusOf, claudeStatusOf } from "../src/plan-backend.js";

/** Attrappen, die jeden Start notieren. Codex gilt wie die echte CLI als angemeldet, solange `auth.json` da ist. */
function machine(o: { claude?: boolean; file?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cli-")), bin = join(dir, "bin"), home = join(dir, "home"), log = join(dir, "log"), auth = join(home, ".codex", "auth.json");
  mkdirSync(bin); mkdirSync(join(home, ".codex"), { recursive: true }); writeFileSync(log, "");
  const put = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  put("claude", "echo '2.1.0 (Claude Code)'");
  put("codex", `if [ "$1" = "login" ]; then if [ -f "${auth}" ] || [ -f "${dir}/keyring" ]; then echo 'Logged in using ChatGPT' >&2; exit 0; fi; echo 'Not logged in' >&2; exit 1; fi\necho 'codex-cli 1.0.0'`);
  if (o.file !== false) writeFileSync(auth, "{}");
  if (o.claude) writeFileSync(join(home, ".claude.json"), '{"oauthAccount":{}}');
  const host = { home, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, approvedEnv: {} };
  const coding = new CodingSessions({ agents: () => DEFAULT_AGENTS.filter((a) => a.id === "claude" || a.id === "codex"), roots: [dir], connect: async () => { throw new Error("unused"); } });
  const calls = () => { const c = readFileSync(log, "utf8").split("\n").filter(Boolean).sort(); writeFileSync(log, ""); return c; };
  return { dir, host, coding, auth, calls, put };
}

describe("Abfragen der Abo-CLIs", () => {
  it("gleichzeitige und spätere Aufrufer teilen sich je Frage einen Prozess", async () => {
    const m = machine({ claude: true });
    const all = await Promise.all(Array.from({ length: 5 }, () => Promise.all([chatgptStatusOf(m.coding, m.host), claudeStatusOf(m.coding, m.host)])));
    expect(all.every(([g, c]) => g.ready && c.ready && g.summary.includes("1.0.0") && c.summary.includes("2.1.0"))).toBe(true);
    expect(m.calls()).toEqual(["claude --version", "codex --version", "codex login status"]);
    await chatgptStatusOf(m.coding, m.host);
    await claudeStatusOf(m.coding, m.host);
    expect(m.calls()).toEqual([]);
  });

  it("Läufe ohne Modellangabe fragen nach der ersten Prüfung keine CLI mehr", async () => {
    const m = machine(); // nur Codex angemeldet: bisher fünf Prozesse je Lauf
    const engine = new ServerAgents(new WorkspaceStore({ node: "k", persistence: new MemoryPersistence() }), { env: {}, coding: m.coding, codingHost: m.host }).engine();
    for (let i = 0; i < 3; i++) {
      const e = await engine({ policy: { mode: "free" } }) as CodexChatEngine & { modelRef: string };
      expect(e.modelRef).toBe("chatgpt/auto");
      expect((await chatgptStatusOf(m.coding, m.host)).ready).toBe(true);
    }
    expect(m.calls()).toEqual(["claude --version", "codex --version", "codex login status"]);
  });

  it("Abmelden, neu anmelden und ein anderes Konto zählen beim nächsten Aufruf", async () => {
    const m = machine();
    const login = async () => (await chatgptStatusOf(m.coding, m.host)).login;
    expect(await login()).toBe("chatgpt");
    rmSync(m.auth);
    expect(await login()).toBe("none");
    m.calls();
    // „Abgemeldet“ wird nie gemerkt.
    expect(await login()).toBe("none");
    expect(m.calls()).toEqual(["codex login status"]);
    writeFileSync(m.auth, "{}");
    expect(await login()).toBe("chatgpt");
    m.calls();
    writeFileSync(m.auth, "[]"); // gleiche Größe, anderer Inhalt
    expect(await login()).toBe("chatgpt");
    expect(m.calls()).toEqual(["codex login status"]);
  });

  it("ohne Anmeldedatei (Schlüsselbund) wird jedes Mal gefragt; `forget` verwirft Gemerktes", async () => {
    const m = machine({ file: false });
    writeFileSync(join(m.dir, "keyring"), "");
    for (let i = 0; i < 2; i++) expect((await chatgptStatusOf(m.coding, m.host)).ready).toBe(true);
    expect(m.calls().filter((c) => c === "codex login status")).toHaveLength(2);
    rmSync(join(m.dir, "keyring"));
    expect((await chatgptStatusOf(m.coding, m.host)).ready).toBe(false);
    expect(await CliChecks.of(m.host).loginKey("codex")).toBeUndefined();
    writeFileSync(m.auth, "{}");
    await chatgptStatusOf(m.coding, m.host);
    m.calls();
    CliChecks.of(m.host).forget();
    await chatgptStatusOf(m.coding, m.host);
    expect(m.calls()).toEqual(["codex login status"]);
  });

  it("eine aktualisierte CLI meldet ihre neue Version", async () => {
    const m = machine({ claude: true });
    expect((await claudeStatusOf(m.coding, m.host)).version).toBe("2.1.0 (Claude Code)");
    m.put("claude", "echo '2.2.0 (Claude Code)'");
    expect((await claudeStatusOf(m.coding, m.host)).version).toBe("2.2.0 (Claude Code)");
  });

  it.each(["forget", "changed"] as const)("verwirft eine überholte positive Antwort (%s)", async mode => {
    const m = machine(), ready = join(m.dir, "ready"), resume = join(m.dir, "resume");
    const checks = CliChecks.of(m.host);
    m.put("codex", `if [ "$1" = "login" ]; then
      echo "Logged in using ChatGPT"
      touch "${ready}"
      while [ ! -f "${resume}" ]; do sleep 0.02; done
    else echo "codex-cli 1"; fi`);
    const first = chatgptStatusOf(m.coding, m.host);
    try {
      await vi.waitFor(() => expect(readFileSync(ready, "utf8")).toBe(""), { timeout: 2000, interval: 15 });
      if (mode === "forget") checks.forget();
      else appendFileSync(m.auth, " ");
    } finally { writeFileSync(resume, ""); }
    expect(await first).toMatchObject({ login: "unknown", ready: false });
    m.calls();
    expect(await chatgptStatusOf(m.coding, m.host)).toMatchObject({ ready: true });
    expect(m.calls()).toEqual(["codex login status"]);
    rmSync(m.dir, { recursive: true, force: true });
  });

  it.each(["forget", "changed"] as const)("verwirft den zuvor erhaltenen Login bei Änderungen während der Versionsabfrage (%s)", async mode => {
    const m = machine(), checks = CliChecks.of(m.host);
    let resume!: (v: string) => void;
    vi.spyOn(checks, "version").mockReturnValue(new Promise<string>(resolve => { resume = resolve; }));
    const login = vi.spyOn(checks, "codex");
    const status = chatgptStatusOf(m.coding, m.host);
    try {
      await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
      expect(await login.mock.results[0]!.value).toBe("chatgpt");
      if (mode === "forget") checks.forget();
      else rmSync(m.auth);
      resume("codex-cli 1");
      expect(await status).toMatchObject({ login: "unknown", ready: false });
    } finally {
      resume("codex-cli 1");
      vi.restoreAllMocks();
      rmSync(m.dir, { recursive: true, force: true });
    }
  });

  it("hängt Codex, wartet die Übersicht nur einmal; ein Lauf fragt weiter nach", async () => {
    const m = machine({ claude: true });
    const checks = CliChecks.of(m.host);
    checks.askMs = 300;
    m.put("codex", 'if [ "$1" = "login" ]; then exec sleep 30; fi\necho x');
    expect(await chatgptStatusOf(m.coding, m.host, true)).toMatchObject({ ready: false, login: "unknown" });
    checks.askMs = 60_000; // Antwortet die Übersicht jetzt noch, dann ohne auf die CLI zu warten.
    expect(await chatgptStatusOf(m.coding, m.host, true)).toMatchObject({ ready: false, login: "unknown" });
    // Sie antwortet wieder: der nächste Lauf sieht es sofort.
    m.put("codex", 'if [ "$1" = "login" ]; then echo "Logged in using ChatGPT"; exit 0; fi\necho x');
    appendFileSync(m.auth, " ");
    expect(await chatgptStatusOf(m.coding, m.host)).toMatchObject({ ready: true });
    expect(await chatgptStatusOf(m.coding, m.host, true)).toMatchObject({ ready: true });
  });
});
