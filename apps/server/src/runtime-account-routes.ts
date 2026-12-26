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
import { claudeWindows, resetMs, type UsageWindow } from "./plan-usage.js";
import type { CodingHost } from "./plan-backend.js";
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
export async function accountStatus(coding:CodingSessions,id:string) {
  const profilesForHost=profiles.get(coding);
  if(!profilesForHost) throw new CodingError("No account server.",409);
  const a=profilesForHost.account(id);
  if(a.disconnected || a.original) throw new CodingError("Select a connected account.",409);
  const report=await inspectAccount({...profilesForHost.target(a),guard:profilesForHost.isolation(a)},a);
  return {ready:report.state==="ready",agent:a.provider,cwd:coding.roots[0],summary:report.state==="ready"?"Ready":"Check this account in Runtimes.",fix:undefined};
}
export function registerAccounts(router: Router, coding: CodingSessions, host: CodingHost) {
  const accounts = new RuntimeAccounts(host, coding);
  profiles.set(coding,accounts);
  const grants = new Map<string, Route["handler"]>();
  const target = (a: RuntimeAccount) => ({ ...accounts.target(a), ...(!a.original && { guard: accounts.isolation(a) }) });
  const guarded = (fn: Route["handler"]): Route["handler"] => async ctx => {
    if (ctx.caller?.kind !== "owner") return error("Owner access required", 403);
    try { return await fn(ctx); } catch (e) {
      return e instanceof CodingError ? error(e.message, e.status) : error("Could not check the account. Check the program and folder.", 409);
    }
  };
  router.add("GET", "/coding/accounts", guarded(() => json({ accounts: accounts.list().filter(a => coding.agents().some(p => p.id === a.provider)) })));
  router.add("POST", "/coding/accounts", guarded(({ body }) => {
    const { action, id, name } = JSON.parse(body.toString());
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
    let handler = grants.get(a.id);
    if (!handler) {
      handler = (a.provider === "codex" ? chatgptLoginHandler : claudeLoginHandler)(coding, target(a));
      grants.set(a.id, handler);
    }
    return handler(ctx);
  }), { bodyLimit: 2048 });
  return accounts;
}
