// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { chmod, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ssh from "ssh2";
import { callHTTPS, callSSH, execute, readVault } from "../src/execute.mjs";

const sample = "test-credential";
const item = "a1111111-1111-4111-8111-111111111111";
const ref = { from: "vault", item, property: "password" };
const action = { kind: "https", origin: "https://api.test", path: "/submit", method: "POST", encoding: "form",
  bearer: { source: ref }, fields: [{ key: "number", source: { from: "prompt" } }] };

test("HTTPS never follows redirects or returns response data and rejects malformed bearer values", async () => {
  let calls = 0;
  const send = (url, opts, receive) => {
    calls++;
    assert.equal(url.href, "https://api.test/submit");
    assert.equal(opts.headers.Authorization, "Bearer " + sample);
    assert.equal(opts.rejectUnauthorized, true);
    const req = new EventEmitter();
    req.end = body => {
      assert.equal(body, "number=a%2Bb%26c");
      receive({ statusCode: 307, headers: { location: "https://elsewhere.test" }, body: sample, destroy() {} });
    };
    return req;
  };
  const values = new Map([["authorization",sample],["number","a+b&c"]]);
  assert.equal(await callHTTPS(action,values,AbortSignal.timeout(1000),send),false);
  values.set("authorization","bad\r\nheader");
  assert.throws(() => callHTTPS(action,values,AbortSignal.timeout(1000),send));
  assert.equal(calls,1);
});
test("manual override works without vault and secrets clear after use", async () => {
  const manual = new Map([["authorization",sample],["number","example"]]);
  let seen;
  assert.equal(await execute({},action,manual,{ readVault: () => assert.fail(), http: async (_,values) => {
    seen = values;
    return values.get("authorization") === sample && values.get("number") === "example";
  } }),true);
  assert.equal(manual.size,0);
  assert.equal(seen.size,0);
});
test("CLI uses private session file, exact origin, synced item and property", async t => {
  const dataDir = await mkdtemp(join(tmpdir(), "private-cli-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const config = { dataDir, sessionFile: join(dataDir,"session"), executable: join(dataDir,"bw"), origin: "https://vault.test" };
  await writeFile(config.sessionFile,"temporary-session-for-cli-test",{ mode: 0o600 });
  await writeFile(config.executable, [
    "#!/bin/sh",
    'test "$BW_SESSION" = temporary-session-for-cli-test || exit 1',
    'case "$*" in',
    "\"status --nointeraction\") echo '{\"status\":\"unlocked\",\"serverUrl\":\"https://vault.test\"}' ;;",
    '"sync --nointeraction") touch sync-ok ;;',
    '"get item ' + item + ' --nointeraction") test -f sync-ok || exit 1; echo \'' + JSON.stringify({ id: item, login: { password: sample } }) + "' ;;",
    "*) exit 1 ;;",
    "esac",
  ].join("\n"), { mode: 0o700 });
  const sources = [{ key: "authorization", source: ref }];
  const signal = AbortSignal.timeout(5000);
  await assert.rejects(readVault({ ...config, origin: "https://wrong.test" }, sources, signal));
  assert.equal((await readVault(config,sources,signal)).get("authorization"), sample);
  await utimes(config.sessionFile,1,1);
  await assert.rejects(readVault(config,sources,signal), /expired/);
  await utimes(config.sessionFile,new Date(),new Date());
  await chmod(config.sessionFile,0o644);
  await assert.rejects(readVault(config,sources,signal));
});
test("real SSH handshake, fixed command, pinned host, no stdout or stderr returned", async t => {
  const host = ssh.utils.generateKeyPairSync("ed25519");
  const identity = ssh.utils.generateKeyPairSync("ed25519");
  const commands = [];
  const server = new ssh.Server({ hostKeys: [host.private] }, client => {
    client.on("error", () => {});
    client.on("authentication", ctx => {
      if (ctx.method === "publickey" && ctx.username === "test" && ctx.key.data.toString("base64") === identity.public.split(" ")[1]) ctx.accept();
      else ctx.reject();
    });
    client.on("ready", () => client.on("session", accept => {
      accept().on("exec", (open, reject, info) => {
        commands.push(info.command);
        const channel = open();
        channel.stderr.write(sample);
        channel.write(sample);
        channel.exit(0);
        channel.end();
      });
    }));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(() => server.close());
  const a = { host: "127.0.0.1", user: "test", command: "service status", port: server.address().port, hostKey: host.public.split(" ")[1] };
  const values = new Map([["identity",identity.private]]);
  assert.equal(await callSSH({ ...a, hostKey: identity.public.split(" ")[1] }, values, AbortSignal.timeout(3000)), false);
  assert.equal(await callSSH(a, values, AbortSignal.timeout(3000)), true);
  assert.deepEqual(commands, ["service status"]);
});
