// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { CodingError, childEnvironment, type CodingSessions } from "@based/brain";
import { which } from "@based/brain/acp-node";
import { chatgptLoginHandler } from "./chatgpt-login.js";
import { claudeLoginHandler } from "./claude-login.js";
import { RuntimeAccounts, type RuntimeAccount } from "./runtime-accounts.js";
import { claudeWindows, resetMs, type UsageWindow, type PlanUsage } from "./plan-usage.js";
import { approvedValues, reportCovers, type CodingHost } from "./plan-backend.js";
import type { RoutineUsage } from "./routine-quota.js";
import { CliChecks } from "./cli-checks.js";
import { error, json, type Router, type Route } from "./router.js";

interface Report { state: "ready" | "signedOut" | "unavailable"; plan?: string; windows: UsageWindow[] }
const plan = (s: unknown) => typeof s === "string" && /^[a-z0-9 _-]{1,32}$/i.test(s) ? { plan: s } : {};
const unavailable: Report = { state: "unavailable", windows: [] };

/** Read the provider's report through its CLI. Do not copy its credentials. */
export async function inspectAccount(host: CodingHost, a: RuntimeAccount): Promise<Report> {
  const agentId = a.provider;
  const path = await which(agentId, host.env);
  if (!path) return unavailable;
  const command = host.guard?.command ?? path;
  const args = host.guard ? [...host.guard.args, path] : [];
  const options = { env: childEnvironment(host.env, { agentId, extra: { HOME: host.home } }), cwd: host.home, timeout: 8000 };
  if (agentId === "claude") {
    try {
      const { stdout } = await promisify(execFile)(command, [...args, "auth", "status"], options);
      const data = JSON.parse(stdout);
      return { state: data.loggedIn && data.authMethod === "claude.ai" ? "ready" : "signedOut", ...plan(data.subscriptionType), windows: claudeWindows(data) };
    } catch (e) { return (e as { code?: number }).code === 1 ? { state: "signedOut", windows: [] } : unavailable; }
  }
  return new Promise(resolve => {
    const child = spawn(command, [...args,"app-server"], { ...options, stdio: ["pipe","pipe","ignore"] });
    const lines = createInterface({ input: child.stdout });
    let report = unavailable;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      child.kill();
      resolve(report);
    };
    const timer = setTimeout(finish, 8500);
    child.once("error", finish).once("close", finish);
    child.stdin.on("error", finish);
    const send = (method: string, id?: number, params?: unknown) => child.stdin.write(JSON.stringify({ method, id, params }) + "\n");
    lines.on("line", line => {
      if (finished) return;
      try {
        const { id, result } = JSON.parse(line);
        if (id === 1 && result) {
          send("initialized");
          send("account/read", 2, { refreshToken: false });
        } else if (id === 2 && result) {
          if (result.account?.type !== "chatgpt") { report = { state: "signedOut", windows: [] }; return finish(); }
          report = { state: "ready", windows: [], ...plan(result.account.planType) };
          send("account/rateLimits/read", 3);
        } else if (id === 3) {
          for (const w of [result?.rateLimits?.primary, result?.rateLimits?.secondary]) {
            if (Number.isFinite(w?.usedPercent)) report.windows.push({ label: w.windowDurationMins === 10080 ? "Week" : w.windowDurationMins === 300 ? "5 hours" : "Session", usedPercent: Math.min(100, Math.max(0, w.usedPercent)), resetsAt: resetMs(w.resetsAt) });
          }
          finish();
        }
      } catch { finish(); }
    });
    send("initialize", 1, { clientInfo: { name: "based", title: "Based", version: "1.0" } });
  });
}

const profiles = new WeakMap<CodingSessions,RuntimeAccounts>();
const revisions = new WeakMap<CodingSessions, number>();
/**
 * Unlike the aggregate usage view, a routine must inspect the exact execution profile. `subscription` marks a report that
 * also describes the session a run would start. Without it the usage may belong to an account the run never touches.
 */
export function routineUsage(coding: CodingSessions, defaultModel: () => Promise<string | undefined>, now = Date.now): RoutineUsage {
  return async (model, account) => {
    const ref = model ?? await defaultModel();
    const provider = ref?.startsWith("chatgpt/") ? "codex" : ref?.startsWith("claude/") ? "claude" : undefined;
    const accounts = profiles.get(coding);
    if (!ref || !provider || !accounts) return;
    const row = accounts.account(account ?? provider);
    if (row.provider !== provider || row.disconnected || (!account && !row.original)) return;
    const checkedAt = now();
    const revision = revisions.get(coding);
    const host = accounts.cli(row);
    const report = await inspectAccount(host, row);
    if (report.state !== "ready" || accounts.account(row.id) !== row || revisions.get(coding) !== revision) return;
    return { model: ref, ...(account ? { account } : {}), checkedAt, windows: report.windows,
      ...(reportCovers(coding, host, provider, !!row.original) && { subscription: true as const }) };
  };
}

/** So long one account report counts. A sign-in through Based or a changed login file asks again at once. */
const PROOF_MS = 60_000;
const proofs = new WeakMap<CodingSessions, { key: string; until: number; value: Promise<boolean> }>();

/**
 * Does Claude Code itself report a claude.ai plan for the login this server uses? A login alone proves none: it can also
 * be a console account billed by usage. Anything but a clear yes is no proof.
 */
export async function claudeSubscription(coding: CodingSessions): Promise<boolean> {
  const accounts = profiles.get(coding);
  const row = accounts?.account("claude");
  if (!accounts || !row || row.disconnected) return false;
  const revision = revisions.get(coding) ?? 0;
  const key = `${revision}:${await CliChecks.of(accounts.host).loginKey("claude")}`;
  const cached = proofs.get(coding);
  if (cached?.key === key && Date.now() < cached.until) return cached.value;
  const report = async () => {
    const { state } = await inspectAccount(accounts.cli(row), row);
    return state === "ready" && (revisions.get(coding) ?? 0) === revision;
  };
  const value = report().catch(() => false);
  proofs.set(coding, { key, until: Date.now() + PROOF_MS, value });
  return value;
}

/** Compatibility for the two original subscriptions in the Agents summary. */
export function providerUsage(coding: CodingSessions | undefined) {
  let cache: { until: number; key: string; value: Promise<PlanUsage[]> } | undefined;
  return async (): Promise<PlanUsage[]> => {
    const accounts = coding && profiles.get(coding);
    if (!accounts || !coding) return [];
    const originals = accounts.list().filter(a => a.original && !a.disconnected &&
      coding.agents().some(agent => agent.id === a.provider));
    const key = originals.map(a => a.id).join(",") + ":" + (revisions.get(coding) ?? 0);
    if (cache && cache.key === key && cache.until > Date.now()) return cache.value;
    const value = Promise.all(originals.map(async (a): Promise<PlanUsage> => {
      const claude = a.provider === "claude";
      const base = { id: claude ? "claude" as const : "chatgpt" as const, name: claude ? "Claude plan" : "ChatGPT plan" };
      try {
        const { state, windows, plan } = await inspectAccount(accounts.cli(a), a);
        if (state === "ready") return { ...base, state: "ok", plan, windows,
          ...(!windows.length && { note: "The program did not report a usage limit." }) };
        if (state === "signedOut") return { ...base, state, windows: [], note: claude && accounts.host.claudeSignIn ? "Sign in to Claude Code in a terminal." : "Sign in under Your accounts." };
      } catch { /* The host may not have a supported program. */ }
      return { ...base, state: "error", windows: [], note: "Could not check the program on this server." };
    }));
    cache = { until: Date.now() + 120_000, key, value };
    return value;
  };
}

export async function accountStatus(coding:CodingSessions,id:string) {
  const profilesForHost=profiles.get(coding);
  if(!profilesForHost) throw new CodingError("No account server.",409);
  const a=profilesForHost.account(id);
  if(a.disconnected || a.original) throw new CodingError("Select a connected account.",409);
  const report=await inspectAccount(profilesForHost.cli(a),a);
  const ready = report.state === "ready";
  // `inspectAccount` only calls a claude.ai or ChatGPT login ready, so a ready account is a proven subscription.
  return { ready, agent: a.provider, cwd: coding.roots[0], summary: ready ? "Ready" : "Check this account in Runtimes.", fix: undefined, ...(ready && { subscription: true }) };
}
export function registerAccounts(router: Router, coding: CodingSessions, host: CodingHost) {
  const accounts = new RuntimeAccounts(host, coding);
  profiles.set(coding,accounts);
  const grants = new Map<string, Route["handler"]>();
  const pending = new Set<string>();
  const target = (a: RuntimeAccount) => accounts.cli(a);
  // A grant can finish after the HTTP response. Keep its account idle in both directions.
  coding.profile = (agent, id) => {
    if (pending.has(id ?? agent.id)) throw new CodingError("Finish signing in first.", 409);
    return accounts.prepare(agent, id);
  };
  const guarded = (fn: Route["handler"]): Route["handler"] => async ctx => {
    if (ctx.caller?.kind !== "owner") return error("Owner access required", 403);
    try { return await fn(ctx); } catch (e) {
      return e instanceof CodingError ? error(e.message, e.status) : error("Could not check the account. Check the program and folder.", 409);
    }
  };
  router.add("GET", "/coding/accounts", guarded(() => {
    const { home, projectFolder } = host;
    return json({
      accounts: accounts.list().filter(a => coding.agents().some(p => p.id === a.provider)),
      projectFolder,
      ...(host.claudeSignIn && { claudeSignIn: "terminal" }),
      projectFolderLabel: projectFolder?.startsWith(home + "/") ? "~" + projectFolder.slice(home.length) : undefined,
    });
  }));
  router.add("POST", "/coding/accounts", guarded(({ body }) => {
    const { action, id, name } = JSON.parse(body.toString());
    if (pending.has(id) || (action === "add" && pending.size)) return error("Finish signing in first.", 409);
    // Ein weiteres Claude-Konto liegt in einem Ordner von Based und ließe sich nur über Based anmelden.
    if (host.claudeSignIn && action === "add" && id === "claude") return error("Based Notes uses the Claude Code you signed in to yourself.", 409);
    const row = accounts.change(action, id, name);
    return json(row);
  }), { bodyLimit: 1024 });
  router.add("POST","/coding/accounts/:id/check",guarded(async ({ params }) => {
    const a = accounts.account(params.id!);
    if (a.disconnected) return error("Reconnect first.", 409);
    return json(await inspectAccount(target(a), a));
  }));
  router.add("GET","/coding/accounts/:id/status",guarded(async ({params})=>json(await accountStatus(coding,params.id!))));
  router.add("GET","/coding/accounts/:id/models",guarded(async ({ params }) => {
    const a = accounts.account(params.id!);
    if (a.disconnected) return error("Reconnect first.", 409);
    return json(await coding.models(a.provider, false, a.id));
  }));
  router.add("POST","/coding/accounts/:id/login",guarded(async ctx => {
    const a = accounts.account(ctx.params.id!);
    if (a.disconnected) return error("Reconnect first.", 409);
    let action;
    try { ({ action } = JSON.parse(ctx.body.toString())); } catch { return error("Invalid request", 400); }
    if (action === "start" && host.claudeSignIn && a.provider === "claude") return error("Sign in to Claude Code in a terminal on the connected computer.", 409);
    if (action !== "start") return grants.get(a.id)?.(ctx) ?? error("Sign-in expired", 404);
    if (pending.has(a.id)) return error("Sign-in already in progress", 409);
    if (coding.list().some(s => (s.account ?? s.agentId) === a.id && !["closed", "failed"].includes(s.state)))
      return error("Close this account’s sessions first.", 409);
    // Resolve the guard again on each start: more accounts may have been added since the last grant.
    const current = target(a);
    const approved = approvedValues(current, a.provider);
    if (a.provider === "codex" ? approved.OPENAI_API_KEY || approved.CODEX_API_KEY : approved.ANTHROPIC_API_KEY || approved.ANTHROPIC_AUTH_TOKEN)
      return error("Remove the program’s API credential before signing in.", 409);
    const handler = (a.provider === "codex" ? chatgptLoginHandler : claudeLoginHandler)(coding, current, {
      finished(ok) {
        pending.delete(a.id);
        if (ok && a.original) {
          CliChecks.of(host).forget();
          revisions.set(coding, (revisions.get(coding) ?? 0) + 1);
        }
      },
    });
    grants.set(a.id, handler);
    pending.add(a.id);
    let started = false;
    try {
      const result = await handler(ctx);
      started = result?.status === 200;
      return result;
    } finally {
      if (!started && grants.get(a.id) === handler) pending.delete(a.id);
    }
  }), { bodyLimit: 2048 });
  return accounts;
}
