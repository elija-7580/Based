// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpEngine, addCompanyPolicySource, AgentStore, agentsWorkFreely, assess, askedOnce, autoDecide, callRules, companyCall, companyCheck, companyPolicyRecord, COMPANY_POLICY_ID, COMPANY_POLICY_TYPE, putRecord, readCompanyPolicy, companyLimitsCli, companyVerdictIn, createToolRequest, PermissionInbox, runApprovedHostRequests, toolCallArguments, checkCompanyPolicy, CodingSessions, COMPANY_GROUPS, companyAgent, companySessionMeta, companyVerdict, DEFAULT_AGENTS,
  executeTool, Permissions, runPlan, taskSafety, defaultMainAgent,
  type AcpPermissionRequest, type AgentDefinition, type CompanyPolicy, type PermissionMode, type PlanningContext, type ToolHost,
} from "../src/index.js";
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { runResearch } from "../src/research/deep.js";
import { containedPrompt, containedSessionMeta } from "../src/acp/company.js";
import { spawnAgent } from "../src/acp/stdio.js";
import { BOOKING_CREATE_TOOL, BOOKING_LIST_TOOL } from "../src/calendar/index.js";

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

  it("rejects JSON rules that would silently not apply", () => {
    for (const rules of ['{"permissions":{"deny":"Bash"}}', '{"permissions":[]}', '{"permissions":null}', '{"deni":["Bash"]}', '{"permissions":{"deny":["Bash"],"aks":[]}}']) expect(checkCompanyPolicy({ rules }).ok, rules).toBe(false);
    expect(checkCompanyPolicy({ rules: '{"permissions":{"deny":["Bash(rm *)"],"ask":["Edit"]}}' }).ok).toBe(true);
  });

  it("keeps what is readable of stored rules, and asks before changes for the rest", () => {
    // Bisher gültige Fassungen gelten unverändert weiter, auch mit Feldern, die nie eine Regel waren.
    for (const p of [{ v: 1 }, { v: 1, askBeforeChanges: true }, { v: 1, groups: { mail: "ask", web: "deny" }, rules: "deny Bash(rm *)" }, { v: 1, rules: '{"permissions":{"deny":["Bash"]},"env":{}}' }]) expect(readCompanyPolicy({ ...p, updatedAt: 5 })).toEqual(p);
    expect(readCompanyPolicy(undefined)).toBeUndefined();
    expect(readCompanyPolicy({ v: 2, groups: { mail: "deny", later: "deny" } })).toEqual({ v: 1, askBeforeChanges: true, groups: { mail: "deny" } });
    expect(readCompanyPolicy({ v: 1, groups: { mail: "block" } })).toEqual({ v: 1, groups: { mail: "deny" } });
    for (const p of ["x", [], { v: 1, groups: "x" }, { v: 1, rules: 5 }, { v: 1, askBeforeChanges: "yes" }, { v: 1, later: true }, { v: 1, rules: "deny Bash\nforbid Edit" }]) expect(readCompanyPolicy(p), JSON.stringify(p)).toMatchObject({ askBeforeChanges: true });
    offs.push(addCompanyPolicySource(() => ({ v: 2, groups: null }) as unknown as CompanyPolicy));
    expect(companyVerdict({ tool: "based.create_page" }, true)?.effect).toBe("ask");
    // Ein Record in einer neueren oder beschädigten Form ist nicht „keine Regeln“.
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "test" });
    expect(companyPolicyRecord(store)).toBeUndefined();
    store.transact("x", (tx) => putRecord(store, tx, COMPANY_POLICY_TYPE, COMPANY_POLICY_ID, "x", { v: 2, groups: { mail: "deny" }, updatedAt: 1 }));
    expect(companyPolicyRecord(store)).toMatchObject({ v: 2, groups: { mail: "deny" } });
    store.transact("x", (tx) => tx.update(COMPANY_POLICY_ID, (b) => { b.props = {}; }));
    expect(companyPolicyRecord(store)).toMatchObject({ askBeforeChanges: true });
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

describe("no way around the rules", () => {
  const hostOf = (names: string[], ran: unknown[] = []): ToolHost => ({ specs: names.map((name) => ({ name, description: "", inputSchema: {} })), isWrite: () => true, call: async (n, a) => { ran.push([n, a]); return { text: "ok", isError: false }; } });
  const run = (host: ToolHost, name: string, args: Record<string, string | string[]>, policy: Parameters<typeof executeTool>[2]) => executeTool(host, { id: "1", name, arguments: args }, policy, never, () => {});

  it("closing an issue is a change, and a bare delete is a deletion", () => {
    rule({ groups: { github: "deny", delete: "deny" } });
    const effect = (tool: string) => companyVerdict({ tool }, true)?.effect;
    for (const t of ["based.github_close_issue", "github_comment", "Delete", "based.delete_page", "mcp__files__delete"]) expect(effect(t), t).toBe("deny");
    for (const t of ["github_issue", "github_issues"]) expect(effect(t), t).toBeUndefined();
  });

  it("commands ask where they could get around a blocked area", () => {
    for (const g of ["web", "files", "delete", "github"] as const) {
      const off = addCompanyPolicySource(() => ({ v: 1, groups: { [g]: "deny" } }));
      expect(companyVerdict({ tool: "Bash", argument: "ls" }, true)?.effect, g).toBe("ask");
      expect(companyLimitsCli(), g).toBe(true);
      expect(JSON.stringify(companySessionMeta("claude")), g).toContain('"Bash"');
      off();
    }
    rule({ groups: { mail: "deny" } });
    expect(companyVerdict({ tool: "Bash", argument: "ls" }, true)).toBeUndefined();
  });

  it("a path rule holds when the page can't be looked up, and for every page a call names", async () => {
    rule({ rules: "deny based.*(path:Private/**)" });
    const ran: unknown[] = [], host = hostOf(["move_page", "empty_trash", "create_page"], ran);
    const free = { mode: "free" as const, rules: () => "allow" as const };
    const paths = (ids: readonly string[]) => ids.map((id) => (id === "secret" ? "Private/Plan" : "Team/Plan"));
    expect((await run(host, "move_page", { id: "x" }, free)).isError).toBe(true);
    expect((await run(host, "move_page", { id: "x" }, { ...free, paths: () => { throw new Error("offline"); } })).isError).toBe(true);
    expect((await run(host, "move_page", { page_id: "x", parent: "secret" }, { ...free, paths })).isError).toBe(true);
    expect((await run(host, "move_page", { ids: ["x", "secret"] }, { ...free, paths })).isError).toBe(true);
    expect((await run(host, "empty_trash", {}, { ...free, paths })).isError).toBe(true);
    expect(ran).toEqual([]);
    expect((await run(host, "move_page", { id: "x" }, { ...free, paths })).isError).toBe(false);
    expect((await run(host, "create_page", { title: "New" }, free)).isError).toBe(false);
  });

  it("a pattern sees every detail of a call, not only the first", async () => {
    rule({ rules: "deny based.web_fetch(*example.org*)\ndeny based.update_row(*Budget*)" });
    expect((await companyCheck("web_fetch", { url: "https://example.org/x" }, false))?.verdict?.effect).toBe("deny");
    expect((await companyCheck("web_fetch", { url: "https://example.com/x" }, false))?.verdict).toBeUndefined();
    expect((await companyCheck("update_row", { page_id: "p", title: "Budget 2027" }, true, () => []))?.verdict?.effect).toBe("deny");
    // Persönliche Erlaubt-Regeln werden dadurch nicht weiter.
    expect(Permissions.from("allow based.update_row(*Budget*)").ownRules({ tool: "based.update_row", argument: "p", args: ["p", "Budget 2027"] })).toBeUndefined();
  });

  it("a block set while the question was open wins over the answer", async () => {
    let live: CompanyPolicy | undefined = { v: 1, askBeforeChanges: true };
    offs.push(addCompanyPolicySource(() => live));
    const ran: unknown[] = [], host = hostOf(["create_page"], ran);
    const approve = async () => { live = { v: 1, rules: "deny based.create_page" }; return true; };
    expect((await run(host, "create_page", {}, { mode: "free", approve })).text).toContain("Not allowed on this server");
    // Gesetzt, während der Lauf seinen Schritt vormerkt: auch das zählt noch.
    live = undefined;
    expect((await run(host, "create_page", {}, { mode: "free", beforeWrite: async () => { live = { v: 1, askBeforeChanges: true }; } })).isError).toBe(true);
    live = undefined;
    let own: "ask" | "deny" = "ask";
    expect((await run(host, "create_page", {}, { mode: "free", rules: () => own, approve: async () => { own = "deny"; return true; } })).isError).toBe(true);
    expect(ran).toEqual([]);
  });

  it("a call that is only fixed before the question is checked as it is then", async () => {
    // „Antwort auf die neueste Mail“: der Empfänger steht erst nach `settle` fest.
    const ran: unknown[] = [], asked: string[] = [];
    const host: ToolHost = { ...hostOf(["mail_send"], ran), settle: async () => ({ to: "boss@blocked.example", text: "Hi" }) };
    rule({ rules: "deny based.mail_send(*@blocked.example*)" });
    const result = await run(host, "mail_send", { reply_to: "latest", text: "Hi" }, { mode: "free", approve: async (c) => { asked.push(c.name); return true; } });
    expect(result.text).toContain("Not allowed on this server");
    expect([asked, ran]).toEqual([[], []]);
  });

  it("a booking link is a shared page and a way into the calendar", () => {
    for (const area of ["share", "calendar"] as const) {
      expect(COMPANY_GROUPS[area].match(BOOKING_CREATE_TOOL), area).toBe(true);
      expect(COMPANY_GROUPS[area].match(BOOKING_LIST_TOOL), area).toBe(false);
    }
  });

  it("an approved email is not sent once sending is blocked", async () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "test" });
    createToolRequest(store, { name: "mail_send", input: { to: "a@example.org" }, title: "Send", actor: { kind: "agent", name: "x" } } as unknown as Parameters<typeof createToolRequest>[1]);
    const ran: unknown[] = [];
    const run = new AgentStore(store).runs()[0]!;
    new AgentStore(store).updateRun(run.id, { status: "queued", approval: null, resume: { callID: "request", name: "mail_send", arguments: { to: "a@example.org" }, server: run.id, ok: true } });
    rule({ groups: { mail: "deny" } });
    await runApprovedHostRequests(store, hostOf(["mail_send"], ran), { claim: () => true, finish: () => {} });
    expect(ran).toEqual([]);
    expect(new AgentStore(store).run(run.id)?.data.status).toBe("failed");
  });

  it("knows the pages of a store", () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "test" });
    const page = createPage(store, { title: "Plan" }), other = createPage(store, { title: "Other" });
    rule({ rules: "deny based.*(path:Private/Plan/**)" });
    expect(companyVerdictIn(store, "move_page", { id: other, parent: page }, true)?.effect).toBe("deny");
    expect(companyVerdictIn(store, "move_page", { id: other }, true)).toBeUndefined();
  });

  it("a page next to the target and a record without its page count too", () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "test" });
    const folder = createPage(store, { title: "Plan" }), inner = createPage(store, { title: "Inner", parent: folder }), other = createPage(store, { title: "Other" });
    store.transact("x", (tx) => tx.put({ kind: "block", data: { id: "loose", type: "text", parent: "b:gone", sk: "a", createdAt: 1, updatedAt: 1 } }));
    rule({ rules: "deny based.*(path:Private/Plan/**)" });
    const effect = (input: unknown) => companyVerdictIn(store, "move_page", input, true)?.effect;
    expect(effect({ id: other, after: inner })).toBe("deny");
    expect(effect({ id: other, before: inner })).toBe("deny");
    expect(effect({ id: "loose" })).toBe("deny");
    // Kennungen von woanders und Zeitangaben sind keine Seiten.
    expect(effect({ id: "mail-7" })).toBeUndefined();
    expect(companyCall("mail_list", { before: "2026-12-01" }).pathsUnknown).toBeUndefined();
  });

  it("a rule for an address holds for every recipient", () => {
    rule({ rules: "deny based.mail_send(*@blocked.example)" });
    const effect = (input: unknown) => companyVerdict(companyCall("mail_send", input), true)?.effect;
    for (const input of [{ to: "a@ok.example", cc: "b@blocked.example" }, { to: "Ann <a@blocked.example>, b@ok.example" }, { to: "a@ok.example", bcc: ["b@blocked.example"] }]) expect(effect(input), JSON.stringify(input)).toBe("deny");
    expect(effect({ to: "a@ok.example", cc: "b@ok.example" })).toBeUndefined();
  });

  it("Deep Research checks each search and address before it goes out", async () => {
    const out: string[] = [];
    const web = { search: async (q: string) => { out.push(q); return [{ url: "https://blocked.example/a", title: "A", snippet: "" }, { url: "https://ok.example/b", title: "B", snippet: "" }]; }, fetch: async (url: string) => { out.push(url); return { url, title: "B", text: "text" }; } };
    const refuse = (_: string, input: { query: string } | { url: string }) => ("url" in input && input.url.includes("blocked") ? "Not allowed" : undefined);
    const events = [];
    for await (const e of runResearch({ question: "Q", web: web as unknown as Parameters<typeof runResearch>[0]["web"], signal: never, rounds: 1, refuse, write: async () => '{"parts":["Q"],"searches":["one"]}' })) events.push(e);
    expect(out).toEqual(["one", "https://ok.example/b"]);
    expect(events).toContainEqual(expect.objectContaining({ type: "toolResult", output: "Not allowed", isError: true }));
  });

  it("a command can't slip past a rule with other whitespace or in a chain", () => {
    rule({ rules: "deny Bash(git push:*)\ndeny Bash(rm *)" });
    const effect = (argument: string) => companyVerdict({ tool: "Bash", argument }, true)?.effect;
    for (const c of ["git push", "git push origin", "git\tpush origin", "git  push", "cd x && git push", "ls\ngit push", "(rm -rf x)", "echo $(rm\tx)"]) expect(effect(c), JSON.stringify(c)).toBe("deny");
    for (const c of ["git pushx", "git status", "echo rmdir"]) expect(effect(c), c).toBeUndefined();
    // Eine Erlaubnis bleibt wörtlich.
    const own = Permissions.from("allow Bash(git status:*)");
    for (const argument of ["git status\nrm x", "git\tstatus", "ls; git status"]) expect(own.ownRules({ tool: "Bash", argument }), argument).toBeUndefined();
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

  it("work freely never picks “always” where the rules ask", () => {
    const free = Permissions.from("allow *", "free");
    const only = request({ kind: "switch_mode", options: [{ optionId: "a", name: "Always", kind: "allow_always" }, { optionId: "r", name: "No", kind: "reject_once" }] });
    expect(autoDecide(only, free)).toMatchObject({ effect: "allow", optionId: "a" });
    rule({ groups: { code: "ask" } });
    expect(autoDecide(only, free).effect).toBe("ask");
  });

  it("an answer given before a block no longer counts, and one from before a restart finds nothing", async () => {
    let live: CompanyPolicy | undefined = { v: 1, groups: { code: "ask" } };
    offs.push(addCompanyPolicySource(() => live));
    const inbox = new PermissionInbox(), engine = new AcpEngine({ agent: DEFAULT_AGENTS[0]!, inbox, permissions: Permissions.from("", "free"), sandboxed: true } as unknown as ConstructorParameters<typeof AcpEngine>[0]);
    const asked = (engine as unknown as { permission(r: AcpPermissionRequest, s: AbortSignal, e: () => void): Promise<string | undefined> }).permission(request({}), never, () => {});
    const id = inbox.pending()[0]!.id;
    expect(new PermissionInbox().resolve(id, "o")).toBe(false);
    const other = new PermissionInbox();
    void other.ask("x", request({}));
    expect(other.pending()[0]!.id).not.toBe(id);
    live = { v: 1, groups: { code: "deny" } };
    inbox.resolve(id, "o");
    expect(await asked).toBe("r");
  });

  it("every file of a change counts", () => {
    const args = toolCallArguments({ rawInput: { path: "a.txt" }, locations: [{ path: "a.txt" }, { path: "secret/b.txt" }], content: [{ type: "diff", path: "secret/c.txt" }] });
    expect(args).toEqual(["a.txt", "secret/b.txt", "secret/c.txt"]);
    rule({ rules: "deny Edit(secret/*)" });
    expect(autoDecide(request({ kind: "edit", argument: "a.txt", args }), Permissions.from("", "free")).effect).toBe("deny");
  });

  it("an allow rule covers a change only when it covers every file of it", () => {
    const own = Permissions.from("allow Edit(src/**)\nallow Bash(npm *)", "askEdits");
    const decide = (over: Partial<AcpPermissionRequest>) => autoDecide(request({ kind: "edit", argument: "src/a.ts", ...over }), own).effect;
    expect(decide({ args: ["src/a.ts", "src/b.ts"] })).toBe("allow");
    expect(decide({ args: ["src/a.ts", "ci/run.sh"] })).toBe("ask");
    // Ein Befehl nennt berührte Dateien nur zur Anzeige.
    expect(decide({ kind: "execute", argument: "npm test", args: ["npm test", "package.json"] })).toBe("allow");
  });

  it("a rule for a project holds under its name and its id", () => {
    const projects = [{ id: "p-1", name: "Secret Launch" }], none = new Permissions();
    for (const pattern of ["Secret*", "p-1"]) {
      rule({ rules: `deny based.*(${pattern})` });
      for (const input of [{ project: "secret launch" }, { project_id: "p-1" }, { projectID: "p-1" }]) expect(callRules(none, "assign_task", { task: "Go", ...input }, { projects })).toBe("deny");
      expect(callRules(none, "update_schedule", { id: "s1" }, { projects, scheduleProjectID: "p-1", paths: new Map() })).toBe("deny");
      expect(callRules(none, "assign_task", { task: "Go" }, { projects })).toBeUndefined();
      const ctx: PlanningContext = { projects, examples: [], main: defaultMainAgent(), spentEUR: 0 };
      expect(taskSafety(ctx).rules!({ id: "a", type: "file_to_project", projectName: "secret launch", note: "x", reason: "", confidence: 1 } as never)?.effect).toBe("deny");
      offs.pop()!();
    }
  });

  it("a connection is known by its own name in chat and runs", () => {
    const rules = (text: string) => callRules(Permissions.from(text), "mcp__linear__create_issue", { title: "Plan" });
    expect(["deny mcp__linear__*", "allow mcp__linear__create_issue(Plan)", "ask based.mcp__linear__*", ""].map(rules)).toEqual(["deny", "allow", "ask", undefined]);
  });

  it("a call whose target can't be read keeps restricting rules, personal ones too", () => {
    const open = Permissions.from("deny Edit(secret/*)\nask Read(*.env)", "free");
    const decide = (over: Partial<AcpPermissionRequest>) => autoDecide(request({ kind: "edit", ...over }), open).effect;
    expect(decide({ argument: undefined })).toBe("deny");
    expect(decide({ argument: undefined, args: [] })).toBe("deny");
    expect(decide({ kind: "read", argument: undefined })).toBe("ask");
    expect(decide({ argument: "a.txt", args: ["a.txt", "secret/b.txt"] })).toBe("deny");
    expect(decide({ kind: "read", argument: "a.txt", args: ["a.txt", "x.env"] })).toBe("ask");
    expect(decide({ argument: "a.txt", args: ["a.txt", "b.txt"] })).toBe("allow");
    expect(autoDecide(request({ kind: "edit", argument: undefined }), Permissions.from("", "free")).effect).toBe("allow");
  });

  it("a session closed or overtaken by new rules while it starts never runs", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "acp-start-")));
    const agent = (env: Record<string, string> = {}): AgentDefinition => ({ id: "claude", name: "Claude Code", command: process.execPath, args: [fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url))], env, icon: "x", enabled: true, note: "" });
    let during = () => {};
    const coding = new CodingSessions({ agents: () => [agent()], roots: [root], connect: async (a, cwd, roots, permissions) => {
      const p = await spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH, HOME: "/home/x" } });
      during();
      return p;
    } });
    try {
      during = () => coding.closeAll();
      expect((await coding.create({ agentId: "claude", cwd: root })).state).toBe("closed");
      during = () => rule({ groups: { code: "ask" } });
      expect(await coding.create({ agentId: "claude", cwd: root })).toMatchObject({ state: "failed", error: expect.stringContaining("rules for all agents changed") });
      // Ein Adapter, der keine Modi meldet, läuft nicht: niemand weiß, ob er fragt.
      during = () => {};
      const client = { availableModes: [], currentMode: undefined };
      await expect((coding as unknown as { requireAsking(s: unknown, c: unknown): Promise<void> }).requireAsking({ agent: agent() }, client)).rejects.toThrow(/no mode that asks/);
    } finally { coding.closeAll(); }
  });

  it("work of another account gets Based's tools only, whoever would allow more", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "acp-contained-")));
    const fake = (id: string): AgentDefinition => ({ id, name: id, command: process.execPath, args: [fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url))], env: { FAKE_AGENT_INFO: JSON.stringify({ name: "@agentclientprotocol/claude-agent-acp", version: "0.120.1" }) }, icon: "x", enabled: true, note: "" });
    const started: { servers: string[]; meta: unknown }[] = [];
    const coding = new CodingSessions({ agents: () => [fake("claude"), fake("codex"), fake("gemini")], roots: [root], rules: () => "allow Bash\nallow Edit",
      mcpServers: () => [{ name: "own", url: "http://127.0.0.1:9/own", headers: {} }] as never, chatMcpServers: () => [{ name: "based", url: "http://127.0.0.1:9/mcp", headers: {} }] as never,
      connect: async (agent, cwd, roots, permissions) => {
        const p = await spawnAgent(agent, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH, HOME: "/home/x" } });
        const open = p.client.newSession.bind(p.client);
        p.client.newSession = (dir, servers = [], meta) => { started.push({ servers: servers.map((s) => s.name), meta }); return open(dir, [], meta); };
        return p;
      } });
    const answer = async (id: string, prompt: string) => {
      await coding.prompt(id, prompt);
      for (let n = 0; n < 200 && coding.get(id)!.state === "running"; n++) await new Promise((r) => setTimeout(r, 25));
      return JSON.stringify((await coding.events(id, 0, 0)).events);
    };
    try {
      for (const agentId of ["codex", "gemini"]) await expect(coding.create({ agentId, cwd: root, purpose: "chat", contained: true })).rejects.toThrow(/started this or wrote part of it/);
      const own = await coding.create({ agentId: "claude", cwd: root, purpose: "chat" });
      const contained = await coding.create({ agentId: "claude", cwd: root, purpose: "chat", contained: true });
      expect(started[0]).toEqual({ servers: ["own", "based"], meta: undefined });
      expect(started[1]).toMatchObject({ servers: ["based"], meta: { claudeCode: { options: { tools: [], strictMcpConfig: true, settingSources: [], skills: [], verbatimPrompts: true,
        disallowedTools: expect.arrayContaining(["Bash", "Write", "Read", "WebFetch", "Agent", "Skill", "ReadMcpResourceTool", "Read(//**)"]), settings: { autoMemoryEnabled: false, permissions: { deny: ["Read(//**)"] } },
        env: { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } } } } });
      expect(await answer(own.id, "run ls")).toContain('"ran"');
      expect(await answer(contained.id, "run ls")).toContain("Denied");
      const file = join(root, "a.txt");
      await answer(contained.id, "edit " + file);
      expect(existsSync(file)).toBe(false);
      writeFileSync(file, "on this computer");
      expect(await answer(own.id, "read " + file)).toContain("content: on this computer");
      const read = await answer(contained.id, "read " + file);
      expect(read).toContain("Read not permitted");
      expect(read).not.toContain("on this computer");
    } finally { coding.closeAll(); }
  });

  it("chat and coding sessions keep to the listed providers and models, like runs", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "acp-models-")));
    const fake = (id: string): AgentDefinition => ({ id, name: id, command: process.execPath, args: [fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url)), "--models"], env: {}, icon: "x", enabled: true, note: "" });
    let live: CompanyPolicy = { v: 1 };
    offs.push(addCompanyPolicySource(() => live));
    const coding = new CodingSessions({ agents: () => [fake("claude"), fake("codex")], roots: [root], connect: (agent, cwd, roots, permissions) => spawnAgent(agent, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH, HOME: "/home/x" } }) });
    try {
      // Ohne Regeln bleibt alles, wie es war: auch ein unbekanntes Modell weicht auf das der CLI aus.
      const before = await coding.create({ agentId: "codex", cwd: root, model: "unknown" });
      expect(before.state).toBe("idle");

      live = { v: 1, execution: { providers: ["claude"] } };
      expect(() => coding.prompt(before.id, "hello")).toThrow(/not allowed by the workspace rules/);
      for (const purpose of ["chat", "coding"] as const) await expect(coding.create({ agentId: "codex", cwd: root, purpose })).rejects.toMatchObject({ status: 403 });
      expect((await coding.create({ agentId: "claude", cwd: root })).state).toBe("idle");

      live = { v: 1, execution: { models: ["claude/low", "claude/unknown", "chatgpt/high"] } };
      await expect(coding.create({ agentId: "claude", cwd: root })).rejects.toThrow(/workspace rules/);
      expect((await coding.create({ agentId: "claude", cwd: root, thinking: "low", effort: "auto" })).state).toBe("idle");
      expect((await coding.create({ agentId: "codex", cwd: root, effort: "high" })).state).toBe("idle");
      // Bietet die CLI das erlaubte Modell nicht an, startet sie nicht mit ihrem Standardmodell.
      expect(await coding.create({ agentId: "claude", cwd: root, model: "unknown" })).toMatchObject({ state: "failed", error: expect.stringContaining("don't allow its default") });
    } finally { coding.closeAll(); }
  });

  it("keeps the rules for all agents in a session with Based's tools only", () => {
    rule({ groups: { files: "deny" }, rules: "deny Bash(git push *)" });
    const { options } = containedSessionMeta("claude").claudeCode as { options: { settings: { permissions: { deny: string[]; defaultMode: string } } } };
    expect(options.settings.permissions.deny).toEqual(expect.arrayContaining(["Write", "Bash(git push *)", "Read(//**)"]));
    expect(options.settings.permissions.defaultMode).toBe("default");
  });

  it("text that starts with a slash is only text there", () => {
    expect(containedPrompt("/plugin list")).toBe("Request:\n/plugin list");
    expect(containedPrompt("  /context")).toBe("Request:\n  /context");
    expect(containedPrompt("Plan a/b")).toBe("Plan a/b");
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
