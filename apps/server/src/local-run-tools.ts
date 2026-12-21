// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID, type AgentRunnerOptions, type AgentStore, type ToolHost } from "@based/brain";
import { InteractiveBrowsers } from "./interactive-browser.js";
import { desktopControlHost } from "./desktop-control.js";
import { pythonTools } from "./python.js";

type Env = Readonly<Record<string, string | undefined>>;
type Request = Parameters<AgentRunnerOptions["engine"]>[0];

/** A device announcement is only a routing hint. Only local configuration grants tools.
 * Do not expose these through MCP, shared pages, the project planner or an unowned chat.
 * Per-call approval is still enforced by the engine (including after server restart).
 */
export class LocalRunTools {
  private readonly browsers = new InteractiveBrowsers();

  forRun(agents: AgentStore, req: Request, env: Env): ToolHost[] {
    const { runID, agentID } = req;
    if (!runID || !agentID) return [];
    const allowed = (key: string) => {
      const run = agents.run(runID)?.data;
      if (!run || run.status !== "running" || run.agentID !== agentID) return false;
      if (run.deviceID && run.deviceID !== env.BASED_AGENT_DEVICE_ID) return false;
      const assigned = (env.BASED_LOCAL_TOOL_AGENTS ?? MAIN_AGENT_ID).split(",").map(s => s.trim());
      if (!assigned.includes(agentID)) return false;
      if (agentID !== MAIN_AGENT_ID) {
        const agent = agents.agents().find(item => item.id === agentID)?.data;
        if (!agent || (agent.connections && !agent.connections.includes(key))) return false;
      }
      if (!run.projectID) return !req.project;
      const project = agents.projects().find(p => p.id === run.projectID)?.data;
      return project?.status === "active" && (!project.connections || project.connections.includes(key)) &&
        (!req.project?.connections || req.project.connections.includes(key));
    };
    const hosts: ToolHost[] = [];
    const attach = (key: string, init: () => ToolHost | undefined) => {
      if (!allowed(key)) return;
      const host = init();
      if (!host) return;
      hosts.push({
        specs: host.specs,
        isWrite: name => host.isWrite(name),
        call: async (name, input, signal) => {
          if (signal?.aborted || !allowed(key)) return { isError: true, text: "This device no longer grants access to the requested tool." };
          return host.call(name, input, signal);
        },
      });
    };
    if (env.BASED_WASI_PYTHON) attach("local-python", () => pythonTools(env));
    if (env.BASED_BROWSER_ORIGINS) attach("local-browser", () => this.browsers.host(runID, env, () => allowed("local-browser")));
    if (env.BASED_DESKTOP_APPS) attach("local-desktop", () => desktopControlHost(env, undefined, () => allowed("local-desktop")));
    return hosts;
  }
}
