// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID, runAttempt, type AgentRunnerOptions, type AgentStore, type ToolHost } from "@based/brain";
import { canonicalEqual } from "@based/core";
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
    const start = agents.run(runID)?.data;
    if (!start || start.status !== "running" || start.pendingEffect) return [];
    // A prepared host belongs to this attempt and target, even if a later one also has access.
    const attempt = runAttempt(start), device = env.BASED_AGENT_DEVICE_ID;
    const leaseOwner = start.lease?.owner;
    // A resumed approval may reuse the browser only in the same attempt and account.
    // Keep lease renewals out of the key so the same approved step can resume.
    const browserSession = JSON.stringify([runID, attempt, agentID, start.projectID, start.account, start.deviceID, device]);
    const allowed = (key: string) => {
      const run = agents.run(runID)?.data;
      if (!run || run.external || run.status !== "running" || run.agentID !== agentID || run.lease?.owner !== leaseOwner) return false;
      if (run.lease && run.lease.until <= agents.store.now()) return false;
      if (runAttempt(run) !== attempt || run.projectID !== start.projectID || run.account !== start.account
        || run.deviceID !== start.deviceID || device !== env.BASED_AGENT_DEVICE_ID || (run.deviceID && run.deviceID !== device)) return false;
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
    const dispatched = new Set<string>();
    const attach = (key: string, init: () => ToolHost | undefined) => {
      if (!allowed(key)) return;
      const host = init();
      if (!host) return;
      hosts.push({
        specs: host.specs.map(spec => {
          const guidance = spec.name === "browser_open"
            ? "Prefer a matching Based function. Use this isolated browser only for a public site with no sign-in. Never switch sessions to repeat an uncertain action."
            : spec.name === "local_app_control"
            ? "Prefer a matching Based function, then structured browser controls for websites. Only use the explicitly selected app for a local step. If the window or outcome is unclear, stop and ask. Never switch apps or accounts."
            : "";
          return guidance ? { ...spec, description: guidance + " " + spec.description } : spec;
        }),
        isWrite: name => host.isWrite(name),
        call: async (name, input, signal) => {
          if (signal?.aborted || !allowed(key)) return { isError: true, text: "This device no longer grants access to the requested tool." };
          // beforeWrite marks the approved step pending immediately before dispatch.
          // A prepared host must not dispatch it again or take another path while it is unresolved.
          const run = agents.run(runID)!.data;
          if (key !== "local-python" && host.isWrite(name) && !run.pendingEffect) {
            return { isError: true, text: "Review this action on the selected device before continuing." };
          }
          if (run.pendingEffect) {
            if (run.writeAttempt !== name || dispatched.has(run.pendingEffect)) {
              return { isError: true, text: "Check the outcome of the previous action before continuing." };
            }
            if (run.grantedCall?.name !== name || !canonicalEqual(run.grantedCall.arguments, input)) {
              return { isError: true, text: "The approved action changed. Review the current target before continuing." };
            }
            dispatched.add(run.pendingEffect);
          }
          return host.call(name, input, signal);
        },
      });
    };
    if (env.BASED_WASI_PYTHON) attach("local-python", () => pythonTools(env));
    if (env.BASED_BROWSER_ORIGINS) attach("local-browser", () => this.browsers.host(browserSession, env, () => allowed("local-browser")));
    if (device && start.deviceID === device && env.BASED_DESKTOP_APPS) attach("local-desktop", () => desktopControlHost(env, undefined, () => allowed("local-desktop")));
    return hosts;
  }
}
