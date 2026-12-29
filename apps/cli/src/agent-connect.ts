// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// `based connect <claude|codex|opencode>` und `based disconnect …` (28.12.2026): richtet ein Programm so ein, dass es
// Aufgaben aus Based holt und den Stand zurückmeldet. Den MCP-Eintrag schreibt das Programm selbst (`<programm> mcp add`);
// Skill und Hooks legt Based an. Vorhandenes, das nicht von Based stammt, bleibt unverändert, und ein zweiter Aufruf
// ändert nichts.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import { desktopChannel, desktopPlaces } from "@based/core";
import { openCodePlugin, OWNED_MARK, PROGRAM_NAMES, skillText, withHooks, withoutHooks, type AgentProgram, type HooksFile } from "./agent-programs.js";
import { CLIError } from "./args.js";
import { defaultTarget } from "./install.js";

type Env = Record<string, string | undefined>;
export interface ConnectOptions { home: string; env: Env; hooks: boolean; out: (line: string) => void }

const which = (name: string, env: Env) => {
  for (const dir of (env.PATH ?? "").split(delimiter).filter((d) => d.startsWith("/"))) {
    const p = join(dir, name);
    try { accessSync(p, constants.X_OK); if (statSync(p).isFile()) return p; } catch { /* nächster */ }
  }
  return undefined;
};

/** Der Befehl, den die Programme später starten: der installierte Starter mit vollem Pfad (sie kennen den PATH der Shell oft nicht). */
export function selfCommand(home: string, env: Env, script = process.argv[1]): string[] {
  const channel = desktopChannel(env.BASED_CHANNEL);
  const target = defaultTarget(home, channel);
  if (existsSync(target)) return [target];
  const found = which(desktopPlaces(channel).cliName, env);
  if (found) return [found];
  if (script && basename(script) === "based.js" && existsSync(script)) return [process.execPath, script];
  throw new CLIError("The `based` command isn't installed yet. In the Based app: Settings → Sync & server → Advanced → Command line tool.");
}

function places(program: AgentProgram, home: string, env: Env) {
  const claude = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const codex = env.CODEX_HOME || join(home, ".codex");
  const opencode = join(env.XDG_CONFIG_HOME || join(home, ".config"), "opencode");
  switch (program) {
    case "claude": return { skill: join(claude, "skills", "based", "SKILL.md"), hooks: join(claude, "settings.json"), mcp: [env.CLAUDE_CONFIG_DIR ? join(claude, ".claude.json") : join(home, ".claude.json")] };
    case "codex": return { skill: join(home, ".agents", "skills", "based", "SKILL.md"), hooks: join(codex, "hooks.json"), mcp: [join(codex, "config.toml")] };
    case "opencode": return { skill: join(opencode, "skills", "based", "SKILL.md"), plugin: join(opencode, "plugins", "based.js"), mcp: ["opencode.jsonc", "opencode.json"].map((f) => join(opencode, f)) };
  }
}

const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return undefined; } };

/** Ganz oder gar nicht schreiben. Ist die Datei ein Link (dotfiles), wird sein Ziel ersetzt, nicht der Link. */
function write(path: string, text: string) {
  const target = existsSync(path) ? realpathSync(path) : path;
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode });
  renameSync(tmp, target);
}

function exec(command: string, args: string[], env: Env): { ok: boolean; text: string } {
  const r = spawnSync(command, args, { env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
  return { ok: r.status === 0, text: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() || (r.error?.message ?? "") };
}

/** Hat das Programm schon einen Eintrag „based“? Den richtet der Nutzer vielleicht anders ein (eigener Server, eigenes Token). */
function hasEntry(program: AgentProgram, files: readonly string[]): boolean {
  const pattern = program === "codex" ? /^\s*\[mcp_servers\.(?:based|"based")\]/m : /"based"\s*:\s*\{/;
  return files.some((f) => {
    const text = read(f);
    if (!text) return false;
    if (program !== "claude") return pattern.test(text);
    // ~/.claude.json führt auch Projekte; nur der Eintrag für alle Ordner zählt.
    try { return !!(JSON.parse(text) as { mcpServers?: Record<string, unknown> }).mcpServers?.based; } catch { return pattern.test(text); }
  });
}

function ownedFile(path: string, text: string, what: string, out: (l: string) => void) {
  const old = read(path);
  if (old !== undefined && !old.includes(OWNED_MARK)) return out(`- ${what}: left alone, ${path} is not from Based.`);
  if (old !== text) write(path, text);
  out(`✓ ${what}: ${path}`);
}

function hooksFile(path: string): HooksFile | undefined {
  const text = read(path);
  if (text === undefined || !text.trim()) return {};
  try {
    const v = JSON.parse(text) as HooksFile;
    return v && typeof v === "object" && !Array.isArray(v) && (v.hooks === undefined || (typeof v.hooks === "object" && v.hooks !== null && !Array.isArray(v.hooks))) ? v : undefined;
  } catch { return undefined; }
}

export function connectProgram(program: AgentProgram, o: ConnectOptions): void {
  const name = PROGRAM_NAMES[program], { out, home, env } = o;
  const exe = which(program, env);
  if (!exe) throw new CLIError(`${name} isn't installed (no \`${program}\` in your PATH). Install it, sign in once, then run this again.`);
  const command = selfCommand(home, env);
  const at = places(program, home, env);
  const version = program === "opencode" ? /(\d+)\.\d+/.exec(exec(exe, ["--version"], env).text)?.[1] : undefined;

  if (hasEntry(program, at.mcp)) out("✓ Access: already set up, left as it is.");
  else {
    const add = program === "claude" ? ["mcp", "add", "--scope", "user", "based", "--", ...command, "mcp"]
      : program === "codex" ? ["mcp", "add", "based", "--", ...command, "mcp"]
        : ["mcp", "add", "based", ...(version === "1" ? [] : ["--global"]), "--", ...command, "mcp"];
    const r = exec(exe, add, env);
    if (!r.ok || !hasEntry(program, at.mcp)) throw new CLIError(`${name} didn't accept the Based entry: ${r.text.split("\n").slice(-3).join(" ").slice(0, 400)}`);
    out(`✓ Access: ${name} starts \`${[...command, "mcp"].join(" ")}\`. No token is stored there.`);
  }
  ownedFile(at.skill, skillText(program), "Instructions", out);

  if (!o.hooks) out("- Automatic status: skipped.");
  else if ("plugin" in at) {
    if (version === "1") ownedFile(at.plugin!, openCodePlugin(command, home), "Automatic status", out);
    else out("- Automatic status: not available for this OpenCode version yet. The agent reports itself.");
  } else {
    const file = hooksFile(at.hooks!);
    if (!file) out(`- Automatic status: left alone, ${at.hooks} isn't valid JSON.`);
    else {
      const next = JSON.stringify(withHooks(file, program, command, home), null, 2) + "\n";
      if (next !== read(at.hooks!)) write(at.hooks!, next);
      out(`✓ Automatic status: ${at.hooks}`);
    }
  }
  out("");
  out(`${name} is connected. Start a new session and say, for example: “Take my next task from Based.”`);
  if (version === "1" && o.hooks) out("The next start of OpenCode can take a minute: it downloads its plugin support once.");
  if (program === "codex" && o.hooks) out("Codex asks once whether it may run the new hooks. Open /hooks in Codex and trust them, or status changes won't show up by themselves.");
}

export function disconnectProgram(program: AgentProgram, o: Omit<ConnectOptions, "hooks">): void {
  const name = PROGRAM_NAMES[program], { out, home, env } = o;
  const at = places(program, home, env);
  for (const path of [at.skill, "plugin" in at ? at.plugin! : undefined]) {
    if (!path || !read(path)?.includes(OWNED_MARK)) continue;
    rmSync(path);
    if (path === at.skill) try { rmdirSync(dirname(path)); } catch { /* eigene Dateien daneben bleiben */ }
    out(`Removed ${path}`);
  }
  if ("hooks" in at && existsSync(at.hooks!)) {
    const file = hooksFile(at.hooks!);
    if (file) {
      const next = withoutHooks(file, program);
      if (JSON.stringify(next) !== JSON.stringify(file)) {
        if (program === "codex" && !Object.keys(next).length) rmSync(at.hooks!); else write(at.hooks!, JSON.stringify(next, null, 2) + "\n");
        out(`Removed the Based hooks from ${at.hooks}`);
      }
    }
  }
  // Den Zugang nimmt nur weg, wer ihn meint: er kann älter sein als `based connect` und andere Dinge tragen.
  if (hasEntry(program, at.mcp)) {
    out(program === "opencode" ? `${name} still has access to Based. To remove it, delete “based” under “mcp” in ${at.mcp.find((f) => existsSync(f))}.`
      : `${name} still has access to Based. To remove it: ${program} mcp remove ${program === "claude" ? "--scope user " : ""}based`);
  } else out(`${name} is no longer connected.`);
}
