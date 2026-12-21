// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { appendFile } from "node:fs/promises";
import type { Action, StationReply, StationStatus } from "@based/brain/stations";
import { approvedCloudFolders, createCloudCopy, listCloudFolder, readCloudFile } from "../cloud-folders.js";
import { Browsers } from "./browser.js";
import { Denied, requireAccess, type Config, type Grant } from "./config.js";

function execute(file: string, args: string[], cwd: string, signal: AbortSignal, stdin?: string) {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["LANG","PATH","HOME","SYSTEMROOT","USERPROFILE","TEMP","TMP","DISPLAY","XAUTHORITY","DBUS_SESSION_BUS_ADDRESS"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return new Promise<string>((resolve, reject) => {
    const child = execFile(file, args, { cwd, env, signal, shell: false, windowsHide: true,
      timeout: stdin ? 50000 : 30000, maxBuffer: stdin ? 1800000 : 65536, encoding: "utf8" },
    (err, stdout) => err ? reject(new Denied("Action cancelled, timed out or unavailable on this computer.")) : resolve(stdout));
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(stdin);
  });
}

export class StationHost {
  private stopped = new Set<string>();
  private history = new Map<string, StationStatus["history"]>();
  private active = new Map<AbortController, string>();
  private desktopBusy = false;
  constructor(private config: Config, readonly browsers = new Browsers(config)) {}

  async close() {
    for (const controller of this.active.keys()) controller.abort();
    await this.browsers.close();
  }

  async act(agent: string, action: Action, signal: AbortSignal): Promise<StationReply> {
    const g = this.config.grants.find(entry => entry.id === agent);
    requireAccess(g, "No grant for this agent.");
    const op = action.op;
    const history = this.history.get(agent) ?? [];
    if (op === "status") {
      const status: StationStatus = { platform: process.platform, stopped: this.stopped.has(agent), sessions: this.browsers.list(agent),
        origins: g.origins, apps: g.apps, folders: g.folders.map(f => f.id), vision: g.vision, create: g.folders.some(f => f.create),
        commands: g.commands.map(c => c.id), history };
      return { text: JSON.stringify(status) };
    }
    const request = new AbortController();
    const combined = AbortSignal.any([signal, request.signal]);
    const entry = { at: Date.now(), op, ok: false };
    const audit = op !== "preview";
    try {
      combined.throwIfAborted();
      if (op === "stop") {
        this.stopped.add(agent);
        for (const [controller, owner] of this.active) if (agent === owner) controller.abort();
        await this.browsers.close(agent);
        entry.ok = true;
        return { text: "Stopped until this service restarts." };
      }
      requireAccess(!this.stopped.has(agent), "Stopped on this device.");
      requireAccess(this.active.size < 16, "Too many active requests.");
      this.active.set(request, agent);
      const result = await this.dispatch(g, action, combined);
      combined.throwIfAborted();
      entry.ok = true;
      return result;
    } finally {
      this.active.delete(request);
      if (audit) {
        const rows = this.history.get(agent) ?? [];
        this.history.set(agent, [entry, ...rows].slice(0, 30));
        await appendFile(join(this.config.directory, "activity.jsonl"), JSON.stringify({ agent, ...entry }) + "\n", { mode: 0o600 });
      }
    }
  }

  private async dispatch(g: Grant, a: Action, signal: AbortSignal): Promise<StationReply> {
    if (a.op === "run") {
      const cmd = g.commands.find(c => c.id === a.command);
      requireAccess(cmd);
      return { text: (await execute(cmd.executable, cmd.args, cmd.cwd, signal)).slice(0, 16000) };
    }
    if (a.op === "list" || a.op === "read" || a.op === "create") {
      const folder = g.folders.find(f => f.id === a.folder);
      requireAccess(folder);
      const [root] = await approvedCloudFolders(async () => [{ path: folder.path, provider: "other" }]);
      requireAccess(root, "Folder unavailable.");
      signal.throwIfAborted();
      if (a.op === "list") return { text: JSON.stringify((await listCloudFolder(root.path, a.path ?? "")).entries.slice(0, 100)) };
      requireAccess(a.path);
      if (a.op === "read") {
        const bytes = await readCloudFile(root.path, a.path, 65536);
        return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes).slice(0, 20000) };
      }
      requireAccess(folder.create && /\.(txt|md|csv)$/i.test(a.path) && a.text !== undefined);
      const parts = a.path.split("/");
      const name = parts.pop()!;
      await createCloudCopy(root.path, parts.join("/"), name, Buffer.from(a.text), () => !signal.aborted);
      return { text: "Created." };
    }
    if (["windows","activate","screen","point","type","press","wheel"].includes(a.op)) {
      requireAccess(!this.desktopBusy && this.config.python && g.apps.length && (a.op === "windows" || (a.app && g.apps.includes(a.app))));
      requireAccess(a.op !== "screen" || g.vision);
      this.desktopBusy = true;
      try {
        const helper = fileURLToPath(new URL("./desktop.py", import.meta.url));
        const out = await execute(this.config.python, ["-I", helper], this.config.directory, signal,
          JSON.stringify({ action: a, apps: g.apps }));
        return JSON.parse(out) as StationReply;
      } finally { this.desktopBusy = false; }
    }
    return this.browsers.act(g, a, signal);
  }
}
