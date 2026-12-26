// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { childEnvironment, type CodingSessions } from "@based/brain";
import { which } from "@based/brain/acp-node";
import { CliChecks } from "./cli-checks.js";
import { chatgptStatusOf, type CodingHost } from "./plan-backend.js";
import { error, type Router } from "./router.js";

// Codex owns the device grant and credentials. Only the initiating window gets the
// one-time code. Never return raw CLI output, account details or a URL from a server.
function deviceGrant(path: string, host: CodingHost, abort: AbortSignal, renew: boolean, done: (success: boolean) => void) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(host.guard?.command ?? path, [...(host.guard ? [...host.guard.args, path] : []), "app-server"], {
      env: childEnvironment(host.env, { agentId: "codex", extra: { HOME: host.home } }),
      cwd: host.home, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    });
    const lines = createInterface({ input: child.stdout });
    let loginId: string | undefined;
    let finished = false;
    const send = (method: string, params?: unknown, id?: number) => {
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    };
    const finish = (success = false) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      abort.removeEventListener("abort", cancel);
      lines.close();
      if (loginId && !success && child.stdin.writable) send("account/login/cancel", { loginId }, 4);
      child.stdin.end();
      const kill = setTimeout(() => child.kill("SIGKILL"), 2000).unref();
      child.once("close", () => clearTimeout(kill));
      done(success);
      reject(new Error("Device sign-in stopped"));
    };
    const cancel = () => finish();
    let timer = setTimeout(cancel, 20_000).unref();
    abort.addEventListener("abort", cancel, { once: true });
    child.on("error", cancel);
    child.stdin.on("error", cancel);
    child.stdout.on("error", cancel);
    child.once("close", cancel);
    let next = 1;
    lines.on("line", line => {
      if (finished) return;
      try {
        const { id, result, method, params } = JSON.parse(line);
        if (id === next && next <= 3) {
          if (!result) return cancel();
          if (next === 1) {
            send("initialized");
            send("account/read", { refreshToken: false }, 2);
          } else if (next === 2) {
            if (result.account !== null && !(renew && result.account?.type === "chatgpt")) return cancel();
            send("account/login/start", { type: "chatgptDeviceCode" }, 3);
          } else {
            if (result.type !== "chatgptDeviceCode" || typeof result.loginId !== "string" || !result.loginId) return cancel();
            loginId = result.loginId;
            if (result.verificationUrl !== "https://auth.openai.com/codex/device" ||
                typeof result.userCode !== "string" || !/^[A-Z0-9]{3,6}-[A-Z0-9]{3,6}$/.test(result.userCode)) return cancel();
            clearTimeout(timer);
            timer = setTimeout(cancel, 15 * 60_000).unref();
            resolve(result.userCode);
          }
          next++;
        } else if (loginId && method === "account/login/completed" && params.loginId === loginId) {
          finish(params.success === true);
        }
      } catch { cancel(); }
    });
    send("initialize", { clientInfo: { name: "based_login", title: "Based", version: "1.0" } }, 1);
  });
}

export function registerChatGPTLogin(router: Router, coding: CodingSessions, host: CodingHost) {
  router.add("POST", "/coding/chatgpt/login", chatgptLoginHandler(coding, host), { access: "owner", bodyLimit: 512 });
}

/** Only the owner account route supplies a scoped grant for an explicit sign-in, including a renewal. */
export function chatgptLoginHandler(coding: CodingSessions, host: CodingHost, renewal?: { finished: (ok: boolean) => void }): import("./router.js").Route["handler"] {
  let active: { ticket: string; controller: AbortController; state: "waiting" | "complete" | "failed" } | undefined;
  const headers = { "Cache-Control": "no-store" };
  return async ({ body, caller, signal }) => {
    if (caller?.kind !== "owner") return error("Owner access required", 403);
    let action, ticket;
    try { ({ action, ticket } = JSON.parse(body.toString("utf8"))); } catch { return error("Invalid request", 400); }
    if (action === "cancel" || action === "poll") {
      if (!active || ticket !== active.ticket) return error("Sign-in expired", 404);
      if (action === "cancel") active.controller.abort();
      return { status: 200, headers, json: { state: active.state } };
    }
    if (action !== "start") return error("Invalid request", 400);
    const status = renewal ? undefined : await chatgptStatusOf(coding, host);
    const path = await which("codex", host.env);
    if (!path || (status && status.login !== "none") || !coding.roots[0] || !coding.agents().some(a => a.id === "codex"))
      return error("Check your Codex setup before signing in", 409);
    if (active?.state === "waiting") return error("Sign-in already in progress", 409);
    if (signal.aborted) return;
    const entry: NonNullable<typeof active> = { ticket: randomUUID(), controller: new AbortController(), state: "waiting" };
    active = entry;
    const cancel = () => entry.controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const code = await deviceGrant(path, host, entry.controller.signal, !!renewal, ok => {
        entry.state = ok ? "complete" : "failed";
        CliChecks.of(host).forget();
        if (ok) coding.forgetLogin("codex");
        renewal?.finished(ok);
      });
      return { status: 200, headers, json: { code, ticket: entry.ticket } };
    } catch {
      entry.state = "failed";
      return error("Could not start device sign-in", 502);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };
}
