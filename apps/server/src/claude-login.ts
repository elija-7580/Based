// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { childEnvironment, type CodingSessions } from "@based/brain";
import { which } from "@based/brain/acp-node";
import { claudeStatusOf, type CodingHost } from "./plan-backend.js";
import { error, type Router } from "./router.js";

/** Only the sign-in page of Claude itself, never another address a CLI might print. */
export function claudeSignInURL(text: string): string | undefined {
  const found = /https:\/\/[^\s"'<>]+/.exec(text)?.[0];
  if (!found) return undefined;
  let url: URL;
  try { url = new URL(found); } catch { return undefined; }
  const ok = url.protocol === "https:" && (url.hostname === "claude.ai" || url.hostname === "claude.com") && !url.port &&
    !url.username && !url.password && url.pathname === "/oauth/authorize" && !url.hash;
  return ok ? url.href : undefined;
}

/** What the browser shows after approval. Based passes it on to Claude Code and does not keep it. */
export const CLAUDE_CODE_PATTERN = /^[A-Za-z0-9_\-.~]{8,512}(#[A-Za-z0-9_\-.~]{8,512})?$/;

type State = "waiting" | "complete" | "failed";
interface Grant { url: string; submit(code: string): boolean }

// Claude Code owns the sign-in and the credentials: `claude auth login` prints the address, takes the code the
// browser shows and stores the login itself. Based never sees a token. On a Mac the CLI also opens the browser
// and finishes without a code.
function signIn(path: string, host: CodingHost, abort: AbortSignal, done: (success: boolean) => void) {
  return new Promise<Grant>((resolve, reject) => {
    const child = spawn(host.guard?.command ?? path, [...(host.guard ? [...host.guard.args, path] : []), "auth", "login", "--claudeai"], {
      env: childEnvironment(host.env, { agentId: "claude", extra: { HOME: host.home } }),
      cwd: host.home, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    });
    let finished = false;
    let seen = "";
    let sent = false;
    const finish = (success: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      abort.removeEventListener("abort", cancel);
      if (child.exitCode === null && child.signalCode === null) {
        child.stdin.end();
        child.kill("SIGTERM");
        const kill = setTimeout(() => child.kill("SIGKILL"), 2000).unref();
        child.once("close", () => clearTimeout(kill));
      }
      done(success);
      reject(new Error("Sign-in stopped"));
    };
    const cancel = () => finish(false);
    let timer = setTimeout(cancel, 20_000).unref();
    abort.addEventListener("abort", cancel, { once: true });
    child.on("error", cancel);
    child.stdin.on("error", () => {});
    child.once("close", (code) => finish(code === 0));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (finished || seen.length > 16_384) return;
      seen += chunk;
      // The address ends with the line; a partial chunk must not pass as the whole address.
      const line = seen.split("\n").slice(0, -1).find((l) => l.includes("https://"));
      if (line === undefined) return;
      const url = claudeSignInURL(line);
      if (!url) return cancel();
      seen = "x".repeat(16_385);
      clearTimeout(timer);
      timer = setTimeout(cancel, 15 * 60_000).unref();
      resolve({
        url,
        submit(code) {
          if (finished || sent || !child.stdin.writable) return false;
          sent = true;
          child.stdin.write(code + "\n");
          return true;
        },
      });
    });
  });
}

export function registerClaudeLogin(router: Router, coding: CodingSessions, host: CodingHost) {
  router.add("POST", "/coding/claude/login", claudeLoginHandler(coding, host), { access: "owner", bodyLimit: 2048 });
}

/** Only the owner account route supplies a scoped grant for an explicit sign-in, including a renewal. */
export function claudeLoginHandler(coding: CodingSessions, host: CodingHost, renewal?: { finished: (ok: boolean) => void }): import("./router.js").Route["handler"] {
  let active: { ticket: string; controller: AbortController; state: State; grant?: Grant } | undefined;
  const headers = { "Cache-Control": "no-store" };
  return async ({ body, caller, signal }) => {
    if (caller?.kind !== "owner") return error("Owner access required", 403);
    let action, ticket, code;
    try { ({ action, ticket, code } = JSON.parse(body.toString("utf8"))); } catch { return error("Invalid request", 400); }
    if (action === "cancel" || action === "poll" || action === "code") {
      if (!active || ticket !== active.ticket) return error("Sign-in expired", 404);
      if (action === "cancel") active.controller.abort();
      if (action === "code") {
        if (typeof code !== "string" || !CLAUDE_CODE_PATTERN.test(code)) return error("Invalid code", 400);
        if (active.state !== "waiting" || !active.grant?.submit(code)) return error("Sign-in expired", 404);
      }
      return { status: 200, headers, json: { state: active.state } };
    }
    if (action !== "start") return error("Invalid request", 400);
    if (host.claudeSignIn) return error("Sign in to Claude Code in a terminal on the connected computer", 409);
    const status = renewal ? undefined : await claudeStatusOf(coding, host);
    const path = await which("claude", host.env);
    if (!path || (status && (status.loggedIn || status.fix !== "claude")) || !coding.agents().some(a => a.id === "claude"))
      return error("Check your Claude Code setup before signing in", 409);
    if (active?.state === "waiting") return error("Sign-in already in progress", 409);
    if (signal.aborted) return;
    const entry: NonNullable<typeof active> = { ticket: randomUUID(), controller: new AbortController(), state: "waiting" };
    active = entry;
    const cancel = () => entry.controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      entry.grant = await signIn(path, host, entry.controller.signal, ok => {
        entry.state = ok ? "complete" : "failed";
        if (ok) coding.forgetLogin("claude");
        renewal?.finished(ok);
      });
      return { status: 200, headers, json: { url: entry.grant.url, ticket: entry.ticket } };
    } catch {
      // On a Mac the browser may finish the sign-in before an address was read.
      if (entry.state === "complete") return { status: 200, headers, json: { ticket: entry.ticket } };
      entry.state = "failed";
      return error("Could not start the sign-in", 502);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };
}
