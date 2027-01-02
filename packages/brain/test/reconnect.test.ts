// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import { CodexChatEngine, runTurn, SERVER_RESTARTED, waitForServer, type ChatEvent, type CodexChatBackend, type CodingSessionView, type StoredChatEvent } from "../src/index.js";

const down = () => Promise.reject(new TypeError("Failed to fetch"));
const http = (status: number) => Promise.reject(Object.assign(new Error("HTTP " + status), { status }));

function backend(polls: (() => Promise<{ events: StoredChatEvent[]; next: number; state: CodingSessionView["state"] }>)[], states: Record<string, CodingSessionView["state"]> = {}) {
  const closed: string[] = [];
  let made = 0;
  const view = (id: string): CodingSessionView => ({ id, agentId: "codex", agentName: "Codex", cwd: "/w", state: states[id] ?? "idle", acpSessionId: id, mode: "askEdits", modes: [], createdAt: 0, eventCount: 0, error: undefined, handoffFrom: undefined }) as unknown as CodingSessionView;
  const b: CodexChatBackend = {
    chatgpt: async () => ({ ready: true, installed: true, version: "1", login: "chatgpt", summary: "", fix: undefined, agent: "codex", cwd: "/w" }),
    create: async () => view("s" + ++made),
    session: async (id) => view(id),
    prompt: async () => undefined,
    events: () => polls.shift()!(),
    inbox: (_v, _w, signal) => new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("aborted")), { once: true })),
    answer: async () => undefined, cancel: async () => undefined,
    close: async (id) => { closed.push(id); },
  };
  return { b, closed };
}

async function run(b: CodexChatBackend, extra: Partial<ConstructorParameters<typeof CodexChatEngine>[0]> = {}, signal = new AbortController().signal) {
  const events: ChatEvent[] = [];
  const engine = new CodexChatEngine({ backend: b, level: "auto", sessions: new Map(), key: "c", reconnect: { delays: [1] }, ...extra });
  for await (const e of runTurn(engine, { prompt: "hi" }, signal)) events.push(e);
  return events;
}

describe("Antwort bei einem Neustart des Servers", () => {
  const start: StoredChatEvent[] = [{ type: "textDelta", text: "Hel" }];
  const end: StoredChatEvent[] = [{ type: "text", text: "Hello" }, { type: "result", text: "Hello", isError: false }];

  it.each(["accepted", "other", "empty"])("checks an attachment receipt without repeating a lost upload (%s)", async status => {
    const user: StoredChatEvent = { type: "userMessage", text: status === "accepted" ? "view" : "another request", at: 123 };
    const { b } = backend([
      async () => ({ events: status === "empty" ? [] : [user], next: 9, state: "running" }),
      async () => ({ events: [user, ...end], next: 11, state: "idle" }),
    ]);
    const session = b.session;
    b.session = async id => ({ ...await session(id), eventCount: 8 });
    b.events = vi.fn(b.events);
    b.promptImages = vi.fn(down);
    const engine = new CodexChatEngine({ backend: b, level: "auto", sessions: new Map([["c\nauto", "s1"]]), key: "c" });
    const events: ChatEvent[] = [];
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgQIAK4vQpgAAAABJRU5ErkJggg==";
    for await (const event of runTurn(engine, { prompt: "view", images: [{ mimeType: "image/png", data }] }, new AbortController().signal)) events.push(event);
    expect(b.promptImages).toHaveBeenCalledOnce();
    expect(b.events).toHaveBeenNthCalledWith(1, "s1", 8, 0, expect.anything(), true);
    expect(events.at(-1)).toMatchObject(status === "accepted" ? { type: "result", text: "Hello" } : { type: "failed" });
  });

  it("übersteht einen kurzen Ausfall und setzt an derselben Stelle fort", async () => {
    const waiting: boolean[] = [];
    const { b } = backend([async () => ({ events: start, next: 1, state: "running" }), down, () => http(502), async () => ({ events: end, next: 3, state: "idle" })]);
    const ev = await run(b, { onReconnect: (w) => waiting.push(w) });
    expect(ev.at(-1)).toMatchObject({ type: "result", text: "Hello" });
    expect(waiting).toEqual([true, false]);
  });

  describe("Kostengrundlage einer Programm-Sitzung", () => {
    const spent: StoredChatEvent = { type: "usage", inputTokens: 10, outputTokens: 2, costUSD: 0.01 };
    const answer = async () => ({ events: [spent, ...end], next: 3, state: "idle" as const });
    const program = { ready: true, installed: true, summary: "", fix: undefined, agent: "claude", cwd: "/w" };
    /** Der gemeldete Betrag bleibt in jedem Fall stehen, nur die Grundlage hängt am Nachweis. */
    const basisOf = (events: ChatEvent[]) => {
      const usage = events.find((e) => e.type === "usage");
      expect(usage).toMatchObject({ inputTokens: 10, outputTokens: 2, costUSD: 0.01 });
      return (usage as { costBasis?: string }).costBasis;
    };

    it.each([["chatgpt", "subscription"], ["apiKey", undefined], ["unknown", undefined]] as const)(
      "Codex mit der Anmeldung „%s“: %s", async (login, basis) => {
        const { b } = backend([answer]);
        const status = b.chatgpt;
        b.chatgpt = async () => ({ ...await status(), login });
        expect(basisOf(await run(b))).toBe(basis);
      });

    it("Codex mit ChatGPT-Anmeldung, deren Sitzungen auf diesem Server ein anderes Ziel nutzen: undefined", async () => {
      const { b } = backend([answer]);
      const status = b.chatgpt;
      b.chatgpt = async () => ({ ...await status(), login: "chatgpt", subscription: false });
      expect(basisOf(await run(b))).toBeUndefined();
    });

    it.each([
      ["mit belegtem Abo", { subscription: true }, "subscription"],
      // Bereit und angemeldet ist auch ein Konto, das nach Verbrauch abrechnet.
      ["ohne Nachweis", {}, undefined],
      ["mit verneintem Abo", { subscription: false }, undefined],
    ] as const)("Programm %s", async (_name, proof, basis) => {
      const plan = { name: "P", label: "P", status: async () => ({ ...program, ...proof }) };
      expect(basisOf(await run(backend([answer]).b, { plan }))).toBe(basis);
    });

    it.each([[{ subscription: true }, "subscription"], [{}, undefined]] as const)(
      "ein benanntes Konto zählt mit seinem eigenen Bericht, nicht mit dem des Standardkontos (%o)", async (proof, basis) => {
        const { b } = backend([answer]);
        b.accountStatus = async () => ({ ...program, ...proof });
        const plan = { name: "P", label: "P", status: async () => ({ ...program, ...(basis ? {} : { subscription: true }) }) };
        expect(basisOf(await run(b, { account: "work", plan }))).toBe(basis);
      });

    it("eine weitergeführte Sitzung behält den Stand ihres Starts, ein späterer Nachweis gilt nur für neue", async () => {
      const { b } = backend([answer, answer, answer, answer, answer]);
      const status = vi.fn(async () => ({ ...program, subscription: true }));
      const open = vi.fn(async () => program);
      const plan = (report: () => Promise<typeof program>) => ({ name: "P", label: "P", status: report });
      const proven = new Map<string, string>(), unproven = new Map<string, string>();
      for (let i = 0; i < 2; i++) expect(basisOf(await run(b, { sessions: proven, plan: plan(status) }))).toBe("subscription");
      expect(status).toHaveBeenCalledOnce();
      expect(basisOf(await run(b, { sessions: unproven, plan: plan(open) }))).toBeUndefined();
      expect(basisOf(await run(b, { sessions: unproven, plan: plan(status) }))).toBeUndefined();
      expect(status).toHaveBeenCalledOnce();
      // Ein anderer Chat beginnt eine neue Sitzung und fragt neu.
      expect(basisOf(await run(b, { sessions: unproven, key: "other", plan: plan(status) }))).toBe("subscription");
    });
  });

  it("sagt es, wenn der Server die Sitzung nicht mehr kennt oder sie beim Beenden schloss", async () => {
    const sessions = new Map<string, string>();
    const lost = await run(backend([down, () => http(404)]).b, { sessions });
    expect(lost.at(-1)).toMatchObject({ type: "failed", message: SERVER_RESTARTED });
    expect(sessions.size).toBe(0);
    const closed = await run(backend([async () => ({ events: [], next: 0, state: "closed" })]).b);
    expect(closed.at(-1)).toMatchObject({ type: "failed", message: SERVER_RESTARTED });
  });

  it("eine offene Freigabe hält den Turn nach dem Neustart nicht fest und ihre Karte verschwindet", async () => {
    const { b } = backend([() => new Promise((_, no) => setTimeout(() => no(Object.assign(new Error("gone"), { status: 404 })), 30))]);
    const idle = b.inbox;
    let first = true;
    const answered: string[] = [];
    b.answer = async (id) => { answered.push(id); };
    b.inbox = (v, w, signal) => {
      if (!first) return idle(v, w, signal);
      first = false;
      return Promise.resolve({ version: 1, items: [{ id: "i", sessionId: "s1", toolCallId: "t", title: "Write", kind: "edit", options: [], detail: "" }] as never });
    };
    let ended: AbortSignal | undefined;
    const ev = await run(b, { policy: { mode: "askEdits", approve: (_call, signal) => { ended = signal; return new Promise(() => undefined); } } });
    expect(ev.at(-1)).toMatchObject({ type: "failed", message: SERVER_RESTARTED });
    expect(ended?.aborted).toBe(true);
    expect(answered).toEqual([]);
  });

  it("schließt beim Aufräumen keine Sitzung, über die der Server gerade nichts sagt", async () => {
    const { b, closed } = backend([async () => ({ events: end, next: 2, state: "idle" })]);
    const known = b.session;
    b.session = (id) => id === "silent" ? down() : id === "gone" ? http(404) : known(id);
    const sessions = new Map([["a", "silent"], ["b", "gone"], ["d", "old"]]);
    await run(b, { sessions });
    await new Promise((r) => setTimeout(r, 5));
    expect(closed).toEqual(["gone", "old"]);
    expect([...sessions.values()]).toEqual(["silent", "s1"]);
  });

  it("Stop beendet auch das Warten", async () => {
    const stop = new AbortController();
    const { b } = backend(Array.from({ length: 50 }, () => down));
    const ev = await run(b, { reconnect: { delays: [10_000] }, onReconnect: (w) => { if (w) stop.abort(); } }, stop.signal);
    expect(ev.at(-1)).toMatchObject({ type: "failed", stopped: true });
  });

  it.each(["chatgpt", "events"] as const)("Stop beendet den Turn auch bei hängender Abfrage (%s)", async stage => {
    vi.useFakeTimers();
    try {
      const { b } = backend([]);
      const stop = new AbortController();
      const pending = vi.fn(() => new Promise<never>(() => {}));
      b[stage] = pending;
      const turn = run(b, {}, stop.signal);
      await vi.advanceTimersByTimeAsync(0);
      expect(pending).toHaveBeenCalledOnce();
      stop.abort();
      await vi.advanceTimersByTimeAsync(0);
      const events = await Promise.race([turn, Promise.resolve([])]);
      expect(events.at(-1)).toMatchObject({ type: "failed", stopped: true });
      expect(pending).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("gibt nach der Frist auf und wiederholt andere Fehler nicht", async () => {
    let asked = 0;
    await expect(waitForServer(() => { asked++; return http(500); }, { signal: new AbortController().signal, delays: [1] })).rejects.toThrow("HTTP 500");
    expect(asked).toBe(1);
    await expect(waitForServer(down, { signal: new AbortController().signal, delays: [2], giveUpMs: 5 })).rejects.toThrow("Failed to fetch");
  });

  it("beendet keine Sitzung, in der gerade geantwortet wird", async () => {
    const sessions = new Map([["a", "busy"], ["b", "old"]]);
    const { b, closed } = backend([async () => ({ events: end, next: 2, state: "idle" })], { busy: "running" });
    await run(b, { sessions });
    await new Promise((r) => setTimeout(r, 5));
    expect(closed).toEqual(["old"]);
    expect([...sessions.values()]).toEqual(["busy", "s1"]);
  });
});
