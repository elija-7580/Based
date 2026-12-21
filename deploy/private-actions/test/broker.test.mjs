// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { request } from "node:http";
import { setImmediate } from "node:timers/promises";
import { policy } from "../src/policy.mjs";
import { createBroker } from "../src/broker.mjs";
import { openState, digest } from "../src/state.mjs";
import { servers, token } from "../src/server.mjs";

const data = "sample-sensitive-input";
const vault = { origin: "https://vault.test", dataDir: "/tmp/data", executable: "/bin/bw", sessionFile: "/tmp/session" };
const source = { from: "vault", item: "e1111111-1111-4111-8111-111111111111", property: "password" };
const action = { id: "verify", title: "Verify status", agents: ["chat","worker"], kind: "https", origin: "https://api.test",
  method: "POST", path: "/v1/verify", bearer: { label: "Account token", source }, allowStanding: true };
const prompt = { ...action, id: "submit", allowStanding: false, fields: [{ label: "Insurance number", key: "number", source: { from: "prompt" } }] };
const config = policy.parse({ vault, requestToken: token(), ownerToken: token(), ownerOrigin: "https://approve.test", actions: [action, prompt] });
const ask = { agent: "chat", op: "request", action: "verify" };
const permit = (id, manual = [], standing = false) => ({ op: "approve", id, standing, manual });
const state = { op: "state" };
const status = id => ({ op: "status", agent: "chat", id });
const clean = obj => {
  for (const value of [source.item, data, config.ownerToken, config.requestToken]) assert.ok(!JSON.stringify(obj).includes(value));
};

test("invalid policies and inputs fail before execution", () => {
  assert.equal(policy.safeParse({ ...config, ownerOrigin: vault.origin }).success, false);
  for (const change of [{ origin: "http://api.test" }, { origin: config.ownerOrigin }, { path: "//evil" },
    { path: "/../secrets" }, { path: "/v1?a=1" }, { fields: prompt.fields }, { bearer: undefined }]) {
    assert.equal(policy.safeParse({ ...config, actions: [{ ...action, ...change }] }).success, false);
  }
  const b = createBroker(config);
  for (const msg of [{...ask, agent: "guest"}, {...ask, url: "https://evil.test"}, {...ask, value: data}, {...ask, op: "approve"}]) {
    assert.throws(() => b.agent(msg));
  }
  clean(b.agent({ op: "list", agent: "chat" }));
  assert.deepEqual(b.owner(state).jobs, []);
});

test("no execution on denial, wrong actor, expiry or replay", () => {
  let now = 0, runs = 0;
  const b = createBroker(config, () => ++runs, () => now);
  const first = b.agent(ask);
  assert.deepEqual(b.agent(ask), first);
  assert.throws(() => b.agent({ ...status(first.id), agent: "worker" }));
  b.owner({ op: "deny", id: first.id });
  assert.throws(() => b.owner(permit(first.id)));
  assert.equal(b.agent(status(first.id)).status, "denied");
  const second = b.agent(ask);
  now += 300001;
  assert.throws(() => b.owner(permit(second.id)));
  assert.equal(b.agent(status(second.id)).status, "expired");
  assert.equal(runs, 0);
});

test("one-time override is scoped, cleared and never returned, even on reflected errors", async () => {
  let seen, count = 0;
  const b = createBroker(config, async (c,a,manual) => { seen = manual; count++; throw new Error(data); });
  const { id } = b.agent({ ...ask, action: "submit" });
  const manual = [{ key: "number", value: data }, { key: "authorization", value: data }];
  for (const invalid of [permit(id), permit(id, manual, true), permit(id, [...manual, manual[0]]), permit(id, [...manual, { key: "url", value: data }])])
    assert.throws(() => b.owner(invalid));
  clean(b.owner(permit(id, manual)));
  assert.throws(() => b.owner(permit(id, manual)));
  assert.equal(seen.get("number"), data);
  await setImmediate();
  assert.equal(seen.size, 0);
  assert.equal(count, 1);
  assert.equal(b.agent(status(id)).status, "failed");
  clean(b.owner(state));
  clean(b.agent({ op: "list", agent: "chat" }));
});

test("only successful vault actions grant repeat access to this agent, revoked even during a repeat", async () => {
  let calls = 0;
  const b = createBroker(config, async () => ++calls > 1);
  b.owner(permit(b.agent(ask).id, [], true));
  await setImmediate();
  assert.equal(b.owner(state).grants.length, 0);
  b.owner(permit(b.agent(ask).id, [], true));
  await setImmediate();
  assert.equal(b.owner(state).grants.length, 1);
  assert.equal(b.agent({ ...ask, agent: "worker" }).status, "pending");
  assert.equal(b.agent(ask).status, "running");
  b.owner({ op: "revoke", action: ask.action, agent: ask.agent });
  await setImmediate();
  assert.equal(b.agent(ask).status, "pending");
  assert.equal(calls, 3);
});

test("HTTP boundaries require separate keys, host and same-origin approval session", async t => {
  const store = openState();
  t.after(() => store.close());
  const { agent, owner } = servers(config, store);
  for (const server of [agent, owner]) {
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    t.after(() => server.close());
  }
  function post(server, path, body, key, origin = config.ownerOrigin) {
    const text = JSON.stringify(body);
    return new Promise((resolve,reject) => {
      const req = request({ hostname: "127.0.0.1", port: server.address().port, path, method: "POST",
        headers: { host: server === owner ? "approve.test" : "127.0.0.1:" + config.agentPort, ...(origin && { origin }),
          "content-type": "application/json", "content-length": Buffer.byteLength(text), authorization: "Bearer " + key } }, async res => {
        let out = "";
        for await (const chunk of res) out += chunk;
        resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(out) });
      });
      req.on("error", reject);
      req.end(text);
    });
  }
  assert.equal((await post(agent,"/agent",ask,config.requestToken)).status,403);
  assert.equal((await post(owner,"/login",{},config.requestToken)).status,403);
  assert.equal((await post(owner,"/login",{},config.ownerToken,"https://evil.test")).status,403);
  const { body } = await post(agent,"/agent",ask,config.requestToken,null);
  assert.equal(body.status,"pending");
  // No static bearer, including the legacy owner token, can approve a request.
  assert.equal((await post(owner,"/owner",state,config.requestToken)).status,403);
  const res = await post(owner,"/owner",permit(body.id,[{ key:"authorization",value:data }]),config.ownerToken);
  assert.equal(res.status,403);
  assert.equal(res.headers["cache-control"],"no-store");
  assert.equal(res.headers["x-frame-options"],"DENY");
  clean(res);
  const code = store.pair();
  const options = { purpose: "register" };
  assert.equal((await post(owner,"/options",options,code,"https://evil.test")).status,403);
  assert.equal((await post(owner,"/options",options,code)).status,200);
  for (let i = 0; i < 23; i++) assert.equal((await post(owner,"/options",options,config.ownerToken)).status,403);
  assert.equal((await post(owner,"/options",options,config.ownerToken)).status,429);
  assert.equal(store.recent()[0].event, "login-throttled");
  clean(store.recent());
});

test("pairing code expires and cannot replace an enrolled owner", () => {
  let now = 0;
  const store = openState(undefined, () => now);
  const old = digest(store.pair());
  now += 600001;
  const credential = { id: "fixture", publicKey: new Uint8Array([1]), counter: 0 };
  assert.throws(() => store.enroll(old, credential));
  const hash = digest(store.pair());
  store.enroll(hash,credential);
  assert.throws(() => store.enroll(hash,credential));
  assert.throws(() => store.pair());
  assert.ok(store.enrolled());
  assert.throws(() => store.pair(true, () => { throw new Error("Cannot deliver code"); }));
  assert.ok(store.enrolled());
  store.pair(true);
  assert.ok(!store.enrolled());
  store.close();
});

test("grant scope isolates devices and runs, budgets expire by count and time", async () => {
  let now = 1;
  const cfg = policy.parse({ ...config, actions: [{ ...action, repeatLimit: 1, grantMinutes: 1 }] });
  const b = createBroker(cfg, async () => true, () => now);
  const mac = { ...ask, scope: "device:mac" };
  const first = b.agent(mac);
  b.owner(permit(first.id, [], true));
  await setImmediate();
  assert.throws(() => b.agent(status(first.id)));
  assert.equal(b.agent({ ...ask, scope: "device:phone" }).status, "pending");
  assert.equal(b.agent({ ...ask, scope: "run:other" }).status, "pending");
  assert.equal(b.agent(mac).status, "running");
  await setImmediate();
  const next = b.agent(mac);
  assert.equal(next.status, "pending");
  b.owner(permit(next.id, [], true));
  await setImmediate();
  now += 60001;
  assert.equal(b.agent(mac).status, "pending");
  assert.equal(b.owner(state).grants.length,0);
});

test("emergency stop aborts running work, denies pending, suppresses late grants", async () => {
  let signal;
  const b = createBroker(config, async (_c,_a,_m,_d,s) => { signal = s; return true; });
  const waiting = b.agent({ ...ask, action: "submit" });
  const job = b.agent(ask);
  b.owner(permit(job.id,[],true));
  b.owner({ op: "stop" });
  assert.ok(signal.aborted);
  await setImmediate();
  assert.equal(b.agent(status(waiting.id)).status, "denied");
  assert.equal(b.agent(status(job.id)).status, "failed");
  assert.throws(() => b.agent(ask));
  assert.equal(b.owner(state).grants.length,0);
});

test("a failed audit write prevents dispatch", () => {
  let count = 0;
  const b = createBroker(config, () => ++count, Date.now, event => {
    if (event === "approved-once") throw new Error();
  });
  const job = b.agent(ask);
  assert.throws(() => b.owner(permit(job.id)));
  assert.equal(count,0);
});

test("audit survives restart, omits values and purges old events", async t => {
  const dir = await mkdtemp(join(tmpdir(), "private-audit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let now = Date.now();
  const initial = openState(dir, () => now);
  const b = createBroker(config, async () => true, () => now, initial.audit);
  const request = b.agent(ask);
  b.owner(permit(request.id,[{ key: "authorization", value: data }]));
  await setImmediate();
  initial.close();
  const next = openState(dir, () => now);
  assert.deepEqual(next.recent().map(e => e.event), ["succeeded","approved-once","requested"]);
  clean(next.recent());
  now += 31 * 86400000;
  next.audit("started");
  assert.equal(next.recent().length,1);
  next.close();
});
