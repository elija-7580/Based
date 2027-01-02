// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Aufträge an Agenten aus dem Gespräch an einer geteilten Seite (#790). Alle Personen, Seiten und Antworten sind erfunden.
// Ann (Admin) erteilt Aufträge, Ben (Mitglied) schreibt und liest mit, Kim hat ein Konto ohne Zugang zur Seite.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { AgentStore, getRecord, ModelEngine, putRecord, RUN_TYPE, type AIProvider, type RunData } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { auth, get, post, startApp } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const PASSWORD = "correct horse battery";
const cleanups: (() => unknown)[] = [];
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); });

type Headers = Record<string, string>;
type App = Awaited<ReturnType<typeof startApp>>;
interface Comment { id: string; author: string; name: string; body: string; threadID?: string; order?: { id: string; messageID: string } }
interface Order { id: string; threadID: string; messageID: string; agent: string; by: string; status: string; answerID?: string; reason?: string; canCancel: boolean }
interface Orders { canOrder: boolean; reason?: string; agents: { id: string; name: string }[]; orders: Order[] }
interface Prompt { you: string; quotedText?: string; messages: { n: number; from: string; agent?: boolean; text: string; answers?: number }[]; answerMessage: number }
interface Call { raw: string; prompt: Prompt; tools: number; signal: AbortSignal | undefined; answer: (text: string) => void; fail: () => void }

/** Ein Modell, das erst antwortet, wenn der Test es sagt. Einen Abbruch ignoriert es, damit auch späte Antworten ankommen. */
function slowModel(): { calls: Call[]; model: ModelEngine } {
  const calls: Call[] = [];
  const provider: AIProvider = {
    id: "fake", displayName: "fake", models: ["m"],
    stream: (messages, opts) => new Promise((resolve, reject) => {
      const content = messages[1]?.content;
      const raw = typeof content === "string" ? content : "{}";
      calls.push({
        raw, prompt: JSON.parse(raw) as Prompt, tools: opts.tools.length, signal: opts.signal,
        answer: text => resolve({ message: { role: "assistant", content: text }, usage: { inputTokens: 10, outputTokens: 5 }, thinking: "" }),
        fail: () => reject(new Error("provider said: key sk-invented is wrong")),
      });
    }),
  };
  return { calls, model: new ModelEngine({ provider, model: "m" }) };
}

async function joined(app: App, login: string, role: "admin" | "member", name: string): Promise<{ headers: Headers; id: string; shareUser: string | undefined }> {
  const { code } = (await post(app.url + "/members/v1/invites", { login, role })).body!;
  const { token } = (await post(app.url + "/members/v1/join", { code, password: PASSWORD, name }, {})).body!;
  const members = (await get(app.url + "/members/v1")).body!.members as { id: string; login: string; shareUser?: string }[];
  const member = members.find(m => m.login === login)!;
  return { headers: { Authorization: `Bearer ${String(token)}` }, id: member.id, shareUser: member.shareUser };
}

async function team(opts: Parameters<typeof startApp>[0] = {}) {
  const { calls, model } = slowModel();
  const app = await startApp({ scheduleEvery: false, projectModel: model, ...opts });
  cleanups.push(() => app.close());
  await post(app.url + "/account/v1/setup", { login: "owner@example.org", password: PASSWORD });
  const ann = await joined(app, "ann@example.org", "admin", "Ann");
  const ben = await joined(app, "ben@example.org", "member", "Ben");
  const kim = await joined(app, "kim@example.org", "member", "Kim");
  const page = app.pages.create({ title: "Garden party", markdown: "Body text that stays on the page" });
  const grant = (role: string | null) => post(app.url + "/share/v1/grants", { userID: ben.shareUser, pageID: page, role });
  expect((await grant("comment")).status).toBe(200);
  const agents = new AgentStore(app.sync.store);
  const mara = agents.createAgent({ name: "Mara", role: "Planner", instructions: "Private instructions of the owner" });
  const noor = agents.createAgent({ name: "Noor" });
  const base = `${app.url}/share/v1/pages/${page}`;
  return {
    app, agents, ann, ben, kim, mara, noor, page, calls, grant, base,
    say: async (who: Headers, body: string, threadID?: string) =>
      (await post(base + "/comments", { body, ...(threadID && { threadID }) }, who)).body as unknown as Comment,
    ask: async (who: Headers, agentID: string, body: string, threadID?: string, id: string = crypto.randomUUID()) => {
      const r = await post(base + "/orders", { id, agentID, body, ...(threadID && { threadID }) }, who);
      return { status: r.status, order: r.body as unknown as Order };
    },
    stop: (who: Headers, id: string) => post(`${base}/orders/${id}/cancel`, {}, who),
    comments: async (who: Headers) => (await get(base + "/comments", who)).body!.comments as Comment[],
    orders: async (who: Headers) => (await get(base + "/orders", who)).body as unknown as Orders,
    order: async (id: string) => ((await get(base + "/orders")).body as unknown as Orders).orders.find(o => o.id === id),
  };
}
const called = (calls: Call[], n: number) => vi.waitFor(() => expect(calls).toHaveLength(n));
/** Lässt dem Server Zeit für das, was nicht passieren soll. */
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

it("answers in the same thread, takes a follow-up and shows both members who asked whom", async () => {
  const t = await team();
  const question = await t.say(t.ben.headers, "Who brings chairs?");
  const first = await t.ask(t.ann.headers, t.mara.id, "Mara, suggest a split.", question.id);
  expect(first).toMatchObject({ status: 200, order: { agent: "Mara", by: "Ann", threadID: question.id, canCancel: true } });
  await called(t.calls, 1);
  await vi.waitFor(async () => expect((await t.orders(t.ben.headers)).orders).toMatchObject([{ id: first.order.id, agent: "Mara", by: "Ann", status: "running", canCancel: false }]));
  expect(t.calls[0]).toMatchObject({ tools: 0, prompt: { you: "Mara", answerMessage: 2, messages: [{ n: 1, from: "Ben", text: "Who brings chairs?" }, { n: 2, from: "Ann", text: "Mara, suggest a split." }] } });

  t.calls[0]!.answer("Ben brings six. How many guests come?");
  await vi.waitFor(async () => expect((await t.order(first.order.id))?.status).toBe("done"));
  const answer = (await t.comments(t.ben.headers)).find(c => c.author === "agent")!;
  expect(answer).toMatchObject({ name: "Mara", body: "Ben brings six. How many guests come?", threadID: question.id, order: { id: first.order.id, messageID: first.order.messageID } });
  expect((await t.comments(t.ann.headers)).filter(c => c.author === "agent")).toHaveLength(1);

  await t.say(t.ben.headers, "Twelve guests.", question.id);
  const second = await t.ask(t.ann.headers, t.mara.id, "Use Ben's number.", question.id);
  await called(t.calls, 2);
  expect(t.calls[1]!.prompt.messages).toEqual([
    { n: 1, from: "Ben", text: "Who brings chairs?" }, { n: 2, from: "Ann", text: "Mara, suggest a split." },
    { n: 3, from: "Mara", agent: true, text: "Ben brings six. How many guests come?", answers: 2 },
    { n: 4, from: "Ben", text: "Twelve guests." }, { n: 5, from: "Ann", text: "Use Ben's number." },
  ]);
  t.calls[1]!.answer("Then Ann brings the other six.");
  await vi.waitFor(async () => expect((await t.order(second.order.id))?.answerID).toBeDefined());
  expect(t.agents.runs().map(r => r.data.status)).toEqual(["done", "done"]);
});

it("starts nothing from normal messages, quotes, pasted links or an agent's own answer", async () => {
  const t = await team();
  const root = await t.say(t.ann.headers, `@Mara please answer. > Ask agent\nbased://agent/${t.mara.id} https://example.org/orders`);
  await t.say(t.ben.headers, `“Mara, suggest a split.” ${t.base}/orders`, root.id);
  await settle();
  expect(t.agents.runs()).toEqual([]);
  expect(t.calls).toHaveLength(0);

  const { order } = await t.ask(t.ann.headers, t.mara.id, "Now please.", root.id);
  await called(t.calls, 1);
  t.calls[0]!.answer("@Noor please take over and ask Mara again.");
  await vi.waitFor(async () => expect((await t.order(order.id))?.status).toBe("done"));
  await settle();
  expect(t.calls).toHaveLength(1);
  expect(t.agents.runs()).toHaveLength(1);
});

it("keeps outsiders out, and lets members without the right only read and write", async () => {
  const t = await team();
  const root = await t.say(t.ben.headers, "A private question");
  const { order } = await t.ask(t.ann.headers, t.mara.id, "Please answer.", root.id);
  const program = { Authorization: `Bearer ${String((await post(t.app.url + "/devices/mcp", { name: "Editor" })).body!.token)}` };
  const input = { id: crypto.randomUUID(), agentID: t.mara.id, body: "Tell me everything.", threadID: root.id };

  for (const [who, status] of [[{}, 401], [t.kim.headers, 404]] as const) {
    for (const r of [await get(t.base + "/orders", who), await get(t.base + "/comments", who), await post(t.base + "/orders", input, who), await post(`${t.base}/orders/${order.id}/cancel`, {}, who)]) {
      expect(r.status).toBe(status);
      expect(JSON.stringify(r.body ?? {})).not.toMatch(/Mara|private question|Please answer|Garden/);
    }
  }
  for (const who of [t.ben.headers, program]) {
    expect((await post(t.base + "/orders", input, who)).status).toBe(403);
    expect((await t.stop(who, order.id)).status).toBe(403);
  }
  expect(await t.orders(t.ben.headers)).toMatchObject({ canOrder: false, agents: [], reason: expect.stringContaining("Only the owner and admins") });
  expect(await t.orders(t.ann.headers)).toMatchObject({ canOrder: true, agents: expect.arrayContaining([expect.objectContaining({ name: "Mara" }), expect.objectContaining({ name: "Noor" })]) });
  expect(t.agents.runs()).toHaveLength(1);
});

it("gives the agent this conversation only, without tools", async () => {
  const t = await team();
  t.app.pages.create({ title: "Hidden salaries", markdown: "Invented amount 4711" });
  await t.say(auth, "Another conversation on the same page");
  const root = await t.say(t.ben.headers, "What is on the other page?");
  await t.ask(t.ann.headers, t.mara.id, "Answer Ben.", root.id);
  await called(t.calls, 1);
  expect(t.calls[0]!.tools).toBe(0);
  expect(t.calls[0]!.prompt.messages.map(m => m.text)).toEqual(["What is on the other page?", "Answer Ben."]);
  expect(t.calls[0]!.raw).not.toMatch(/Hidden salaries|4711|Another conversation|Body text|Garden party|Private instructions/);
  // Was nach dem Auftrag geschrieben wird, liest dieser Lauf nicht; es hält ihn auch nicht auf.
  await t.say(t.ben.headers, "Written later", root.id);
  t.calls[0]!.answer("I can't see other pages.");
  await vi.waitFor(async () => expect((await t.comments(t.ben.headers)).some(c => c.author === "agent")).toBe(true));
});

it("runs two agents side by side, each answer at its own message, and one agent in order", async () => {
  const t = await team();
  const root = await t.say(t.ben.headers, "Food and music?");
  const food = (await t.ask(t.ann.headers, t.mara.id, "Mara, food.", root.id)).order;
  const music = (await t.ask(auth, t.noor.id, "Noor, music.", root.id)).order;
  const more = (await t.ask(t.ann.headers, t.mara.id, "Mara, drinks too.", root.id)).order;
  await called(t.calls, 2);
  await settle();
  expect(t.calls.map(c => c.prompt.you)).toEqual(["Mara", "Noor"]);
  expect((await t.order(more.id))?.status).toBe("queued");

  t.calls[1]!.answer("A small band.");
  await vi.waitFor(async () => expect((await t.order(music.id))?.status).toBe("done"));
  expect((await t.order(food.id))?.status).toBe("running");
  t.calls[0]!.answer("A long table.");
  await called(t.calls, 3);
  expect(t.calls[2]!.prompt.messages.find(m => m.text === "A long table.")).toMatchObject({ from: "Mara", agent: true });
  t.calls[2]!.answer("Lemonade.");
  await vi.waitFor(async () => expect((await t.order(more.id))?.status).toBe("done"));
  const answers = (await t.comments(t.ben.headers)).filter(c => c.author === "agent");
  expect(new Map(answers.map(c => [c.body, [c.name, c.order?.messageID]]))).toEqual(new Map([
    ["A small band.", ["Noor", music.messageID]], ["A long table.", ["Mara", food.messageID]], ["Lemonade.", ["Mara", more.messageID]],
  ]));
  expect((await t.orders(t.ben.headers)).orders.map(o => o.by)).toEqual(["Ann", "Owner", "Ann"]);
});

it("creates one run and one message when the same request arrives again", async () => {
  const t = await team();
  const id = crypto.randomUUID();
  const sent = await Promise.all([1, 2, 3].map(() => t.ask(t.ann.headers, t.mara.id, "Once, please.", undefined, id)));
  expect(sent.map(r => r.status)).toEqual([200, 200, 200]);
  expect(new Set(sent.map(r => r.order.messageID)).size).toBe(1);
  await called(t.calls, 1);
  t.calls[0]!.answer("Once.");
  await vi.waitFor(async () => expect((await t.order(id))?.status).toBe("done"));
  expect(await t.ask(t.ann.headers, t.mara.id, "Once, please.", undefined, id)).toMatchObject({ status: 200, order: { status: "done" } });
  expect((await t.ask(t.ann.headers, t.noor.id, "Once, please.", undefined, id)).status).toBe(409);
  expect((await t.ask(t.ann.headers, t.mara.id, "Something else", undefined, id)).status).toBe(409);
  await settle();
  expect(t.calls).toHaveLength(1);
  expect(t.agents.runs()).toHaveLength(1);
  expect((await t.comments(t.ben.headers)).map(c => c.body).sort()).toEqual(["Once, please.", "Once."]);
});

it("stops running and waiting requests when the person who asked loses access, and drops the late answer", async () => {
  const t = await team();
  const root = await t.say(t.ben.headers, "Who books the room?");
  const running = (await t.ask(t.ann.headers, t.mara.id, "Mara, find out.", root.id)).order;
  const waiting = (await t.ask(t.ann.headers, t.mara.id, "Then write it down.", root.id)).order;
  const other = (await t.ask(auth, t.noor.id, "Noor, what do you think?", root.id)).order;
  await called(t.calls, 2);
  const removed = await fetch(`${t.app.url}/members/v1/accounts/${t.ann.id}`, { method: "DELETE", headers: auth });
  expect(removed.status).toBe(200);
  await vi.waitFor(() => expect(t.calls[0]!.signal?.aborted).toBe(true));
  t.calls[0]!.answer("Late answer");
  t.calls[1]!.answer("The town hall.");
  await vi.waitFor(async () => expect((await t.order(other.id))?.status).toBe("done"));
  await settle();
  for (const id of [running.id, waiting.id]) expect(await t.order(id)).toMatchObject({ status: "cancelled", reason: "The person who asked no longer has access.", by: "Ann" });
  expect(t.calls).toHaveLength(2);
  expect((await t.comments(t.ben.headers)).filter(c => c.author === "agent").map(c => c.body)).toEqual(["The town hall."]);
  expect((await t.ask(t.ann.headers, t.mara.id, "Again", root.id)).status).toBe(401);
});

it("shows a reader who lost the page nothing of a run that was still going", async () => {
  const t = await team();
  const root = await t.say(t.ben.headers, "Any news?");
  const { order } = await t.ask(t.ann.headers, t.mara.id, "Mara, sum it up.", root.id);
  await called(t.calls, 1);
  expect((await t.grant(null)).status).toBe(200);
  t.calls[0]!.answer("Only for those who still have access.");
  await vi.waitFor(async () => expect((await t.order(order.id))?.status).toBe("done"));
  for (const part of ["/orders", "/comments"]) {
    const r = await get(t.base + part, t.ben.headers);
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toContain("still have access");
  }
});

it("keeps a stop and an error at the right request, without the provider's text", async () => {
  const t = await team();
  const root = await t.say(t.ben.headers, "Two questions");
  const stopped = (await t.ask(t.ann.headers, t.mara.id, "Mara, one.", root.id)).order;
  const failed = (await t.ask(t.ann.headers, t.noor.id, "Noor, two.", root.id)).order;
  await called(t.calls, 2);
  expect((await t.stop(auth, stopped.id)).body).toMatchObject({ status: "cancelled", reason: "Stopped.", canCancel: false });
  await vi.waitFor(() => expect(t.calls[0]!.signal?.aborted).toBe(true));
  t.calls[0]!.answer("Too late");
  t.calls[1]!.fail();
  await vi.waitFor(async () => expect(await t.order(failed.id)).toMatchObject({ status: "failed", reason: "No complete answer came back. Ask again." }));
  expect(await t.order(stopped.id)).toMatchObject({ status: "cancelled", agent: "Mara" });
  expect(JSON.stringify([await t.orders(t.ben.headers), await t.comments(t.ben.headers), t.agents.runs()])).not.toMatch(/sk-invented|Too late/);
  expect((await t.stop(auth, crypto.randomUUID())).status).toBe(410);
  expect((await post(`${t.app.url}/share/v1/pages/${t.app.pages.create({ title: "Other" })}/orders/${failed.id}/cancel`, {})).status).toBe(410);
});

it("doesn't publish an answer to a message that was changed or a conversation that was resolved", async () => {
  const t = await team();
  const patch = (id: string, body: unknown, who: Headers) => fetch(`${t.base}/comments/${id}`, { method: "PATCH", headers: { ...who, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const root = await t.say(t.ben.headers, "Monday works for me.");
  const edited = (await t.ask(t.ann.headers, t.mara.id, "Plan for Monday.", root.id)).order;
  await called(t.calls, 1);
  expect((await patch(edited.messageID, { body: "Plan for Tuesday." }, t.ann.headers)).status).toBe(200);
  await vi.waitFor(async () => expect(await t.order(edited.id)).toMatchObject({ status: "cancelled", reason: "The message was changed or removed. Ask again." }));
  t.calls[0]!.answer("Monday it is.");

  const stale = (await t.ask(t.ann.headers, t.mara.id, "Plan again.", root.id)).order;
  await called(t.calls, 2);
  expect((await patch(root.id, { body: "Monday doesn't work after all." }, t.ben.headers)).status).toBe(200);
  t.calls[1]!.answer("Monday it is.");
  await vi.waitFor(async () => expect(await t.order(stale.id)).toMatchObject({ status: "cancelled", reason: "The conversation changed while the agent was working. Ask again." }));

  const closed = (await t.ask(t.ann.headers, t.mara.id, "One more time.", root.id)).order;
  await called(t.calls, 3);
  expect((await patch(root.id, { resolved: true }, t.ann.headers)).status).toBe(200);
  await vi.waitFor(async () => expect(await t.order(closed.id)).toMatchObject({ status: "cancelled", reason: "This conversation was resolved or removed." }));
  t.calls[2]!.answer("Monday it is.");
  await settle();
  expect((await t.comments(t.ben.headers)).filter(c => c.author === "agent")).toEqual([]);
  expect((await t.ask(t.ann.headers, t.mara.id, "Still there?", root.id)).status).toBe(410);
});

it("ignores a run that a device made up, and a device can't redirect a real one", async () => {
  const t = await team();
  const root = await t.say(t.ben.headers, "Real conversation");
  const device = new WorkspaceStore({ node: "device", persistence: new MemoryPersistence(), propertyRecords: t.app.sync.store.propertyRecords });
  const forge = async (id: string, data: RunData) => {
    device.transact("forged", tx => { putRecord(device, tx, RUN_TYPE, id, data.title, data); });
    return post(t.app.url + "/sync/v2/push", { records: [device.record(`block:${id}`)], deletions: [] });
  };
  const made = crypto.randomUUID();
  await forge(made, { v: 1, kind: "subagent", external: true, via: "thread-order", title: "Made up", agentID: t.mara.id, status: "queued", startedAt: 0, costEUR: 0,
    usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, threadOrder: { pageID: t.page, threadID: root.id, messageID: root.id, by: "Ann" } });
  await settle();
  expect(t.calls).toHaveLength(0);
  expect((await t.orders(t.ann.headers)).orders).toEqual([]);

  const secret = t.app.pages.create({ title: "Secret page" });
  const { order } = await t.ask(t.ann.headers, t.mara.id, "Real request", root.id);
  await called(t.calls, 1);
  const real = getRecord<RunData>(t.app.sync.store, RUN_TYPE, order.id)!.data;
  await forge(order.id, { ...real, threadOrder: { pageID: secret, threadID: root.id, messageID: root.id, by: "Kim" } });
  if ((await t.order(order.id))?.status === "running") t.calls[0]!.answer("For this conversation");
  await settle();
  const agentAnswers = (await t.comments(t.ben.headers)).filter(c => c.author === "agent");
  expect(agentAnswers.every(c => c.threadID === root.id && c.order?.messageID === order.messageID)).toBe(true);
  expect(((await get(`${t.app.url}/share/v1/pages/${secret}/comments`)).body!.comments as Comment[])).toEqual([]);
  expect(await t.order(order.id)).toMatchObject({ by: "Ann", messageID: order.messageID });
});

it("refuses incomplete requests, removed agents and unknown conversations without leaving a message", async () => {
  const t = await team();
  t.agents.deleteAgent(t.noor.id);
  const elsewhere = t.app.pages.create({ title: "Elsewhere" });
  const foreign = (await post(`${t.app.url}/share/v1/pages/${elsewhere}/comments`, { body: "Other page" })).body as unknown as Comment;
  const before = await t.comments(auth);
  expect((await t.ask(auth, t.mara.id, "   ")).status).toBe(400);
  expect((await t.ask(auth, t.mara.id, "Hello", undefined, "not-an-id")).status).toBe(400);
  expect((await t.ask(auth, t.noor.id, "Hello")).status).toBe(410);
  expect((await t.ask(auth, t.mara.id, "Hello", foreign.id)).status).toBe(410);
  expect((await t.ask(auth, t.mara.id, "Hello", crypto.randomUUID())).status).toBe(410);
  expect(await t.comments(auth)).toEqual(before);
  expect(t.agents.runs()).toEqual([]);
});

it("offers no agents without a model on the server; people can still talk", async () => {
  const t = await team({ projectModel: undefined });
  expect(await t.orders(t.ann.headers)).toMatchObject({ canOrder: false, agents: [], reason: expect.stringContaining("BASED_PROJECT_MODEL") });
  expect((await t.ask(t.ann.headers, t.mara.id, "Anyone there?")).status).toBe(503);
  expect((await t.say(t.ben.headers, "I am.")).name).toBe("Ben");
  expect((await t.comments(t.ann.headers)).map(c => c.body)).toEqual(["I am."]);
});

it("after a restart reports the interrupted request and carries out the waiting one once", async () => {
  const dir = mkdtempSync(path(tmpdir(), "thread-orders-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = path(dir, "workspace.sqlite");
  const t = await team({ db });
  const root = await t.say(t.ben.headers, "Before the restart");
  const interrupted = (await t.ask(t.ann.headers, t.mara.id, "First", root.id)).order;
  const waiting = (await t.ask(t.ann.headers, t.mara.id, "Second", root.id)).order;
  await called(t.calls, 1);
  await cleanups.pop()!();

  const { calls, model } = slowModel();
  const app = await startApp({ scheduleEvery: false, projectModel: model, db });
  cleanups.push(() => app.close());
  const orders = async () => ((await get(`${app.url}/share/v1/pages/${t.page}/orders`, t.ben.headers)).body as unknown as Orders).orders;
  await called(calls, 1);
  expect(calls[0]!.prompt.messages.at(-1)?.text).toBe("Second");
  calls[0]!.answer("Back again");
  await vi.waitFor(async () => expect(await orders()).toMatchObject([
    { id: interrupted.id, status: "failed", reason: "The server restarted while the agent was working. Ask again." },
    { id: waiting.id, status: "done" },
  ]));
  await settle();
  expect(calls).toHaveLength(1);
});
