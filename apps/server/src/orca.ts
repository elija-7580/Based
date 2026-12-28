// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Orca (28.12.2026) über sein eigenes Kommando mit `--json`. Ein Agent ist dort ein Chat oder ein Terminal; was ein
// Start wird, entscheidet die Einstellung in Orca. Texte an ein Terminal nimmt Orca nicht an, solange dort eine
// Freigabe offen ist. `orca open` ruft Based nie auf: Es holte das Fenster über die Arbeit des Nutzers.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CodingError, type CodingSessions, type HostAgent, type HostProgram } from "@based/brain";
import { z } from "zod";
import { allowedFolder, type HostConnector, type HostStart } from "./agent-hosts.js";
import { findCommand, oneLine, runCommand } from "./host-command.js";
import type { RuntimeAccounts } from "./runtime-accounts.js";

const row = z.object({
  orcaSessionId: z.string().nullish(), kind: z.string(), agent: z.string().nullish(), state: z.string(), worktreeId: z.string(), hostId: z.string().optional(),
  paneKey: z.string().min(1).max(200), terminalHandle: z.string().optional(), title: z.string().nullish(), lastAssistantMessage: z.string().nullish(),
});
type Row = z.infer<typeof row>;
const launched = z.object({
  outcome: z.object({ kind: z.string(), sessionId: z.string().optional(), paneKey: z.string().optional() }),
  worktreeId: z.string(), prompt: z.object({ outcome: z.string() }).optional(),
});
const entry = z.object({ kind: z.string(), role: z.string().optional(), text: z.string().optional(), name: z.string().optional(), tools: z.array(z.object({ name: z.string() })).optional() });

const NOT_RUNNING = "Orca is not running on this computer. Start it there.";
const NO_COMMAND = "Orca's command was not found on this computer. Install Orca, then turn on its command in Orca's settings.";
const TOO_OLD = "This version of Orca is too old for Based. Update it there.";
const TIMEOUT_MS = 30_000;
/** Orca wartet bis zu einer Minute, ob ein Terminal die Aufgabe annimmt. */
const LAUNCH_MS = 100_000;
const PROGRAMS_MS = 300_000;
const NAMES: Record<string, string> = { claude: "Claude Code" };

class OrcaRefusal extends CodingError { constructor(readonly said: string, message: string) { super(message, 409); } }

/** `Projekt::Ordner`, bei Ordnern ohne Git noch `::workspace:…`. */
const placeOf = (worktreeId: string) => { const [repo = "", path = ""] = worktreeId.split("::"); return { repo, path }; };
/** Ein Chat behält seine Kennung, ein Terminal seinen Platz: Dessen Gespräch wechselt mit /clear. */
const idOf = (r: Row) => r.kind === "chat" && r.orcaSessionId ? r.orcaSessionId : r.paneKey;
const stateOf = (r: Row): HostAgent["state"] => r.state === "working" ? "working" : r.state === "blocked" || r.state === "waiting" ? "needs" : r.state === "done" ? "ready" : "unknown";

export class Orca implements HostConnector {
  readonly id = "orca" as const;
  private rows: Row[] = [];
  private agents: HostProgram[] = [];
  private agentsAt = 0;
  /** Ordner der Projekte: Worktrees liegen bei Orca außerhalb davon. */
  private readonly repos = new Map<string, string>();
  constructor(private readonly coding: CodingSessions, private readonly profiles: RuntimeAccounts) {}

  programs() { return this.agents; }

  private async run<T>(schema: z.ZodType<T>, args: string[], timeoutMs = TIMEOUT_MS): Promise<T> {
    const { env, home } = this.profiles.host, linux = process.platform === "linux";
    // Unter Linux ist `orca` meist der Bildschirmleser von GNOME.
    const command = await findCommand(this.profiles, linux ? "orca-ide" : "orca", linux ? [join(home, ".local", "bin", "orca-ide")]
      : ["/usr/local/bin/orca", "/Applications/Orca.app/Contents/Resources/bin/orca", join(home, "Applications/Orca.app/Contents/Resources/bin/orca")]);
    if (!command) throw new CodingError(NO_COMMAND, 503);
    const { stdout, stderr } = await runCommand(this.profiles, command, [...args, "--json"], { timeoutMs, keep: ["ORCA_USER_DATA", "ORCA_USER_DATA_PATH"].filter((k) => env[k] !== undefined) });
    let answer: { ok?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } };
    try { answer = JSON.parse(stdout) as typeof answer; } catch { throw new OrcaRefusal("", oneLine(stderr) ? `Orca says: ${oneLine(stderr)}` : "Orca did not answer. Check it there."); }
    if (answer.ok !== true) {
      const code = String(answer.error?.code ?? "");
      if (code === "runtime_unavailable") throw new CodingError(NOT_RUNNING, 503);
      if (code === "incompatible_runtime" || code === "method_not_found") throw new CodingError(TOO_OLD, 503);
      throw new OrcaRefusal(code, `Orca says: ${oneLine(String(answer.error?.message ?? code))}`);
    }
    const parsed = schema.safeParse(answer.result);
    if (!parsed.success) throw new CodingError("Based does not understand this version of Orca.", 503);
    return parsed.data;
  }

  private async load() {
    const { agents } = await this.run(z.object({ agents: row.array() }), ["agent", "list"]);
    this.rows = agents.filter((r) => (r.hostId ?? "local") === "local");
    if (this.rows.some((r) => !this.repos.has(placeOf(r.worktreeId).repo))) {
      const { repos } = await this.run(z.object({ repos: z.array(z.object({ id: z.string(), path: z.string() })) }), ["repo", "list"]);
      for (const r of repos) this.repos.set(r.id, r.path);
    }
  }

  async list(): Promise<HostAgent[]> {
    await this.load();
    if (Date.now() - this.agentsAt > PROGRAMS_MS) {
      const { agents } = await this.run(z.object({ agents: z.array(z.object({ id: z.string().max(60), name: z.string(), default: z.boolean().optional() })) }), ["agent", "installed"]);
      this.agents = agents.sort((a, b) => Number(!!b.default) - Number(!!a.default)).map((a) => ({ id: a.id, name: NAMES[a.id] ?? a.name.slice(0, 60) }));
      this.agentsAt = Date.now();
    }
    return this.rows.flatMap((r) => {
      const folder = this.folderOf(r);
      return folder ? [{
        id: idOf(r), name: this.nameOf(r.agent), ...(r.title ? { title: r.title.slice(0, 120) } : {}), state: stateOf(r),
        ...(r.state === "done" && r.lastAssistantMessage ? { answered: true } : {}), folder,
      }] : [];
    });
  }

  private nameOf(agent: string | null | undefined) { return this.agents.find((p) => p.id === agent)?.name ?? NAMES[agent ?? ""] ?? agent?.slice(0, 60) ?? "Agent"; }

  /** Freigegeben ist auch ein Worktree, dessen Projekt in einem freigegebenen Ordner liegt. */
  private folderOf(r: Row): string | undefined {
    const { repo, path } = placeOf(r.worktreeId);
    return allowedFolder(this.coding, path) ?? (allowedFolder(this.coding, this.repos.get(repo) ?? "") ? path : undefined);
  }

  private find(id: string): Row {
    const r = this.rows.find((x) => idOf(x) === id);
    if (!r || !this.folderOf(r)) throw new CodingError("This agent is no longer open in Orca.", 409);
    return r;
  }

  async start(o: HostStart) {
    const git = existsSync(join(o.folder, ".git"));
    if (o.worktree && !git) throw new CodingError("A separate worktree needs the root folder of a Git repository.", 409);
    // Kennt Orca den Ordner schon, ändert das nichts.
    await this.run(z.unknown(), ["repo", "add", "--path", o.folder, "--kind", git ? "git" : "folder"]);
    const agent = ["--agent", o.program, `--prompt=${o.text}`];
    const l = o.worktree
      ? (await this.run(z.object({ launch: launched }), ["worktree", "create", "--repo", `path:${o.folder}`, `--name=${o.title.replace(/\p{Cc}/gu, " ").trim().slice(0, 60) || "Untitled"}`, "--no-parent", ...agent], LAUNCH_MS)).launch
      : await this.run(launched, ["agent", "launch", "--worktree", `path:${o.folder}`, ...agent], LAUNCH_MS);
    if (l.prompt?.outcome === "not-delivered") throw new CodingError(`Orca opened ${this.nameOf(o.program)}, but it did not take the task. It may show a question first. Look there, then try again.`, 409);
    const id = l.outcome.kind === "structured" ? l.outcome.sessionId : l.outcome.paneKey;
    if (!id) throw new CodingError(TOO_OLD, 503);
    await this.load();
    return { id, folder: placeOf(l.worktreeId).path || o.folder };
  }

  async read(id: string) {
    const r = this.find(id);
    if (r.orcaSessionId) {
      try {
        const { entries } = await this.run(z.object({ entries: entry.array() }), ["agent", "read", `orca_session_id:${r.orcaSessionId}`, "--limit", "40"]);
        const said = entries.map(lineOf).filter(Boolean).join("\n\n");
        if (said || !r.terminalHandle) return said.slice(-12_000);
      } catch (e) { if (!(e instanceof OrcaRefusal) || !r.terminalHandle) throw e; }
    }
    if (!r.terminalHandle) return "";
    // Noch ohne Gespräch: Was das Terminal zeigt, etwa die Frage, ob dem Ordner zu trauen ist.
    const { terminal } = await this.run(z.object({ terminal: z.object({ tail: z.array(z.string()) }) }), ["terminal", "read", "--terminal", r.terminalHandle]);
    return terminal.tail.join("\n").slice(-12_000);
  }

  async send(id: string, text: string) {
    await this.load();
    const r = this.find(id);
    if (stateOf(r) === "needs") throw new CodingError("Needs you. Answer the question in Orca first.", 409);
    try {
      if (r.kind === "chat") await this.run(z.unknown(), ["agent", "send", "--id", `orca_session_id:${r.orcaSessionId}`, `--text=${text}`]);
      else if (r.terminalHandle) await this.run(z.unknown(), ["terminal", "send", "--terminal", r.terminalHandle, `--text=${text}`, "--enter"]);
      else throw new CodingError("This agent sleeps in Orca. Open it there first.", 409);
    } catch (e) { throw e instanceof OrcaRefusal && e.said === "agent_prompt_blocked" ? new CodingError("Needs you. Answer the question in Orca first.", 409) : e; }
    await this.load();
  }

  async open(id: string) {
    const r = this.find(id);
    const shown = r.terminalHandle ? (await this.run(z.object({ focus: z.object({ navigated: z.boolean().optional() }) }), ["terminal", "switch", "--terminal", r.terminalHandle])).focus.navigated
      : (await this.run(z.object({ hostWindow: z.string().optional() }), ["worktree", "activate", "--worktree", `id:${r.worktreeId}`])).hostWindow === "requested";
    if (!shown) throw new CodingError("No Orca window is open on that computer. Open the agent in Orca yourself.", 409);
  }
}

function lineOf(e: z.infer<typeof entry>): string {
  const tools = e.kind === "tool" ? [`[${e.name ?? "Tool"}]`] : (e.tools ?? []).map((t) => `[${t.name}]`);
  const text = e.role === "user" ? (e.text ?? "").split("\n").map((l) => "> " + l).join("\n") : e.kind === "error" ? `Error: ${e.text ?? ""}` : e.text ?? "";
  return [text, ...tools].filter(Boolean).join("\n");
}
