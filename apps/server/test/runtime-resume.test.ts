// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, vi } from "vitest";
import { readFileSync, readdirSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CodingError, CodingSessions, DEFAULT_AGENTS, planSessionChoice } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { ResetQueue } from "../src/runtime-resume.js";
import { get, post, startApp } from "./helpers.js";
import { silentLogger } from "../src/log.js";

test("fake ACP handover and one explicitly scheduled restart",async()=>{
  const base=realpathSync(mkdtempSync(join(tmpdir(),"switch-")));
  const cwd=realpathSync(mkdtempSync(join(tmpdir(),"repo-")));
  const file=fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs",import.meta.url));
  const setup=()=>{
    const coding=new CodingSessions({roots:[cwd],agents:()=>DEFAULT_AGENTS.slice(0,2).map(agent=>({...agent,command:process.execPath,args:[file]})),
      connect:(a,dir,roots,permissions)=>spawnAgent(a,{cwd:dir,allowedRoots:roots,permissions})});
    coding.profile=agent=>agent;
    return coding;
  };
  const id="11111111-2222-4333-8444-555555555555";
  expect(planSessionChoice("x@medium",false)).toMatchObject({model:"x",thinking:"medium"});
  const first=setup(),second=setup();
  const run=async(session:string,prompt:string)=>{
    first.prompt(session,prompt);
    await expect.poll(()=>first.get(session)?.state).toBe("idle");
    return (await first.events(session,0)).events;
  };
  const queue=new ResetQueue(first,base);
  try{
    const a=await first.create({agentId:"claude",cwd});
    const history=await run(a.id,"Keep my opening line");
    const b=await first.create({agentId:"codex",cwd,handoffFrom:a.id});
    const middle=await run(b.id,"Keep my second line");
    expect((await first.create({agentId:"codex",cwd,handoffFrom:b.id})).id).toBe(b.id);
    expect(middle.slice(0,history.length)).toEqual(history);
    const c=await first.create({agentId:"claude",account:id,cwd,handoffFrom:b.id});
    const at=Date.now()+60000;
    const final=await run(c.id,"fake-limit:"+new Date(at).toISOString());
    expect(final.slice(0,middle.length)).toEqual(middle);
    expect(first.get(c.id)?.limit?.reset).toBe(at);
    const continued=await first.create({agentId:"codex",cwd,handoffFrom:c.id});
    const recovered=await run(continued.id,"Please continue");
    expect(recovered.slice(0,final.length)).toEqual(final);
    expect(continued.agentId).toBe("codex");
    expect(first.get(continued.id)?.limit).toBeUndefined();
    await queue.schedule(c.id);
    queue.stop(c.id);
    expect(queue.list()).toEqual([]);
    await queue.schedule(c.id);
    queue.dispose();
    first.closeAll();
    const restarted=new ResetQueue(second,base);
    expect(await restarted.run(at-1)).toBeUndefined();
    const resumed=await restarted.run(at+1);
    expect(second.get(resumed!)?.account).toBe(id);
    expect((await second.events(resumed!,0)).events.slice(0,final.length)).toEqual(final);
    await expect.poll(()=>second.get(resumed!)?.state).toBe("idle");
    expect(await restarted.run(at+2)).toBeUndefined();
    expect(second.list()).toHaveLength(1);
    restarted.dispose();
  }finally{queue.dispose();first.closeAll();second.closeAll();for(const dir of [base,cwd])rmSync(dir,{recursive:true});}
},15000);

function waiting(ids: string[], firstMs = 1000) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "reset-home-")));
  const root = join(home, ".based-agent-accounts"), cwd = join(home, "project");
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(cwd);
  const agentId = "claude";
  const jobs = ids.map((id, i) => ({ id, agentId, cwd, at: Date.now() + firstMs + i * 1000, count: 0, events: [] }));
  writeFileSync(join(root, "resume.json"), JSON.stringify(jobs), { mode: 0o600 });
  const session = {
    id: "new", agentId, agentName: "Fake", cwd, state: "idle" as const, mode: "askEdits" as const,
    acpSessionId: undefined, modes: [], agentMode: undefined, commands: [], createdAt: Date.now(),
    eventCount: 0, error: undefined, handoffFrom: undefined, sandboxed: false,
  };
  const make = () => {
    const coding = new CodingSessions({
      roots: [cwd], agents: () => DEFAULT_AGENTS, connect: async () => { throw Error("Unexpected agent launch"); },
    });
    const create = vi.spyOn(coding, "create").mockResolvedValue(session);
    const prompt = vi.spyOn(coding, "prompt").mockImplementation(() => {});
    const close = vi.spyOn(coding, "close").mockImplementation(() => {});
    return { coding, create, prompt, close };
  };
  return { root, home, session, make, cleanup: () => rmSync(home, { recursive: true }) };
}

test("closing and reopening the server in one process dispatches a reservation once", async () => {
  const { home, make, cleanup } = waiting(["one"]);
  const first = make(), second = make();
  const open = (coding: CodingSessions) => startApp({
    coding, codingHost: { home, env: { HOME: home }, approvedEnv: {} },
    scheduleEvery: false, compactEvery: false, mail: false, caldav: false, web: false, ptySpawn: null,
  });
  try {
    await (await open(first.coding)).close();
    const restarted = await open(second.coding);
    try {
      await expect.poll(() => second.prompt.mock.calls.length, { timeout: 3000 }).toBe(1);
      expect(first.create).not.toHaveBeenCalled();
      expect((await get(restarted.url + "/coding/resets")).body).toEqual([]);
    } finally { await restarted.close(); }
  } finally { cleanup(); }
});

test.each(["stop", "shutdown"])("%s during a recovering session prevents a late prompt", async action => {
  const { make, root, cleanup } = waiting(["one"]);
  const { coding, create, prompt, close } = make();
  const queue = new ResetQueue(coding, root);
  try {
    const pending = queue.run(Date.now() + 2000);
    expect(create).toHaveBeenCalledOnce();
    const duplicate = queue.run(Date.now() + 2000);
    if (action === "stop") queue.stop("one");
    else queue.dispose();
    await Promise.all([pending, duplicate]);
    expect(create).toHaveBeenCalledOnce();
    expect(prompt).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledWith("new");
    queue.dispose();
    const restarted = new ResetQueue(make().coding, root);
    try { expect(restarted.list()).toHaveLength(action === "stop" ? 0 : 1); }
    finally { restarted.dispose(); }
  } finally { queue.dispose(); cleanup(); }
});

test("one refused recovery never cancels a later timer or repeats the first prompt", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const { make, root, cleanup } = waiting(["one", "two"]);
  const { coding, create, prompt } = make();
  create.mockRejectedValueOnce(Error("Account disconnected"));
  const warn = vi.fn();
  const queue = new ResetQueue(coding, root, warn);
  try {
    await vi.advanceTimersByTimeAsync(3000);
    expect(warn).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledTimes(2);
    expect(prompt).toHaveBeenCalledOnce();
    expect(queue.list()).toMatchObject([{ id: "one", failed: true }]);
    queue.dispose();
    const restarted = new ResetQueue(coding, root);
    try {
      await vi.advanceTimersByTimeAsync(60_000);
      expect(create).toHaveBeenCalledTimes(2);
      restarted.retry("one");
      expect(() => restarted.retry("one")).toThrow("No failed reset");
      await vi.advanceTimersByTimeAsync(100);
      expect(prompt).toHaveBeenCalledTimes(2);
      expect(restarted.list()).toEqual([]);
    } finally { restarted.dispose(); }
  } finally { queue.dispose(); vi.useRealTimers(); cleanup(); }
});

test.each(["{private", "null", "[{}]", '{"jobs":[]}'])("an unreadable resume.json is preserved and the server stays available (%#)", async raw => {
  const { home, make, root, cleanup } = waiting([]);
  writeFileSync(join(root, "resume.json"), raw);
  const warning = vi.fn();
  const app = await startApp({
    coding: make().coding, codingHost: { home, env: { HOME: home }, approvedEnv: {} },
    scheduleEvery: false, mail: false, caldav: false, web: false, log: { ...silentLogger, warning },
  });
  try {
    expect((await get(app.url + "/health")).status).toBe(200);
    expect((await get(app.url + "/coding/resets")).body).toEqual([]);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining("resume.json"));
    expect(JSON.stringify(warning.mock.calls)).not.toContain("private");
    const backup = readdirSync(root).find(f => f.startsWith("resume.json.unreadable-"));
    expect(readFileSync(join(root, backup!), "utf8")).toBe(raw);
    expect((await post(app.url + "/coding/resets/none", { action: "retry" })).status).toBe(409);
  } finally { await app.close(); cleanup(); }
});

test("the owner sees a failed launch and can retry it once without exposing the transcript", async () => {
  const { home, make, session, cleanup } = waiting(["one"], 0);
  const { coding, create, prompt } = make();
  create.mockResolvedValueOnce({ ...session, state: "failed", error: "Private details" });
  const warning = vi.fn();
  const app = await startApp({
    coding, codingHost: { home, env: { HOME: home }, approvedEnv: {} }, log: { ...silentLogger, warning },
    scheduleEvery: false, mail: false, caldav: false, web: false,
  });
  const url = app.url + "/coding/resets";
  try {
    await expect.poll(async () => (await get(url)).body).toEqual([{ agentId: "claude", at: expect.any(Number), id: "one", failed: true }]);
    expect(prompt).not.toHaveBeenCalled();
    expect(JSON.stringify(warning.mock.calls)).not.toContain("Private details");
    expect((await post(url + "/one", { action: "retry" }, {})).status).toBeGreaterThanOrEqual(401);
    expect((await post(url + "/one", { action: "retry" })).status).toBe(200);
    await expect.poll(() => prompt.mock.calls.length).toBe(1);
    expect((await get(url)).body).toEqual([]);
  } finally { await app.close(); cleanup(); }
});

test.each(["success", "failed", "refused", "stopped"])("a due reset waits for the manual handoff (%s)", async outcome => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const { root, make, session, cleanup } = waiting(["one"]);
  const { coding, create, prompt, close } = make();
  const queue = new ResetQueue(coding, root);
  try {
    let finish!: () => void;
    const starting = new Promise<void>(resolve => { finish = resolve; });
    const handoff = queue.handoff("one", async () => {
      await starting;
      if (outcome === "refused") throw new CodingError("Refused", 403);
      return { ...session, id: "manual", state: outcome === "failed" ? "failed" : "idle" };
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(create).not.toHaveBeenCalled();
    expect(queue.list()).toHaveLength(1);
    expect(() => queue.prompt("one", "Continue")).toThrow("already continuing");
    if (outcome === "stopped") queue.stop("one");
    finish();
    if (outcome === "refused" || outcome === "stopped") {
      await expect(handoff).rejects.toThrow(outcome === "refused" ? "Refused" : "stopped");
    } else {
      const view = await handoff;
      if (view.state === "idle") queue.prompt(view.id, "Continue");
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queue.list()).toEqual([]);
    if (outcome === "stopped") {
      expect(close).toHaveBeenCalledWith("manual");
      expect(prompt).not.toHaveBeenCalled();
    } else {
      expect(prompt).toHaveBeenCalledOnce();
      expect(prompt.mock.calls[0]?.[0]).toBe(outcome === "success" ? "manual" : "new");
    }
  } finally { queue.dispose(); vi.useRealTimers(); cleanup(); }
});

test("an already starting reset rejects both competing manual paths before launch", async () => {
  const { root, make, session, cleanup } = waiting(["one"], 60_000);
  const { coding, create, prompt } = make();
  const queue = new ResetQueue(coding, root);
  try {
    const running = queue.run(Date.now() + 120_000);
    const launch = vi.fn(async () => session);
    const handoff = queue.handoff("one", launch);
    expect(() => queue.prompt("one", "Continue")).toThrow("already continuing");
    await expect(handoff).rejects.toMatchObject({ status: 409 });
    await running;
    expect(launch).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledOnce();
    expect(prompt).toHaveBeenCalledOnce();
    expect(queue.list()).toEqual([]);
  } finally { queue.dispose(); cleanup(); }
});

test("a rejected manual prompt keeps the original reset reservation", () => {
  const { root, make, cleanup } = waiting(["one"]);
  const { coding, prompt } = make();
  const queue = new ResetQueue(coding, root);
  try {
    const before = queue.list();
    prompt.mockImplementationOnce(() => { throw new CodingError("Not idle", 409); });
    expect(() => queue.prompt("one", "Continue")).toThrow("Not idle");
    expect(queue.list()).toEqual(before);
    queue.prompt("one", "Continue");
    expect(queue.list()).toEqual([]);
  } finally { queue.dispose(); cleanup(); }
});

test("a restarted reservation asks the same account for its reported model and thinking level", async () => {
  const { make, root, session, cleanup } = waiting([]);
  const first = make(), next = make();
  const choice = { account: "11111111-2222-4333-8444-555555555555", model: "test-model", thinking: "medium" };
  const at = Date.now() + 60_000;
  vi.spyOn(first.coding, "events").mockResolvedValue({
    events: [], next: 0, state: "idle", session: { ...session, ...choice, limit: { message: "Usage limit", reset: at } },
  });
  const queue = new ResetQueue(first.coding, root);
  try {
    await queue.schedule(session.id);
    queue.dispose();
    const restarted = new ResetQueue(next.coding, root);
    try {
      await restarted.run(at);
      expect(next.create).toHaveBeenCalledWith(expect.objectContaining({ ...choice, mode: "askEdits" }));
      expect(next.prompt).toHaveBeenCalledOnce();
    } finally { restarted.dispose(); }
  } finally { queue.dispose(); cleanup(); }
});
