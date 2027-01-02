// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #794, #844: The real account check of a routine, with invented accounts. Both programs are small scripts, so nothing
// here signs in anywhere or asks a provider.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addCompanyPolicySource, AgentStore, CodingSessions, DEFAULT_AGENTS, MAIN_AGENT_ID, type AgentDefinition } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodingHost } from "../src/plan-backend.js";
import { RoutineQuota, type PlanReport } from "../src/routine-quota.js";
import { routineUsage } from "../src/runtime-account-routes.js";
import { get, post, startApp } from "./helpers.js";

const OWN = "chatgpt/auto";
const OTHER = "claude/auto";
const GATEWAY = "https://gateway.example.test";
const HOUR_MS = 3_600_000;
const REPORT_TIME = { timeout: 15_000 };
const noIsolation = process.platform !== "darwin" && !existsSync("/usr/bin/bwrap");

/** What the owner of the server has set up. */
interface Setup {
  /** Variables in the environment of the server. */
  vars?: Readonly<Record<string, string>>;
  /** Names that sessions of both programs may inherit. */
  approved?: readonly string[];
  /** Values from the program's definition. */
  claudeEnv?: Readonly<Record<string, string>>;
}

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

/** A home folder with both programs signed in to a plan. Seen with another target, they would report no plan. */
function computer(used: { claude: number; codex: number } = { claude: 20, codex: 20 }): string {
  const home = mkdtempSync(join(tmpdir(), "routine-usage-"));
  cleanup.push(() => rmSync(home, { recursive: true }));
  const resetsAt = Date.now() + HOUR_MS;
  const claude = { loggedIn: true, subscriptionType: "max", five_hour: { utilization: used.claude, resets_at: new Date(resetsAt).toISOString() } };
  writeFileSync(join(home, "claude"), `#!${process.execPath}
const other = process.env.ANTHROPIC_BASE_URL || process.env.CLAUDE_CODE_USE_BEDROCK;
if (process.argv.slice(2).join(" ") === "auth status") console.log(JSON.stringify({ ...${JSON.stringify(claude)}, authMethod: other ? "api_key" : "claude.ai" }));
else process.exitCode = 2;
`, { mode: 0o700 });
  const limits = { rateLimits: { primary: { windowDurationMins: 300, usedPercent: used.codex, resetsAt: Math.floor(resetsAt / 1000) } } };
  writeFileSync(join(home, "codex"), `#!${process.execPath}
const asked = process.argv.slice(2).join(" ");
const account = process.env.OPENAI_BASE_URL ? { type: "apiKey" } : { type: "chatgpt", planType: "plus" };
if (asked === "--version") console.log("codex-cli 1.0.0");
else if (asked === "login status") console.log("Logged in using ChatGPT");
else if (asked !== "app-server") process.exitCode = 2;
else require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (!id) return;
  const result = method === "account/read" ? { account } : method === "account/rateLimits/read" ? ${JSON.stringify(limits)} : {};
  console.log(JSON.stringify({ id, result }));
});
`, { mode: 0o700 });
  return home;
}

/** A server on this computer. Calling it again after `stop` is a restart. */
async function serve(home: string, { vars = {}, approved = [], claudeEnv = {} }: Setup = {}) {
  const agents = (): AgentDefinition[] => DEFAULT_AGENTS.map((a) => a.id === "claude" ? { ...a, env: { ...a.env, ...claudeEnv } } : a);
  const coding = new CodingSessions({ roots: [join(home, "src")], agents, connect: async () => { throw Error("not expected"); } });
  const codingHost: CodingHost = { home, env: { HOME: home, PATH: home, ...vars }, approvedEnv: { claude: approved, codex: approved } };
  const app = await startApp({ coding, codingHost, scheduleEvery: false });
  let running = true;
  const stop = async () => { if (running) { running = false; await app.close(); } };
  cleanup.push(stop);
  return { url: app.url, stop, usage: routineUsage(coding, async () => OWN) };
}

const covered = (report: PlanReport | undefined): boolean => report?.subscription === true;

describe("Account check of a routine", REPORT_TIME, () => {
  it.each<[string, Setup, { claude: boolean; chatgpt: boolean }]>([
    ["nothing is approved", {}, { claude: true, chatgpt: true }],
    ["another address for Claude is approved", { vars: { ANTHROPIC_BASE_URL: GATEWAY }, approved: ["ANTHROPIC_BASE_URL"] }, { claude: false, chatgpt: true }],
    ["another service for Claude is approved", { vars: { CLAUDE_CODE_USE_BEDROCK: "1" }, approved: ["CLAUDE_CODE_USE_BEDROCK"] }, { claude: false, chatgpt: true }],
    ["another address for ChatGPT is approved", { vars: { OPENAI_BASE_URL: GATEWAY }, approved: ["OPENAI_BASE_URL"] }, { claude: true, chatgpt: false }],
    ["the address is set but not approved", { vars: { ANTHROPIC_BASE_URL: GATEWAY, OPENAI_BASE_URL: GATEWAY } }, { claude: true, chatgpt: true }],
    ["a name is approved but not set", { approved: ["ANTHROPIC_BASE_URL", "OPENAI_BASE_URL"] }, { claude: true, chatgpt: true }],
    ["an unrelated variable is approved", { vars: { EXAMPLE_SETTING: "1" }, approved: ["EXAMPLE_SETTING"] }, { claude: true, chatgpt: true }],
    ["the program's own definition names another address", { claudeEnv: { ANTHROPIC_BASE_URL: GATEWAY } }, { claude: false, chatgpt: true }],
  ])("marks a report only when the session uses the same account: %s", async (_case, setup, expected) => {
    const { usage } = await serve(computer(), setup);
    const claude = await usage(OTHER, undefined), chatgpt = await usage(OWN, undefined);
    // The programs report a plan in every case, because the check runs without the approved variables.
    for (const [report, model] of [[claude, OTHER], [chatgpt, OWN]] as const) {
      expect(report).toMatchObject({ model, windows: [{ label: "5 hours", usedPercent: 20 }] });
    }
    expect({ claude: covered(claude), chatgpt: covered(chatgpt) }).toEqual(expected);
  });

  it("checks the default plan like a selected one", async () => {
    const home = computer();
    const open = await serve(home);
    expect(await open.usage(undefined, undefined)).toMatchObject({ model: OWN, subscription: true });
    await open.stop();
    const redirected = await serve(home, { vars: { OPENAI_BASE_URL: GATEWAY }, approved: ["OPENAI_BASE_URL"] });
    const report = await redirected.usage(undefined, undefined);
    expect(report).toMatchObject({ model: OWN });
    expect(report).not.toHaveProperty("subscription");
  });

  it("follows an approval that is withdrawn or given with a restart", async () => {
    const home = computer();
    const vars = { ANTHROPIC_BASE_URL: GATEWAY };
    for (const [approved, expected] of [[["ANTHROPIC_BASE_URL"], false], [[], true], [["ANTHROPIC_BASE_URL"], false]] as const) {
      const server = await serve(home, { vars, approved });
      const report = await server.usage(OTHER, undefined);
      expect(report).toMatchObject({ model: OTHER });
      expect(covered(report)).toBe(expected);
      await server.stop();
    }
  });

  it.skipIf(noIsolation)("keeps the proof of a separate account, which inherits no approved variables, also after a restart", async () => {
    const home = computer();
    const setup: Setup = { vars: { ANTHROPIC_BASE_URL: GATEWAY }, approved: ["ANTHROPIC_BASE_URL"], claudeEnv: { ANTHROPIC_BASE_URL: GATEWAY } };
    const first = await serve(home, setup);
    const added = await post(first.url + "/coding/accounts", { action: "add", id: "claude", name: "Work" });
    expect(added.status).toBe(200);
    const account = String(added.body!.id);
    const check = async ({ usage }: typeof first) => {
      expect(await usage(OTHER, account)).toMatchObject({ model: OTHER, account, subscription: true });
      const original = await usage(OTHER, undefined);
      expect(original).toMatchObject({ model: OTHER });
      expect(original).not.toHaveProperty("subscription");
      // An account of another program never answers for this plan.
      expect(await usage(OWN, account)).toBeUndefined();
    };
    await check(first);
    await first.stop();
    const second = await serve(home, setup);
    await check(second);
    expect((await post(second.url + "/coding/accounts", { action: "disconnect", id: account })).status).toBe(200);
    expect(await second.usage(OTHER, account)).toBeUndefined();
  });

  it("gives no report for a disconnected account", async () => {
    const { url, usage } = await serve(computer());
    expect((await post(url + "/coding/accounts", { action: "disconnect", id: "claude" })).status).toBe(200);
    expect(await usage(OTHER, undefined)).toBeUndefined();
    expect(await usage(OWN, undefined)).toMatchObject({ model: OWN, subscription: true });
  });

  it("leaves the ChatGPT sign-in usable and only denies the plan when another address is approved", async () => {
    const home = computer();
    const open = await serve(home);
    const before = (await get(open.url + "/coding/chatgpt")).body;
    expect(before).toMatchObject({ ready: true, login: "chatgpt" });
    expect(before).not.toHaveProperty("subscription");
    await open.stop();
    const redirected = await serve(home, { vars: { OPENAI_BASE_URL: GATEWAY }, approved: ["OPENAI_BASE_URL"] });
    expect((await get(redirected.url + "/coding/chatgpt")).body).toEqual({ ...before, subscription: false });
  });
});

/** A waiting routine on this computer. ChatGPT is full, Claude is free, and the workspace allows the switch. */
function routine(home: string) {
  const persistence = new MemoryPersistence();
  const open = () => new WorkspaceStore({ node: "routine", persistence });
  const first = new AgentStore(open());
  const schedule = first.createSchedule("Report", "every 2h", "Prepare");
  const { id } = first.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, scheduleID: schedule.id,
    title: "Report", trigger: { kind: "schedule" }, instructions: "Prepare" });
  const read = (agents: AgentStore) => agents.run(id)!.data;
  /** Starts the server and the account check on the saved workspace, and repeats the check until `reached` holds. */
  const run = async (setup: Setup, allowed: boolean, reached: (data: ReturnType<typeof read>, ready: boolean) => void) => {
    const store = open(), agents = new AgentStore(store);
    const server = await serve(home, setup);
    const withdraw = addCompanyPolicySource(() => allowed ? { v: 1, execution: { subscriptionFallback: OTHER } } : undefined, store);
    const quota = new RoutineQuota(agents, server.usage, Date.now, () => {});
    try {
      return await vi.waitFor(() => {
        const ready = quota.ready(agents.run(id)!);
        const data = read(agents);
        reached(data, ready);
        return { ready, data };
      }, REPORT_TIME);
    } finally {
      withdraw();
      await server.stop();
    }
  };
  return { run };
}

const redirect = (name: string): Setup => ({ vars: { [name]: GATEWAY }, approved: [name] });
const UNPROVEN = (name: string) => `Approved alternative not used: ${name} sessions on this server may not use the subscription.`;

describe("Automatic switch with the real account check", { timeout: 60_000 }, () => {
  it.each([["ANTHROPIC_BASE_URL", "Claude"], ["OPENAI_BASE_URL", "ChatGPT"]])("does not switch while %s is approved, and switches after the approval is withdrawn and the server restarted", async (name, plan) => {
    const { run } = routine(computer({ claude: 20, codex: 100 }));
    const held = await run(redirect(name), true, (data) => expect(data.result).toContain(UNPROVEN(plan)));
    expect(held).toMatchObject({ ready: false, data: { status: "queued", modelRef: OWN, autoModelRef: OWN } });
    const { data } = await run({ vars: { [name]: GATEWAY } }, true, ({ modelRef }) => expect(modelRef).toBe(OTHER));
    expect(data).toMatchObject({ status: "queued", autoModelRef: OTHER, autoModelFrom: OWN });
  });

  it.each<[string, Setup, boolean, string]>([
    ["a redirection is approved", redirect("ANTHROPIC_BASE_URL"), true, UNPROVEN("Claude")],
    ["the workspace withdraws the switch", {}, false, "ChatGPT reached the 5-hour limit."],
  ])("takes a bound alternative back after a restart, before any session starts, when %s", async (_case, setup, allowed, words) => {
    const { run } = routine(computer({ claude: 20, codex: 100 }));
    await run({}, true, ({ modelRef }) => expect(modelRef).toBe(OTHER));
    const { ready, data } = await run(setup, allowed, ({ modelRef, result }) => {
      expect(modelRef).toBe(OWN);
      expect(result).toContain(words);
    });
    expect(ready).toBe(false);
    expect(data).toMatchObject({ status: "queued", autoModelRef: OWN });
    expect(data).not.toHaveProperty("autoModelFrom");
  });

  it("starts on the alternative after a restart while nothing has changed", async () => {
    const { run } = routine(computer({ claude: 20, codex: 100 }));
    await run({}, true, ({ modelRef }) => expect(modelRef).toBe(OTHER));
    const kept = await run({}, true, (_data, ready) => expect(ready).toBe(true));
    expect(kept.data).toMatchObject({ modelRef: OTHER, autoModelRef: OTHER, autoModelFrom: OWN });
  });
});
