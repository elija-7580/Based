// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { id, publicAction, slots } from "./policy.mjs";
import { execute } from "./execute.mjs";

const uuid = z.string().uuid();
const scope = z.string().regex(/^(owner|(device|run):[a-zA-Z0-9_-]{1,64})$/).default("owner");
const actor = z.object({ agent: id, scope }).strict();
const agentMessage = z.discriminatedUnion("op", [
  actor.extend({ op: z.literal("list") }),
  actor.extend({ op: z.literal("request"), action: id }),
  actor.extend({ op: z.literal("status"), id: uuid }),
]);
const decision = z.discriminatedUnion("op", [
  z.object({ op: z.literal("state") }).strict(),
  z.object({ op: z.literal("deny"), id: uuid }).strict(),
  z.object({ op: z.literal("revoke"), agent: id, action: id, scope }).strict(),
  z.object({ op: z.literal("stop") }).strict(),
  z.object({ op: z.literal("approve"), id: uuid, standing: z.boolean(),
    manual: z.array(z.object({ key: id, value: z.string().min(1).max(65536) }).strict()).max(17) }).strict(),
]);
function check(ok) { if (!ok) throw new Error("Unavailable."); }
const key = ({ agent, action, scope }) => agent + ":" + action + ":" + scope;
const receipt = ({ id, action, status }) => ({ id, action, status });

export function createBroker(config, run = execute, now = Date.now, audit = () => {}) {
  let stopped = false, controller;
  const jobs = new Map(), grants = new Map();
  const actions = new Map(config.actions.map(a => [a.id, a]));
  const active = job => job.status === "pending" || job.status === "running";
  function sweep() {
    for (const [k,g] of grants) {
      if (g.expires <= now()) { grants.delete(k); audit("grant-expired",g); }
    }
    for (const job of jobs.values()) {
      if (job.status === "pending" && job.expires <= now()) { job.status = "expired"; audit("expired",job); }
      if (!active(job) && job.expires + 600000 <= now()) jobs.delete(job.id);
    }
  }
  // Consume the request synchronously before any vault or transport I/O. Never queue values.
  function start(job, manual, standing) {
    check(!stopped && !controller);
    const k = key(job), grant = grants.get(k);
    const action = actions.get(job.action);
    audit(grant ? "repeat" : standing ? "approved-with-repeats" : "approved-once", job);
    if (grant && --grant.remaining === 0) grants.delete(k);
    job.status = "running";
    controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      let ok = false;
      try { ok = await run(config, action, manual, {}, signal) === true; }
      catch { /* Never forward an exception message. */ }
      finally { manual.clear(); controller = undefined; }
      job.status = ok && !signal.aborted ? "succeeded" : "failed";
      if (job.status === "failed") grants.delete(k);
      try {
        audit(job.status,job);
        if (job.status === "succeeded" && standing && !stopped) {
          const g = { agent: job.agent, action: job.action, scope: job.scope, remaining: action.repeatLimit,
            expires: now() + action.grantMinutes * 60000 };
          audit("granted",g);
          grants.set(k,g);
        }
      } catch { stop(); }
    })();
  }
  function stop() {
    stopped = true;
    controller?.abort();
    grants.clear();
    for (const j of jobs.values()) if (j.status === "pending") j.status = "denied";
  }
  function agent(body) {
    const msg = agentMessage.parse(body);
    sweep();
    if (msg.op === "list") {
      if (stopped) return { actions: [] };
      const recent = [...jobs.values()].reverse().filter(j => j.agent === msg.agent && j.scope === msg.scope);
      return { actions: config.actions.filter(a => a.agents.includes(msg.agent)).map(a => {
        const last = recent.find(j => j.action === a.id);
        return { ...publicAction(a), ...(last ? { latest: receipt(last) } : {}) };
      }) };
    }
    if (msg.op === "status") {
      const job = jobs.get(msg.id);
      check(job && job.agent === msg.agent && job.scope === msg.scope);
      return receipt(job);
    }
    const a = actions.get(msg.action);
    check(!stopped && a?.agents.includes(msg.agent));
    const history = [...jobs.values()];
    const same = history.filter(j => j.action === a.id && j.agent === msg.agent);
    const existing = same.find(j => active(j) && j.scope === msg.scope);
    if (existing) return receipt(existing);
    check(history.length < 512 && history.filter(active).length < 64 &&
      same.filter(j => j.created > now() - 60000).length < 6);
    const job = { id: randomUUID(), scope: msg.scope, action: a.id, agent: msg.agent, created: now(), expires: now() + 300000, status: "pending" };
    audit("requested", job);
    if (grants.has(key(job))) start(job, new Map(), false);
    jobs.set(job.id, job);
    return receipt(job);
  }
  function owner(body) {
    const msg = decision.parse(body);
    if (msg.op === "stop") {
      stop();
      audit("emergency-stop");
      return { ok: true };
    }
    sweep();
    if (msg.op === "state") return {
      stopped,
      grants: [...grants.values()],
      jobs: [...jobs.values()].reverse().map(job => {
        const a = actions.get(job.action);
        return { ...job, title: a.title, destination: publicAction(a).destination,
          operation: a.kind === "ssh" ? a.user + " · " + a.command : a.method === "POST" ? a.encoding : "",
          standing: a.allowStanding, repeatLimit: a.repeatLimit, grantMinutes: a.grantMinutes, slots: slots(a).map(s => ({ key: s.key, label: s.label, from: s.source.from })) };
      }),
    };
    if (msg.op === "revoke") {
      check(grants.delete(key(msg)));
      audit("revoked", msg);
      return { ok: true };
    }
    const job = jobs.get(msg.id);
    check(job?.status === "pending");
    if (msg.op === "deny") { job.status = "denied"; audit("denied", job); }
    else {
      const a = actions.get(job.action);
      const expected = slots(a);
      const manual = new Map(msg.manual.map(s => [s.key, s.value]));
      check(manual.size === msg.manual.length && msg.manual.every(s => expected.some(f => f.key === s.key)));
      check(expected.every(s => s.source.from === "vault" || manual.has(s.key)));
      check(!msg.standing || (a.allowStanding && manual.size === 0));
      start(job, manual, msg.standing);
    }
    return receipt(job);
  }
  return { owner, agent };
}
