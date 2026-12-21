// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFile } from "node:child_process";
import { request } from "node:https";
import { lstat } from "node:fs/promises";
import ssh from "ssh2";
import { privateText, slots } from "./policy.mjs";

function ensure(ok) { if (!ok) throw new Error("Private action unavailable."); }

// Run a dedicated CLI profile. Do not propagate the server environment, capture errors or
// put session material in argv. Nothing returned by the CLI is forwarded to the caller.
export async function readVault(vault, sources, signal) {
  const data = await lstat(vault.dataDir);
  ensure(data.isDirectory() && !(data.mode & 0o077) && data.uid === process.getuid?.());
  const session = (await privateText(vault.sessionFile, vault.maxSessionMinutes ?? 480)).trim();
  ensure(session.length > 20 && !/\s/.test(session));
  const env = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: vault.dataDir, BITWARDENCLI_APPDATA_DIR: vault.dataDir,
    BW_SESSION: session, BW_NOINTERACTION: "true" };
  const run = args => new Promise((resolve, reject) => {
    const child = execFile(vault.executable, [...args, "--nointeraction"], { shell: false, cwd: vault.dataDir, env, timeout: 15000,
      signal, maxBuffer: 524288, encoding: "utf8" }, (error, out) => error ? reject(new Error("Vault unavailable.")) : resolve(out));
    child.stdin?.end();
  });
  const status = JSON.parse(await run(["status"]));
  ensure(status.status === "unlocked" && [vault.origin, vault.origin + "/"].includes(status.serverUrl));
  await run(["sync"]);
  const values = new Map();
  for (const s of sources) {
    const ref = s.source;
    const item = JSON.parse(await run(["get","item",ref.item]));
    ensure(item.id === ref.item && !item.deletedDate && !item.reprompt);
    let value;
    switch (ref.property) {
      case "username": case "password": value = item.login?.[ref.property]; break;
      case "field": {
        const matches = item.fields?.filter(f => f.name === ref.field) ?? [];
        ensure(matches.length === 1);
        value = matches[0].value;
        break;
      }
      case "notes": value = item.notes; break;
      case "sshKey": value = item.sshKey?.privateKey; break;
    }
    ensure(typeof value === "string" && value.length && value.length <= 65536);
    values.set(s.key, value);
  }
  return values;
}

export function callHTTPS(a, values, signal, send = request) {
  const fields = a.fields.map(f => [f.key, values.get(f.key)]);
  const body = a.method === "GET" ? undefined :
    a.encoding === "form" ? new URLSearchParams(fields).toString() : JSON.stringify(Object.fromEntries(fields));
  const headers = { "Cache-Control": "no-store" };
  if (a.bearer) {
    const value = values.get("authorization");
    ensure(typeof value === "string" && /^[!-~]+$/.test(value));
    headers.Authorization = "Bearer " + value;
  }
  if (body !== undefined) {
    headers["Content-Type"] = a.encoding === "form" ? "application/x-www-form-urlencoded" : "application/json";
    headers["Content-Length"] = Buffer.byteLength(body);
  }
  // No redirect handling, cookies, response headers or content returned to the agent.
  return new Promise(resolve => {
    const req = send(new URL(a.origin + a.path), { method: a.method, agent: false, rejectUnauthorized: true,
      minVersion: "TLSv1.2", signal, headers }, res => {
      resolve(res.statusCode >= 200 && res.statusCode < 300);
      res.destroy();
    });
    req.on("error", () => resolve(false));
    req.end(body);
  });
}

export async function callSSH(a, values, signal) {
  const expected = Buffer.from(a.hostKey, "base64");
  const key = Buffer.from(values.get("identity"));
  try {
    return await new Promise(resolve => {
      const client = new ssh.Client();
      let finished = false;
      const finish = ok => {
        if (finished) return;
        finished = true;
        signal.removeEventListener("abort", abort);
        client.destroy();
        resolve(ok);
      };
      const abort = () => finish(false);
      signal.throwIfAborted();
      signal.addEventListener("abort", abort, { once: true });
      client.on("error", abort).once("close", abort).once("ready", () => {
        if (finished) return;
        client.exec(a.command, { pty: false }, (err, stream) => {
          if (err || finished) return finish(false);
          stream.on("error", abort).on("close", code => finish(code === 0));
          stream.resume();
          stream.stderr.resume();
          stream.end();
        });
      });
      client.connect({ host: a.host, port: a.port, username: a.user, hostVerifier: presented => expected.equals(presented),
        privateKey: key, passphrase: values.get("passphrase"), readyTimeout: 12000, agentForward: false, tryKeyboard: false });
    });
  } finally { key.fill(0); }
}

export async function execute(config, action, manual, deps = {}, cancellation) {
  const timeout = AbortSignal.timeout(45000);
  const signal = cancellation ? AbortSignal.any([timeout,cancellation]) : timeout;
  const vaultSlots = slots(action).filter(s => s.source.from === "vault" && !manual.has(s.key));
  let values = new Map();
  try {
    signal.throwIfAborted();
    if (vaultSlots.length) values = await (deps.readVault ?? readVault)(config.vault, vaultSlots, signal);
    for (const s of slots(action)) {
      if (manual.has(s.key)) values.set(s.key, manual.get(s.key));
      ensure(typeof values.get(s.key) === "string" && values.get(s.key).length > 0);
    }
    signal.throwIfAborted();
    return await (action.kind === "ssh" ? (deps.ssh ?? callSSH) : (deps.http ?? callHTTPS))(action, values, signal);
  } finally { values.clear(); manual.clear(); }
}
