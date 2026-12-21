// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { id, publicAction, slots } from "./policy.mjs";
import { execute } from "./execute.mjs";

const uuid = z.string().uuid();
const actor = z.object({ agent: id }).strict();
const agentMessage = z.discriminatedUnion("op", [
  actor.extend({ op: z.literal("list") }),
  actor.extend({ op: z.literal("request"), action: id }),
  actor.extend({ op: z.literal("status"), id: uuid }),
]);
const decision = z.discriminatedUnion("op", [
  z.object({ op: z.literal("state") }).strict(),
  z.object({ op: z.literal("deny"), id: uuid }).strict(),
  z.object({ op: z.literal("revoke"), agent: id, action: id }).strict(),
  z.object({ op: z.literal("approve"), id: uuid, standing: z.boolean(),
    manual: z.array(z.object({ key: id, value: z.string().min(1).max(65536) }).strict()).max(17) }).strict(),
]);
function check(ok) { if (!ok) throw new Error("Unavailable."); }
const key = (agent, action) => agent + ":" + action;
const receipt = ({ id, action, status }) => ({ id, action, status });

export function createBroker(config, run = execute, now = Date.now) {
  const jobs = new Map(), grants = new Map();
  const actions = new Map(config.actions.map(a => [a.id, a]));
  const active = job => job.status === "pending" || job.status === "running";
  function sweep() {
    for (const job of jobs.values()) {
      if (job.status === "pending" && job.expires <= now()) job.status = "expired";
      if (!active(job) && job.expires + 600000 <= now()) jobs.delete(job.id);
    }
  }
  // Consume the request synchronously before any vault or transport I/O. Never queue values.
  function start(job, manual, standing) {
    check(![...jobs.values()].some(j => j.status === "running"));
    job.status = "running";
    const scope = key(job.agent, job.action);
    void (async () => {
      let ok = false;
      try { ok = await run(config, actions.get(job.action), manual) === true; }
      catch { /* Fail closed. Never forward even an exception message. */ }
      finally { manual.clear(); }
      job.status = ok ? "succeeded" : "failed";
      if (ok && standing) grants.set(scope, { agent: job.agent, action: job.action });
      if (!ok) grants.delete(scope);
    })();
  }
  function agent(body) {
    const msg = agentMessage.parse(body);
    sweep();
    if (msg.op === "list") {
      const recent = [...jobs.values()].reverse().filter(j => j.agent === msg.agent);
      return { actions: config.actions.filter(a => a.agents.includes(msg.agent)).map(a => {
        const last = recent.find(j => j.action === a.id);
        return { ...publicAction(a), ...(last ? { latest: receipt(last) } : {}) };
      }) };
    }
    if (msg.op === "status") {
      const job = jobs.get(msg.id);
      check(job && job.agent === msg.agent);
      return receipt(job);
    }
    const a = actions.get(msg.action);
    check(a?.agents.includes(msg.agent));
    const history = [...jobs.values()];
    const same = history.filter(j => j.action === a.id && j.agent === msg.agent);
    const existing = same.find(active);
    if (existing) return receipt(existing);
    check(history.length < 512 && history.filter(active).length < 64 &&
      same.filter(j => j.created > now() - 60000).length < 6);
    const job = { id: randomUUID(), action: a.id, agent: msg.agent, created: now(), expires: now() + 300000, status: "pending" };
    if (grants.has(key(job.agent, a.id))) start(job, new Map(), false);
    jobs.set(job.id, job);
    return receipt(job);
  }
  function owner(body) {
    const msg = decision.parse(body);
    sweep();
    if (msg.op === "state") return {
      grants: [...grants.values()],
      jobs: [...jobs.values()].reverse().map(job => {
        const a = actions.get(job.action);
        return { ...job, title: a.title, destination: publicAction(a).destination,
          operation: a.kind === "ssh" ? a.user + " · " + a.command : a.method === "POST" ? a.encoding : "",
          standing: a.allowStanding, slots: slots(a).map(s => ({ key: s.key, label: s.label, from: s.source.from })) };
      }),
    };
    if (msg.op === "revoke") {
      check(grants.delete(key(msg.agent, msg.action)));
      return { ok: true };
    }
    const job = jobs.get(msg.id);
    check(job?.status === "pending");
    if (msg.op === "deny") job.status = "denied";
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
