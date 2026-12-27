// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CodingError, childEnvironment, pathWithin, type AgentDefinition, type CodingSessions } from "@based/brain";
import { createLogger } from "./log.js";
import type { CodingHost } from "./plan-backend.js";

export type Provider = "claude" | "codex";
export interface RuntimeAccount { id: string; provider: Provider; name: string; original?: boolean; disconnected?: boolean }
const defaults = (): RuntimeAccount[] => [
  { id: "claude", provider: "claude", name: "Personal", original: true },
  { id: "codex", provider: "codex", name: "Personal", original: true },
];
function privateDir(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) throw new CodingError("Use a private account folder owned by the server user.", 409);
  return realpathSync(dir);
}
function canonical(path: string) { return existsSync(path) ? realpathSync(path) : resolve(path); }

/** All four local stores share the same private directory, separate from every Coding project. */
export function ensureRuntimeDir(coding: CodingSessions, root: string) {
  const accountDir = canonical(root);
  for (const dir of coding.roots) {
    const project = canonical(dir);
    if (pathWithin(project, accountDir) || pathWithin(accountDir, project)) {
      throw new CodingError("Choose a separate project folder for Coding. On Mac, remove the BASED_CODING_ROOT override and restart to use the private default. For a standalone server, check --coding-root.", 409);
    }
  }
  privateDir(root);
}

/** Never put credentials or the account directory into a workspace record. */
export class RuntimeAccounts {
  readonly root: string;
  private readonly file: string;
  private rows: RuntimeAccount[];
  private readOnly = false;
  private detachedHomes = false;
  constructor(readonly host: CodingHost, readonly coding: CodingSessions) {
    this.root = join(canonical(host.home), ".based-agent-accounts");
    this.file = join(this.root, "accounts.json");
    this.rows = this.load();
    coding.profile = (agent, id) => this.prepare(agent, id);
  }
  private load(): RuntimeAccount[] {
    if (!existsSync(this.root)) return defaults();
    // A damaged index cannot tell us whether the owner had disconnected a subscription.
    const disconnected = () => defaults().map(a => ({ ...a, disconnected: true }));
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
    let regular = false;
    try {
      if (!lstatSync(this.root).isDirectory()) throw Error();
      const names = readdirSync(this.root);
      this.detachedHomes = names.some(n => uuid.test(n));
      if (!names.includes("accounts.json")) {
        return this.detachedHomes || names.some(n => n.startsWith("accounts.json.unreadable-")) ? disconnected() : defaults();
      }
      regular = lstatSync(this.file).isFile();
      if (!regular) throw Error();
      const data = JSON.parse(readFileSync(this.file, "utf8"));
      const rows: RuntimeAccount[] = data.accounts;
      if (data.v !== 1 || !Array.isArray(rows) || new Set(rows.map(a => a.id)).size !== rows.length ||
          !defaults().every(base => rows.some(a => a.original && a.id === base.id)) ||
          rows.some(a => !["claude", "codex"].includes(a.provider) || typeof a.name !== "string" || !a.name.trim() ||
            typeof a.id !== "string" || (a.original !== undefined && typeof a.original !== "boolean") ||
            (a.disconnected !== undefined && typeof a.disconnected !== "boolean") ||
            (a.original ? a.id !== a.provider : !uuid.test(a.id)))) throw Error();
      return rows;
    } catch {
      const backup = "accounts.json.unreadable-" + randomUUID();
      try {
        if (!regular) throw Error();
        renameSync(this.file, join(this.root, backup));
      } catch {
        this.readOnly = this.detachedHomes = true;
        createLogger().warning("Could not move unreadable accounts.json. Account changes are disabled.");
        return disconnected();
      }
      createLogger().warning("Moved unreadable accounts.json. Reconnect subscriptions in Runtimes.", { backup });
      return disconnected();
    }
  }
  cli(a: RuntimeAccount): CodingHost {
    if (a.disconnected) throw new CodingError("Reconnect this account first.", 409);
    const host = this.target(a);
    return !this.detachedHomes && this.rows.every(r => r.original) ? host : { ...host, guard: this.isolation(a) };
  }
  list() { return this.rows.map(a => ({ ...a })); }
  account(id: string) {
    const row = this.rows.find(a => a.id === id);
    if (!row) throw new CodingError("Choose an existing account.", 404);
    return row;
  }
  private save(rows: RuntimeAccount[]) {
    if (this.readOnly) throw new CodingError("Check accounts.json and restart before changing accounts.", 409);
    ensureRuntimeDir(this.coding, this.root);
    const tmp = join(this.root, randomUUID());
    writeFileSync(tmp, JSON.stringify({ v: 1, accounts: rows }), { flag: "wx", mode: 0o600 });
    renameSync(tmp, this.file);
    this.rows = rows;
  }
  change(action: unknown, id: string, name?: string) {
    const add = action === "add";
    if (add && id !== "claude" && id !== "codex") throw new CodingError("Choose Claude Code or Codex.", 400);
    const row: RuntimeAccount = add ? { id: randomUUID(), provider: id as Provider, name: "" } : { ...this.account(id) };
    if (add || action === "rename") {
      const label = name?.trim();
      if (!label || label.length > 50 || /\p{C}/u.test(label)) throw new CodingError("Give this account a short name.", 400);
      if (this.rows.some(a => a.id !== row.id && a.provider === row.provider && a.name.toLowerCase() === label.toLowerCase())) throw new CodingError("That name is already in use.", 409);
      row.name = label;
    } else if (action === "disconnect" || action === "connect") {
      if (this.coding.list().some(s => (s.account ?? s.agentId) === id && !["closed","failed"].includes(s.state))) throw new CodingError("Close this account’s sessions first.", 409);
      row.disconnected = action === "disconnect";
    } else throw new CodingError("Unknown account action.", 400);
    if (add) {
      if (this.rows.length >= 24) throw new CodingError("Too many accounts.", 409);
      this.isolation(row);
      if (this.rows.every(a => a.original) && this.coding.list().some(s => !["failed","closed"].includes(s.state))) throw new CodingError("Close open sessions before adding a second account.", 409);
    }
    this.save(add ? [...this.rows, row] : this.rows.map(a => a.id === id ? row : a));
    this.coding.forgetLogin(row.provider);
    return row;
  }
  target(a: RuntimeAccount): CodingHost {
    if (a.original) return this.host;
    ensureRuntimeDir(this.coding, this.root);
    const home = privateDir(join(this.root, a.id));
    const key = a.provider === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR";
    const dir = privateDir(join(home, "." + a.provider));
    return { home, approvedEnv: {}, env: { HOME: home, [key]: dir, PATH: this.host.env.PATH, LANG: "en_US.UTF-8", TMPDIR: privateDir(join(home,"tmp")) } };
  }
  /** Restrict filesystem access for the entire process tree, including future sibling homes. */
  isolation(a?: RuntimeAccount) {
    const env = this.host.env;
    const hidden = [this.root, ...["codex","claude"].filter(p => !a?.original || a.provider !== p)
      .flatMap(p => [join(this.host.home, "." + p), env[p === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"] || join(this.host.home, "." + p)])];
    if (!a?.original || a.provider !== "claude") hidden.push(join(this.host.home, ".claude.json"));
    const paths = [...new Set(hidden.map(canonical))];
    const home = a && !a.original ? join(this.root, a.id) : undefined;
    if (process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec")) {
      const sub = (s: string) => "(subpath " + JSON.stringify(s) + ")";
      const profile = ["(version 1)(allow default)", ...paths.map(p => "(deny file-read* file-write* " + sub(p) + ")"),
        ...(home ? ["(allow file-read* file-write* " + sub(home) + ")", '(deny mach-lookup (global-name "com.apple.securityd"))'] : [])].join("\n");
      return { command: "/usr/bin/sandbox-exec", args: ["-p", profile] };
    }
    if (process.platform === "linux" && existsSync("/usr/bin/bwrap")) {
      const args = ["--die-with-parent","--unshare-pid","--bind","/","/","--proc","/proc"];
      for (const p of paths.filter(existsSync)) args.push(...(lstatSync(p).isDirectory() ? ["--tmpfs",p] : ["--ro-bind","/dev/null",p]));
      if (home) args.push("--bind",home,home);
      return { command: "/usr/bin/bwrap", args: [...args,"--"] };
    }
    throw new CodingError("Separate accounts need macOS sandbox-exec or Linux bubblewrap.", 409);
  }
  prepare(agent: AgentDefinition, id?: string): AgentDefinition {
    const a = id || agent.id === "claude" || agent.id === "codex" ? this.account(id || agent.id) : undefined;
    if (a && (a.disconnected || a.provider !== agent.id)) throw new CodingError("This account is unavailable for that program.", 409);
    if (!this.detachedHomes && this.rows.every(r => r.original)) return agent;
    const target = a ? this.target(a) : this.host;
    const guard = this.isolation(a);
    const env = childEnvironment(target.env, { agentId: agent.id, approved: target.approvedEnv[agent.id] ?? [], extra: a && !a.original ? {} : agent.env });
    return { ...agent, ...guard, args: [...guard.args, agent.command, ...agent.args], env, isolated: true };
  }
}
