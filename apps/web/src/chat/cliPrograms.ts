// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { CodingClient, CodexChatEngine } from "@based/brain";
import type { EngineOptions, ModelChoice } from "./aiConfig.js";
import { syncConfig } from "../shell/storage.js";
import { sessionRunAt } from "../tasks/runClaims.js";
import type { ServerRuntime } from "./serverRuntime.js";

export interface ProgramHost {
  source: "local" | "server";
  url: string;
  token: string;
  runtime: ServerRuntime;
}

/** Refresh discovery without overriding the sync server's offline notification.
 * Its normal reconnect, focus and retry checks still pick up recovery. The local
 * sidecar can be checked independently of the network connection. */
export async function refreshProgramHosts(hosts: ProgramHost[]): Promise<void> {
  await Promise.all(hosts.filter(({ source, runtime }) =>
    source === "local" || runtime.getState().reachable || runtime.serverModel()?.checking
  ).map(host => host.runtime.refresh()));
}

export function programChoices(hosts: ProgramHost[], disabled: string[] = []): ModelChoice[] {
  return hosts.flatMap(host => {
    const location = host.source === "local" ? "This Mac" : "Your server";
    // The local port changes on restart. Never reuse a remote selection on a different server.
    const providers = host.runtime.providerList();
    if (!providers.length) return [];
    let url: URL;
    try { url = new URL(host.url); } catch { return []; }
    const target = host.source === "local" ? "local" : "server/" + encodeURIComponent(url.origin + url.pathname.replace(/\/+$/, ""));
    return providers.flatMap(p => {
      if (p.kind !== "plan" || !p.ready || !p.name || !/^[-\w.]+$/.test(p.id)) return [];
      // Keep dedicated account and model controls for the primary runtime.
      if ((p.id === "claude" || p.id === "chatgpt") && (host.source !== "local" || !hosts.some(h => h.source === "server") || disabled.includes(p.id))) return [];
      return [{ kind: "acp" as const, model: p.id, ref: "acp/" + target + "/" + p.id,
        usable: true, program: { name: p.name, location, source: host.source } }];
    });
  });
}

export class ProgramSessions {
  private pools = new Map<string, { client: CodingClient; sessions: Map<string, string> }>();

  clear() { this.pools.clear(); }

  reset(chat: string) {
    for (const { client, sessions } of this.pools.values()) {
      for (const [key, id] of sessions) if (key.startsWith(chat + "\n")) {
        sessions.delete(key);
        void client.close(id).catch(() => undefined);
      }
    }
  }

  engine(hosts: ProgramHost[], ref: string, o: EngineOptions, disabled?: string[]) {
    const choice = programChoices(hosts, disabled).find(row => row.ref === ref);
    const program = choice?.program;
    const host = hosts.find(h => h.source === program?.source);
    if (!choice || !program || !host) throw new Error("This agent is unavailable on the selected computer. Check Agent programs.");
    const backend = new CodingClient({ url: host.url, token: host.token, ...(o.fetch && { fetch: o.fetch }) });
    let pool = this.pools.get(ref);
    if (!pool || pool.client.opts.url !== host.url || pool.client.opts.token !== host.token) {
      pool = { client: backend, sessions: new Map() };
      this.pools.set(ref, pool);
    }
    return new CodexChatEngine({
      backend, sessions: pool.sessions, key: o.key, level: "auto", policy: o.policy,
      system: o.system, onReconnect: o.onReconnect, ...(o.connections && { connections: "chat" as const }), ...(o.run && { run: sessionRunAt(o.run, host.url, syncConfig.get()?.url) }),
      plan: { name: program.name, label: program.name + " · " + program.location, status: async () => {
        if (choice.model === "claude") return backend.claude();
        if (choice.model === "chatgpt") return backend.chatgpt();
        const cwd = await backend.chatFolder(choice.model);
        return { agent: choice.model, cwd, ready: !!cwd, summary: "Check the agent and its workspace folder on " + program.location + ".", fix: undefined };
      } },
    });
  }
}
