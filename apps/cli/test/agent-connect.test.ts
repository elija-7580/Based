// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// `based connect`, `disconnect` und `hook`: Argumente, geschriebene Dateien (fremde bleiben), Ereignisse der Hooks.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { connectProgram, disconnectProgram, selfCommand } from "../src/agent-connect.js";
import { handleHook, OpenRunFiles, type HookInput } from "../src/agent-hook.js";
import { OWNED_MARK, runsDir, withHooks, withoutHooks, type AgentProgram, type HooksFile } from "../src/agent-programs.js";
import { parseArgs } from "../src/args.js";
import { main } from "../src/main.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** Ordner mit einem Leerzeichen im Namen und nachgestellten Programmen, deren `mcp add` in die eigene Datei schreibt. */
function setup(openCodeVersion = "1.19.6") {
  const root = mkdtempSync(join(tmpdir(), "based connect-"));
  dirs.push(root);
  const home = join(root, "home"), bin = join(root, "bin");
  const put = (path: string, text: string, mode = 0o644) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); chmodSync(path, mode); return path; };
  put(join(home, ".local", "bin", "based"), "#!/bin/sh\n", 0o755);
  const fake = (name: string, file: string, body: string) => put(join(bin, name), `#!/bin/sh\nif [ "$1" = --version ]; then echo ${openCodeVersion}; exit 0; fi\necho "$@" >> "$HOME/calls"\nmkdir -p "$(dirname "$HOME/${file}")"\n${body} > "$HOME/${file}"\n`, 0o755);
  fake("claude", ".claude.json", `echo '{"mcpServers":{"based":{"command":"x"}}}'`);
  fake("codex", ".codex/config.toml", `echo '[mcp_servers.based]'`);
  fake("opencode", ".config/opencode/opencode.jsonc", `echo '{"mcp":{"based":{"type":"local"}}}'`);
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home };
  const lines: string[] = [];
  const run = (p: AgentProgram, hooks = true) => { lines.length = 0; connectProgram(p, { home, env, hooks, out: (l) => lines.push(l) }); return lines.join("\n"); };
  const undo = (p: AgentProgram) => { lines.length = 0; disconnectProgram(p, { home, env, out: (l) => lines.push(l) }); return lines.join("\n"); };
  const read = (p: string) => readFileSync(join(home, p), "utf8");
  return { home, env, put, run, undo, read, calls: () => (existsSync(join(home, "calls")) ? read("calls") : "") };
}

describe("Argumente", () => {
  it("Programm ist Pflicht, --no-hooks nur bei connect", () => {
    expect(parseArgs(["connect", "claude"]).command).toEqual({ name: "connect", program: "claude", hooks: true });
    expect(parseArgs(["connect", "Codex", "--no-hooks"]).command).toEqual({ name: "connect", program: "codex", hooks: false });
    expect(parseArgs(["disconnect", "opencode"]).command).toEqual({ name: "disconnect", program: "opencode" });
    expect(() => parseArgs(["connect"])).toThrow("needs one of: claude, codex, opencode");
    expect(() => parseArgs(["connect", "vim"])).toThrow("needs one of");
    expect(() => parseArgs(["disconnect", "claude", "--no-hooks"])).toThrow("--no-hooks");
  });
});

describe("Hooks in fremden Dateien", () => {
  const foreign: HooksFile = { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }], PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/opt/based-tools/hook claude-check" }] }] } };

  it("zweimal einrichten ändert nichts mehr, entfernen stellt den alten Stand her", () => {
    for (const command of [["/Users/e/.local/bin/based"], ["/Users/e/My Tools/based-next"], ["/usr/bin/node", "/x/based.js"]]) {
      const once = withHooks(foreign, "claude", command, "/Users/e");
      expect(withHooks(once, "claude", command, "/Users/e")).toEqual(once);
      expect(once.hooks!.Stop).toHaveLength(2);
      expect(withoutHooks(once, "claude"), command.join(" ")).toEqual(foreign);
      expect(withoutHooks(once, "codex")).toEqual(once);
    }
    expect(withoutHooks(withHooks({}, "codex", ["/b/based"], "/h"), "codex")).toEqual({});
  });

  it("ohne offenen Lauf startet die Shell nichts, auch wenn der Pfad Leerzeichen und Anführungszeichen hat", () => {
    const { home, put } = setup();
    const odd = join(home, "it's mine"), log = join(home, "log");
    const based = put(join(odd, "based"), `#!/bin/sh\necho "$@" >> '${log}'\n`, 0o755);
    const command = withHooks({}, "claude", [based], odd).hooks!.Stop![0]!.hooks[0]!.command;
    expect(spawnSync("/bin/sh", ["-c", command]).status).toBe(0);
    expect(existsSync(log)).toBe(false);
    mkdirSync(runsDir(odd), { recursive: true });
    expect(spawnSync("/bin/sh", ["-c", command]).status).toBe(0);
    expect(readFileSync(log, "utf8")).toBe("hook claude\n");
  });
});

describe("connect und disconnect", () => {
  it.each(["claude", "codex", "opencode"] as const)("%s: Zugang über das Programm selbst, Anleitung, Stand; wiederholbar und umkehrbar", (p) => {
    const s = setup();
    const files = { claude: [".claude/skills/based/SKILL.md", ".claude/settings.json"], codex: [".agents/skills/based/SKILL.md", ".codex/hooks.json"], opencode: [".config/opencode/skills/based/SKILL.md", ".config/opencode/plugins/based.js"] }[p];
    expect(s.run(p)).toContain("is connected");
    expect(s.calls()).toContain("mcp add");
    expect(s.calls().trim()).toMatch(/based -- .*\/\.local\/bin\/based mcp$/);
    const before = files.map((f) => s.read(f));
    expect(before[0]).toContain(OWNED_MARK);
    expect(before[0]).toContain("create_run");
    expect(s.run(p)).toContain("already set up");
    expect(files.map((f) => s.read(f))).toEqual(before);
    expect(s.calls().trim().split("\n")).toHaveLength(1);
    // Der Zugang bleibt, und es steht da, wie man ihn entfernt.
    expect(s.undo(p)).toContain("still has access");
    expect(existsSync(join(s.home, files[0]!))).toBe(false);
    if (p === "claude") expect(JSON.parse(s.read(files[1]!))).toEqual({});
    else expect(existsSync(join(s.home, files[1]!))).toBe(false);
  });

  it("fremde Anleitung und kaputte Einstellungen bleiben unverändert; --no-hooks schreibt keine", () => {
    const s = setup();
    s.put(join(s.home, ".claude/skills/based/SKILL.md"), "my own skill");
    s.put(join(s.home, ".claude/settings.json"), "{ // comment\n}");
    const said = s.run("claude");
    expect(said).toContain("is not from Based");
    expect(said).toContain("isn't valid JSON");
    s.undo("claude");
    expect(s.read(".claude/skills/based/SKILL.md")).toBe("my own skill");
    expect(s.read(".claude/settings.json")).toBe("{ // comment\n}");
    expect(s.run("codex", false)).toContain("Automatic status: skipped");
    expect(existsSync(join(s.home, ".codex/hooks.json"))).toBe(false);
  });

  it("verlinkte Einstellungen (dotfiles) bleiben ein Link und behalten Rechte und Inhalt", () => {
    const s = setup();
    const real = s.put(join(s.home, "dotfiles/settings.json"), JSON.stringify({ model: "opus" }), 0o600);
    mkdirSync(join(s.home, ".claude"));
    symlinkSync(real, join(s.home, ".claude/settings.json"));
    s.run("claude");
    expect(lstatSync(join(s.home, ".claude/settings.json")).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(real, "utf8"))).toMatchObject({ model: "opus", hooks: { Stop: [{}] } });
    expect(statSync(real).mode & 0o777).toBe(0o600);
  });

  it("OpenCode 2 bekommt Zugang für alle Ordner und keinen Stand; fehlt ein Programm oder `based`, steht der Weg da", () => {
    const s = setup("2.6.7");
    expect(s.run("opencode")).toContain("not available for this OpenCode version");
    expect(s.calls()).toContain("--global");
    expect(existsSync(join(s.home, ".config/opencode/plugins"))).toBe(false);
    expect(() => connectProgram("codex", { home: s.home, env: { PATH: "/nowhere" }, hooks: true, out: () => undefined })).toThrow("Codex isn't installed");
    rmSync(join(s.home, ".local"), { recursive: true });
    expect(() => selfCommand(s.home, { PATH: "/nowhere" }, "/x/other.js")).toThrow("Command line tool");
  });
});

describe("Hook", () => {
  const RUN = "982f3a0b-f354-4156-a4fb-962dd6c5a747";
  function session(answers: (tool: string, args: Record<string, unknown>) => string = (_t, a) => `Updated x: ${String(a.status)} · €0.00.`) {
    const home = mkdtempSync(join(tmpdir(), "based-hook-"));
    dirs.push(home);
    const files = new OpenRunFiles(home), calls: string[] = [];
    const fire = (event: string, more: HookInput = {}, now = 1_000_000) => handleHook({ hook_event_name: event, session_id: "s1", ...more }, files, async (tool, args) => {
      calls.push([tool, args.id ?? args.run_id, args.status].filter(Boolean).join(" "));
      return answers(tool, args);
    }, now);
    const start = () => fire("PostToolUse", { tool_name: "mcp__based__run_tool", tool_input: { name: "create_run", args: { title: "x" } }, tool_response: [{ type: "text", text: `Registered your run (run id: ${RUN}). It shows as running` }] });
    return { home, files, calls, fire, start };
  }

  it("merkt sich den eigenen Lauf, meldet Warten und Weiterarbeiten je einmal und räumt nach „done“ auf", async () => {
    const s = session();
    await s.fire("Stop");
    expect(s.calls).toEqual([]);
    await s.start();
    expect(s.files.read("s1").runs).toEqual({ [RUN]: "running" });
    await s.fire("PermissionRequest");
    await s.fire("Stop");
    expect(s.calls).toEqual([`update_run ${RUN} needsYou`]);
    await s.fire("UserPromptSubmit");
    expect(s.calls.at(-1)).toBe(`update_run ${RUN} running`);
    await s.fire("PostToolUse", { tool_name: "mcp__based__update_run", tool_input: JSON.stringify({ id: RUN, status: "done", result: "ok" }), tool_response: "Updated x: Done · €0.00." });
    expect(existsSync(runsDir(s.home))).toBe(false);
    const n = s.calls.length;
    await s.fire("SessionEnd");
    expect(s.calls).toHaveLength(n);
  });

  it("ein in Based abgebrochener Lauf sagt es dem Modell einmal; nachgefragt wird höchstens alle 30 Sekunden", async () => {
    let cancelled = false;
    const s = session((tool) => (tool === "get_run" ? `- [${cancelled ? "Cancelled" : "Running"}] x` : "Updated x"));
    await s.start();
    await s.fire("PostToolUse", { tool_name: "Bash" }, 1_000_000);
    await s.fire("PostToolUse", { tool_name: "Bash" }, 1_020_000);
    expect(s.calls).toEqual([`get_run ${RUN}`]);
    cancelled = true;
    const said = await s.fire("PostToolUse", { tool_name: "Bash" }, 1_040_000);
    expect(JSON.parse(said!)).toMatchObject({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: expect.stringContaining(RUN) as string } });
    expect(await s.fire("PostToolUse", { tool_name: "Bash" }, 1_090_000)).toBeUndefined();
  });

  it("endet die Sitzung ohne Ergebnis, steht es am Lauf; ein Name mit Pfad darin wird nie zur Datei", async () => {
    const s = session();
    await s.start();
    await s.fire("SessionEnd");
    expect(s.calls).toEqual([`update_run ${RUN} failed`]);
    expect(existsSync(runsDir(s.home))).toBe(false);
    await s.fire("PostToolUse", { session_id: "../../evil", tool_name: "create_run", tool_response: `Registered your run (run id: ${RUN}).` });
    expect(existsSync(runsDir(s.home))).toBe(false);
  });

  it("scheitert nie: Server aus, kaputte Eingabe", async () => {
    for (const text of ["", "not json", JSON.stringify({ hook_event_name: "Stop", session_id: "s1" })]) {
      expect(await main(["hook", "claude"], { env: { BASED_URL: "http://127.0.0.1:9", BASED_TOKEN: "t".repeat(24) }, home: "/nonexistent", out: () => undefined, err: () => undefined, stdin: async () => text })).toBe(0);
    }
  });
});
