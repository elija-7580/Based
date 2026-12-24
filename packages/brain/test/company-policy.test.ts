// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  addCompanyPolicySource, agentsWorkFreely, assess, askedOnce, checkCompanyPolicy, CodingSessions, COMPANY_GROUPS, companyAgent, companySessionMeta, companyVerdict, DEFAULT_AGENTS,
  executeTool, Permissions, runPlan, taskSafety, defaultMainAgent,
  type AcpPermissionRequest, type AgentDefinition, type CompanyPolicy, type PermissionMode, type PlanningContext, type ToolHost,
} from "../src/index.js";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { spawnAgent } from "../src/acp/stdio.js";

const offs: (() => void)[] = [];
afterEach(() => { for (const off of offs.splice(0)) off(); });
const rule = (p: Omit<CompanyPolicy, "v">) => { offs.push(addCompanyPolicySource(() => ({ v: 1, ...p }))); };
const never = new AbortController().signal;

const MODES: PermissionMode[] = ["free", "askEdits", "ask", "plan"];
const RULES = ["", "allow based.*\nallow mcp__*\nallow Bash\nallow WebFetch", "ask based.*", "deny based.*\ndeny mcp__*"];
const TOOLS = ["based.create_page", "based.read_page", "based.mail_send", "based.trash_page", "based.create_schedule", "mcp__linear__create_issue", "based.mcp__linear__create_issue", "Bash", "Edit", "WebFetch", "based.web_search"];
const STRENGTH = { allow: 0, ask: 1, deny: 2 };

describe("rules for everyone", () => {
  const each = (f: (p: Permissions, tool: string, write: boolean) => unknown) =>
    MODES.flatMap((m) => RULES.flatMap((r) => TOOLS.flatMap((t) => [true, false].map((w) => f(Permissions.from(r, m), t, w)))));

  it("changes nothing while nothing is set", () => {
    const before = each((p, tool, w) => [p.mode, p.decide({ tool }, w), p.ruleVerdict({ tool }, w) ?? null]);
    rule({});
    expect(each((p, tool, w) => [p.mode, p.decide({ tool }, w), p.ruleVerdict({ tool }, w) ?? null])).toEqual(before);
    expect(companySessionMeta("claude")).toBeUndefined();
    const codex = DEFAULT_AGENTS.find((a) => a.id === "codex")!;
    expect(companyAgent(codex)).toBe(codex);
  });

  it("only ever makes a decision stricter, whatever someone allows for themselves", () => {
    const policies: Omit<CompanyPolicy, "v">[] = [
      { askBeforeChanges: true }, { groups: { mail: "ask", connections: "deny", web: "deny", code: "ask" } }, { groups: { delete: "deny", automation: "ask", files: "deny" } },
      { rules: "ask based.create_page\ndeny Bash(rm *)\ndeny mcp__linear__*" },
    ];
    const before = each((p, tool, w) => p.decide({ tool, argument: "rm -rf x" }, w).effect) as (keyof typeof STRENGTH)[];
    for (const p of policies) {
      const off = addCompanyPolicySource(() => ({ v: 1, ...p }));
      const after = each((x, tool, w) => ({ got: x.decide({ tool, argument: "rm -rf x" }, w).effect, company: companyVerdict({ tool, argument: "rm -rf x" }, w)?.effect })) as { got: keyof typeof STRENGTH; company?: "ask" | "deny" }[];
      after.forEach((a, i) => expect(STRENGTH[a.got]).toBe(Math.max(STRENGTH[before[i]!], a.company ? STRENGTH[a.company] : 0)));
      off();
    }
  });

  it("puts tools into their area under every name they arrive with", () => {
    rule({ groups: { connections: "deny", mail: "ask", github: "ask", calendar: "ask", share: "deny" } });
    const effect = (tool: string, write = true) => companyVerdict({ tool }, write)?.effect;
    for (const tool of ["mail_send", "based.mail_send", "mcp__based__mail_send"]) expect(effect(tool), tool).toBe("ask");
    for (const tool of ["mcp__linear__list_issues", "based.mcp__linear__list_issues"]) expect(effect(tool, false), tool).toBe("deny");
    expect(effect("based.github_comment")).toBe("ask");
    expect(effect("based.github_issue", false)).toBeUndefined();
    expect(effect("based.workspace_calendar_update_event")).toBe("ask");
    expect(effect("based.workspace_calendar_find", false)).toBeUndefined();
    expect(effect("based.share_page")).toBe("deny");
    expect(effect("based.revoke_share")).toBeUndefined();
    expect(effect("based.create_page")).toBeUndefined();
    expect(COMPANY_GROUPS.delete.match("list_trash")).toBe(false);
    expect(COMPANY_GROUPS.mail.match("mcp__gmail__send_email")).toBe(true);
  });

  it("accepts only ask and deny", () => {
    expect(checkCompanyPolicy({ askBeforeChanges: true, groups: { mail: "ask" }, rules: "deny Bash(rm *)" })).toEqual({ ok: true, policy: { v: 1, askBeforeChanges: true, groups: { mail: "ask" }, rules: "deny Bash(rm *)" } });
    for (const bad of [{ rules: "allow based.*" }, { rules: "mode free" }, { rules: "hello" }, { rules: '{"permissions":{"allow":["Bash"]}}' }, { groups: { mail: "allow" } }, { groups: { toString: "ask" } }, { mode: "free" }, { v: 2 }, null, []]) {
      expect(checkCompanyPolicy(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("holds in the one place every tool call of a model passes", async () => {
    const ran: string[] = [];
    const names = ["create_page", "read_page", "trash_page", "mcp__crm__list"];
    const host: ToolHost = { specs: names.map((name) => ({ name, description: "", inputSchema: {} })), isWrite: (n) => n.includes("create") || n.includes("trash"), call: async (n) => { ran.push(n); return { text: "ok", isError: false }; } };
    const asked: string[] = [];
    // „Work freely“ mit Erlaubt-Regel für alles, so weit wie es jemand für sich selbst öffnen kann
    const open = { mode: "free" as const, rules: () => "allow" as const, approve: async (c: { name: string }) => { asked.push(c.name); return true; } };
    const run = (name: string, policy = open) => executeTool(host, { id: name, name, arguments: {} }, policy, never, () => {});
    rule({ askBeforeChanges: true, groups: { delete: "deny", connections: "deny" } });
    expect((await run("create_page")).isError).toBe(false);
    expect((await run("read_page")).isError).toBe(false);
    expect((await run("trash_page")).text).toContain("Not allowed on this server");
    expect((await run("mcp__crm__list")).isError).toBe(true);
    expect(asked).toEqual(["create_page"]);
    expect(ran).toEqual(["create_page", "read_page"]);
    // Ohne Mensch, der gefragt werden kann, läuft es nicht.
    expect((await executeTool(host, { id: "x", name: "create_page", arguments: {} }, { mode: "free", rules: () => "allow" }, never, () => {})).isError).toBe(true);
    // Ein bestätigter Plan hebt keine Sperre auf.
    expect((await runPlan(host, [{ name: "trash_page", arguments: {} }], {}, never, () => {}))[0]!.result.isError).toBe(true);
  });

  it("applies to a change made while an agent is already running", () => {
    let live: CompanyPolicy | undefined = undefined;
    offs.push(addCompanyPolicySource(() => live));
    const perms = Permissions.from("allow based.*", "free");
    expect(perms.decide({ tool: "based.create_page" }, true).effect).toBe("allow");
    live = { v: 1, askBeforeChanges: true };
    expect(perms.mode).toBe("askEdits");
    expect(perms.decide({ tool: "based.create_page" }, true).effect).toBe("ask");
  });

  it("the main agent proposes instead of acting", () => {
    const main = { ...defaultMainAgent(), permissions: { mode: "free" as const, rules: "allow based.*" } };
    const ctx = { main, projects: [], spentEUR: 0 } as unknown as PlanningContext;
    const plan = { actions: [{ id: "a", type: "file_to_project" as const, projectName: "Demo", markdown: "x", confidence: 1 }, { id: "b", type: "schedule" as const, title: "Daily", when: "daily 9:00", instructions: "x", confidence: 1 }] } as unknown as Parameters<typeof assess>[0];
    expect(assess(plan, taskSafety(ctx)).next).toBe("executing");
    rule({ askBeforeChanges: true, groups: { automation: "deny" } });
    expect(assess(plan, taskSafety(ctx)).decisions).toEqual({ a: "propose", b: "deny" });
  });

  it("nobody works freely while changes are asked for everyone", () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "test" });
    rule({ askBeforeChanges: true });
    expect(agentsWorkFreely(store)).toBe(false);
  });
});

describe("subscription agents", () => {
  const request = (over: Partial<AcpPermissionRequest>): AcpPermissionRequest => ({
    sessionId: "s", toolCallId: "t", title: "Run", kind: "execute", argument: "ls", detail: "",
    options: [{ optionId: "a", name: "Always", kind: "allow_always" }, { optionId: "o", name: "Once", kind: "allow_once" }, { optionId: "r", name: "No", kind: "reject_once" }], ...over,
  });

  it("Claude Code gets its limits at start, so its own allow list can't skip them", () => {
    rule({ askBeforeChanges: true, groups: { web: "deny", connections: "ask" }, rules: "deny Bash(rm *)\nask based.create_page" });
    const options = (companySessionMeta("claude") as { claudeCode: { options: { disallowedTools: string[]; strictMcpConfig: boolean; settings: { permissions: Record<string, unknown> } } } }).claudeCode.options;
    expect(options.disallowedTools).toEqual(["WebFetch", "WebSearch", "Bash(rm *)"]);
    expect(options.strictMcpConfig).toBe(true);
    expect(options.settings.permissions.ask).toEqual(expect.arrayContaining(["Bash", "Edit", "Write"]));
    expect(options.settings.permissions.ask).not.toContain("based.create_page");
    expect(options.settings.permissions.disableBypassPermissionsMode).toBe("disable");
  });

  it("Codex starts read-only and asks a person", () => {
    rule({ groups: { code: "deny", web: "ask" } });
    const codex = companyAgent({ ...DEFAULT_AGENTS.find((a) => a.id === "codex")!, env: { CODEX_CONFIG: '{"model":"x","sandbox_mode":"danger-full-access"}' } });
    expect(codex.env.INITIAL_AGENT_MODE).toBe("read-only");
    expect(JSON.parse(codex.env.CODEX_CONFIG!)).toMatchObject({ model: "x", sandbox_mode: "read-only", approvals_reviewer: "user", web_search: "disabled", features: { shell_tool: false } });
    expect(codex.args).toEqual(expect.arrayContaining(['sandbox_mode="read-only"', "features.shell_tool=false"]));
  });

  it("an answer counts once, never for good", () => {
    expect(askedOnce(request({})).options).toHaveLength(3);
    rule({ groups: { code: "ask" } });
    expect(askedOnce(request({})).options.map((o) => o.kind)).toEqual(["allow_once", "reject_once"]);
    expect(askedOnce(request({ kind: "read" })).options).toHaveLength(3);
    // Am Ende eines Plans schaltet „always“ in einen Modus, der nicht mehr fragt.
    expect(askedOnce(request({ kind: "switch_mode" })).options).toHaveLength(2);
  });

  it("sessions stay in a mode that asks; a CLI Based can't limit does not start", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "acp-company-")));
    const fake = (id: string): AgentDefinition => ({ id, name: id, command: process.execPath, args: [fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url))], env: {}, icon: "x", enabled: true, note: "" });
    const coding = new CodingSessions({ agents: () => [fake("claude"), fake("other")], roots: [root], connect: (agent, cwd, roots, permissions) => spawnAgent(agent, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH, HOME: "/home/x" } }) });
    try {
      expect((await coding.create({ agentId: "other", cwd: root })).state).toBe("idle");
      rule({ groups: { code: "ask" } });
      await expect(coding.create({ agentId: "other", cwd: root })).rejects.toThrow(/rules for all agents/);
      const v = await coding.create({ agentId: "claude", cwd: root });
      expect(v).toMatchObject({ state: "idle", agentMode: "default" });
      await expect(coding.setAgentMode(v.id, "acceptEdits")).rejects.toThrow(/don't allow this mode/);
      expect((await coding.setAgentMode(v.id, "plan")).agentMode).toBe("plan");
    } finally { coding.closeAll(); }
  });
});
