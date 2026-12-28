// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// T3 Code (28.12.2026) über sein eigenes Kommando `t3 thread`, den dokumentierten Weg für Skripte auf demselben Rechner
// (docs/user/outside-agents.md, „Host scripts“). Based meldet sich dort nicht an und liest keine Daten von T3 Code
// selbst. Jeder Aufruf startet einen Prozess (rund 0,8 s): Ruhige Projekte werden deshalb seltener gefragt.
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CodingError, type CodingSessions, type HostAgent, type HostProgram } from "@based/brain";
import { which } from "@based/brain/acp-node";
import { z } from "zod";
import { allowedFolder, type HostConnector, type HostStart } from "./agent-hosts.js";
import type { RuntimeAccounts } from "./runtime-accounts.js";

const row = z.object({
  threadId: z.string().min(1).max(200), title: z.string(), status: z.string(), latestRunId: z.string().nullish(), providerInstanceId: z.string(), model: z.string(),
  waitingForInput: z.boolean().optional(), pendingBackgroundTasks: z.array(z.unknown()).optional(), settled: z.boolean().optional(), updatedAt: z.string(),
});
type Row = z.infer<typeof row>;
const shown = z.object({ thread: z.object({ worktreePath: z.string().nullish() }), messages: z.array(z.object({ role: z.string(), text: z.string() })), error: z.string().nullish() });

const BUSY = new Set(["preparing", "queued", "starting", "running", "waiting"]);
const NAMES: Record<string, string> = { claudeAgent: "Claude Code", codex: "Codex", opencode: "OpenCode", cursor: "Cursor", grok: "Grok", antigravity: "Antigravity" };
const nameOf = (provider: string) => Object.hasOwn(NAMES, provider) ? NAMES[provider]! : provider.slice(0, 60);
/** Diese Kurznamen kennt T3 Code für Claude immer. Bei anderen Anbietern zeigt erst ein Gespräch, welche Modelle es gibt. */
const CLAUDE = [{ model: "opus", name: "Opus" }, { model: "sonnet", name: "Sonnet" }];
const DEFAULT: HostProgram = { id: "default", name: "Default of the project", agent: "T3 Code" };

const NOT_RUNNING = "T3 Code is not running on this computer. Start it there.";
const NO_COMMAND = "The command `t3` was not found on this computer. T3 Code installs it with `npx t3 install`.";
const TIMES = { busy: 2_500, quiet: 30_000, none: 600_000 };
const PER_PROJECT = 50, FOLDERS = 40, TIMEOUT_MS = 30_000;
/** Nur was das Kommando braucht. Token und Schlüssel von Based gehen nicht mit. */
const ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TZ", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "T3CODE_HOME", "NODE_EXTRA_CA_CERTS"];

class T3Refusal extends CodingError {}
interface Project { folder: string; rows: Row[]; nextAt: number }

export class T3Code implements HostConnector {
  readonly id = "t3" as const;
  private readonly projects = new Map<string, Project>();
  private readonly texts = new Map<string, { at: string; text: string }>();
  /** Den Worktree nennt nur das einzelne Gespräch, nicht die Liste. */
  private readonly trees = new Map<string, string>();
  constructor(private readonly coding: CodingSessions, private readonly profiles: RuntimeAccounts, private readonly times = TIMES) {}

  programs(): HostProgram[] {
    const claude = this.coding.agents().some((a) => a.id === "claude");
    const all = new Map<string, HostProgram>([[DEFAULT.id, DEFAULT]]);
    if (claude) for (const m of CLAUDE) all.set(`claudeAgent/${m.model}`, { id: `claudeAgent/${m.model}`, name: `Claude Code · ${m.name}`, agent: "Claude Code" });
    // Womit dort schon gearbeitet wird, das neueste zuerst.
    for (const r of [...this.projects.values()].flatMap((p) => p.rows).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      const id = `${r.providerInstanceId}/${r.model}`;
      if (all.size < 12 && id.length <= 60 && !all.has(id)) all.set(id, { id, name: `${nameOf(r.providerInstanceId)} · ${r.model}`, agent: nameOf(r.providerInstanceId) });
    }
    return [...all.values()];
  }

  private async run(args: string[], input?: string): Promise<string> {
    const { env, home } = this.profiles.host, own = join(home, ".local", "bin", "t3");
    const command = await which("t3", env) ?? (existsSync(own) ? own : undefined);
    if (!command) throw new CodingError(NO_COMMAND, 503);
    return new Promise((resolve, reject) => {
      const child = execFile(command, args, { cwd: home, env: { ...Object.fromEntries(ENV.flatMap((k) => env[k] === undefined ? [] : [[k, env[k]]])), HOME: home, NO_COLOR: "1" }, timeout: TIMEOUT_MS, maxBuffer: 8 << 20, encoding: "utf8" }, (e, stdout, stderr) => {
        if (!e) return resolve(stdout);
        const said = stderr.replace(/\p{Cc}/gu, " ").replace(/^\s*ERROR\s+/, "").replace(/\s+/g, " ").trim().slice(0, 300);
        reject(/No running T3 Code server|Could not reach the T3 Code server/.test(said) ? new CodingError(NOT_RUNNING, 503)
          : new T3Refusal(said ? `T3 Code says: ${said}` : "T3 Code did not answer. Check it there.", 409));
      });
      child.stdin?.on("error", () => undefined).end(input ?? "");
    });
  }

  /** Freigegebene Ordner, in denen es ein Projekt geben kann: sie selbst und die Git-Ordner direkt darin. */
  private candidates(): string[] {
    const found = new Set(this.projects.keys());
    for (const root of this.coding.roots) {
      const dir = allowedFolder(this.coding, root);
      if (!dir) continue;
      found.add(dir);
      try {
        for (const d of readdirSync(dir, { withFileTypes: true })) if (found.size < FOLDERS && d.isDirectory() && !d.name.startsWith(".") && existsSync(join(dir, d.name, ".git"))) found.add(join(dir, d.name));
      } catch { /* nicht lesbar */ }
    }
    return [...found];
  }

  private async load(folder: string) {
    let rows: Row[] = [], known = true;
    try { rows = row.array().parse(JSON.parse(await this.run(["thread", "list", `--project=${folder}`, "--json"]))).filter((r) => !r.settled).slice(0, PER_PROJECT); }
    catch (e) {
      if (!(e instanceof T3Refusal) || !e.message.includes("No T3 Code project matches")) throw e;
      known = false;
    }
    const busy = rows.some((r) => stateOf(r) !== "ready");
    this.projects.set(folder, { folder, rows, nextAt: Date.now() + (known ? busy ? this.times.busy : this.times.quiet : this.times.none) });
  }

  async list(): Promise<HostAgent[]> {
    const due = this.candidates().filter((f) => (this.projects.get(f)?.nextAt ?? 0) <= Date.now());
    // Der erste allein: Läuft T3 Code nicht, genügt ein Aufruf, um es zu wissen.
    const first = due.shift();
    if (first) await this.load(first);
    await Promise.all([0, 1].map(async () => { for (let f = due.shift(); f; f = due.shift()) await this.load(f); }));
    const seen = new Set<string>();
    // Ein Pfad mitten in einem Projekt zeigt dasselbe Projekt: der kürzeste Ordner gewinnt.
    return [...this.projects.values()].sort((a, b) => a.folder.length - b.folder.length).flatMap((p) => p.rows.flatMap((r) => {
      if (seen.has(r.threadId)) return [];
      seen.add(r.threadId);
      return [{ id: r.threadId, name: nameOf(r.providerInstanceId), ...(r.title ? { title: r.title.slice(0, 120) } : {}), state: stateOf(r), ...(r.latestRunId && !BUSY.has(r.status) ? { answered: true } : {}), folder: this.trees.get(r.threadId) ?? p.folder }];
    }));
  }

  private find(id: string): { row: Row; project: Project } {
    for (const project of this.projects.values()) { const r = project.rows.find((x) => x.threadId === id); if (r) return { row: r, project }; }
    throw new CodingError("This thread is no longer open in T3 Code.", 409);
  }

  async start(o: HostStart) {
    // Genau dieser Ordner: Ein Projekt darüber würde außerhalb der Freigabe arbeiten.
    try { await this.run(["project", "add", o.folder]); }
    catch (e) { if (!(e instanceof T3Refusal) || !e.message.includes("already exists")) throw e; }
    const [provider, ...model] = o.program === DEFAULT.id ? [] : o.program.split("/");
    let out: string;
    try {
      out = await this.run(["thread", "start", o.folder, "-", `--title=${o.title.trim().slice(0, 80) || "Untitled"}`, ...(o.worktree ? ["--worktree=HEAD"] : ["--local"]),
        ...(provider ? [`--provider=${provider}`, `--model=${model.join("/")}`] : []), "--json"], o.text);
    } catch (e) {
      if (e instanceof T3Refusal && e.message.includes("no default model")) throw new CodingError("This project has no default model in T3 Code. Pick another agent, or set the model there.", 409);
      throw e;
    }
    const { threadId } = z.object({ threadId: z.string() }).parse(JSON.parse(out));
    await this.load(o.folder);
    if (o.worktree) await this.read(threadId).catch(() => undefined);
    return { id: threadId, folder: this.trees.get(threadId) ?? o.folder };
  }

  async read(id: string) {
    const { row: r } = this.find(id), had = this.texts.get(id);
    if (had?.at === r.updatedAt) return had.text;
    const { thread, messages, error } = shown.parse(JSON.parse(await this.run(["thread", "show", id, "--messages=20", "--json"])));
    const text = [...messages.map((m) => m.role === "user" ? m.text.split("\n").map((l) => "> " + l).join("\n") : m.text), ...(error ? ["Error: " + error] : [])].join("\n\n").slice(-12_000);
    if (thread.worktreePath) this.trees.set(id, thread.worktreePath);
    if (this.texts.size > 50) this.texts.clear();
    this.texts.set(id, { at: r.updatedAt, text });
    return text;
  }

  async send(id: string, text: string) {
    const { project } = this.find(id);
    // Frisch nachsehen: Wartet dort eine Frage, nähme T3 Code den Text als Antwort darauf.
    await this.load(project.folder);
    if (stateOf(this.find(id).row) === "needs") throw new CodingError("Needs you. Answer the question in T3 Code first.", 409);
    await this.run(["thread", "send", id, "-", "--json"], text);
    await this.load(project.folder);
  }

  async open(id: string) {
    try { await this.run(["app", this.find(id).project.folder]); }
    catch (e) { throw e instanceof T3Refusal ? new CodingError("The T3 Code desktop app is not open on that computer. Open the thread in T3 Code yourself.", 409) : e; }
  }
}

const stateOf = (r: Row): HostAgent["state"] => r.waitingForInput ? "needs" : BUSY.has(r.status) || r.pendingBackgroundTasks?.length ? "working" : "ready";
