// BSD-223: Zustand der Coding-Ansicht gegen einen Fake-Server (fetch).
import { describe, expect, it, vi } from "vitest";
import { CodingModel } from "./model.js";

function fakeServer(routes: Record<string, (body: unknown) => { status?: number; json: unknown }>) {
  const calls: string[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const key = `${init?.method ?? "GET"} ${u.pathname}`;
    calls.push(key + u.search);
    const h = routes[key];
    if (!h) return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    const r = h(init?.body ? JSON.parse(String(init.body)) : undefined);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

const session = { id: "cs-1", agentId: "fake", agentName: "Fake", cwd: "/w", state: "idle", acpSessionId: "s1", mode: "askEdits", modes: [], createdAt: 0, eventCount: 0, error: undefined, handoffFrom: undefined };

describe("CodingModel", () => {
  it("lädt Agenten und Sitzungen, öffnet eine Sitzung, sendet und faltet Ereignisse", async () => {
    const { fetch, calls } = fakeServer({
      "GET /coding/agents": () => ({ json: { agents: [{ id: "fake", name: "Fake", icon: "", note: "" }] } }),
      "GET /coding/sessions": () => ({ json: { sessions: [session] } }),
      "GET /coding/inbox": () => ({ json: { version: 0, items: [] } }),
      "GET /coding/sessions/cs-1/events": () => ({ json: { events: [{ type: "userMessage", text: "hi" }, { type: "text", text: "yo" }, { type: "result", text: "yo", isError: false }], next: 3, state: "closed" } }),
      "POST /coding/sessions/cs-1/prompt": () => ({ status: 202, json: { ok: true } }),
    });
    const m = new CodingModel({ url: "http://s", token: "t", fetch }, 10);
    await m.start();
    expect(m.getState()).toMatchObject({ loading: false, error: undefined });
    expect(m.getState().agents.map((a) => a.id)).toEqual(["fake"]);
    m.select("cs-1");
    await vi.waitFor(() => expect(m.getState().items.map((i) => i.kind)).toEqual(["user", "assistant"]));
    expect(await m.send("again")).toBe(true);
    expect(calls).toContain("POST /coding/sessions/cs-1/prompt");
    m.stop();
  });

  it("langer Verlauf: ein neues Textstück lässt beendete Antworten dieselben Objekte sein, die laufende nicht", async () => {
    const events: unknown[] = [{ type: "userMessage", text: "one" }, { type: "text", text: "first" }, { type: "result", text: "first", isError: false }, { type: "userMessage", text: "two" }, { type: "textDelta", text: "se" }];
    const fetch = (async (url: string | URL | Request) => {
      const u = new URL(String(url)), since = Number(u.searchParams.get("since") ?? 0);
      if (u.pathname.endsWith("/events")) {
        if (since >= events.length) await new Promise((r) => setTimeout(r, 5));
        return new Response(JSON.stringify({ events: events.slice(since), next: events.length, state: "running" }));
      }
      return new Response(JSON.stringify(u.pathname.endsWith("/agents") ? { agents: [] } : u.pathname.endsWith("/sessions") ? { sessions: [session] } : { version: 0, items: [] }));
    }) as typeof globalThis.fetch;
    const m = new CodingModel({ url: "http://s", token: "t", fetch }, 10);
    await m.start();
    m.select("cs-1");
    const text = () => { const last = m.getState().items[3]; return last?.kind === "assistant" ? last.turn.parts.map((p) => p.text).join("") : ""; };
    await vi.waitFor(() => expect(text()).toBe("se"));
    const before = m.getState().items;
    events.push({ type: "textDelta", text: "cond" });
    await vi.waitFor(() => expect(text()).toBe("second"));
    const now = m.getState().items;
    expect(now.map((x, i) => x === before[i])).toEqual([true, true, true, false]);
    // Endet die Antwort, kommt ihr letzter Stand noch an.
    events.push({ type: "result", text: "second", isError: false }, { type: "userMessage", text: "three" });
    await vi.waitFor(() => expect(m.getState().items).toHaveLength(5));
    const done = m.getState().items[3];
    expect(done?.kind === "assistant" && done.turn.done).toBe(true);
    m.stop();
  });

  it("C02-7, C02-11: solange eine Ansicht offen ist, verbindet sie sich von selbst wieder und hält die Liste frisch", async () => {
    let up = false, sessions = [session];
    const { fetch } = fakeServer({
      "GET /coding/agents": () => up ? { json: { agents: [] } } : { status: 503, json: { error: "restarting" } },
      "GET /coding/sessions": () => up ? { json: { sessions } } : { status: 503, json: { error: "restarting" } },
      "GET /coding/inbox": () => ({ json: { version: 0, items: [] } }),
    });
    const m = new CodingModel({ url: "http://s", token: "t", fetch }, 10, 10);
    const leave = m.watch();
    await vi.waitFor(() => expect(m.getState().error).toBeTruthy());
    up = true;
    await vi.waitFor(() => expect(m.getState()).toMatchObject({ error: undefined, sessions: [{ id: "cs-1" }] }));
    sessions = [session, { ...session, id: "cs-2" }];
    await vi.waitFor(() => expect(m.getState().sessions).toHaveLength(2));
    leave();
    m.stop();
  });

  it("C02-8: eine Sitzung, die der Server nach einem Neustart nicht mehr kennt, verschwindet mit einer Erklärung", async () => {
    const { fetch } = fakeServer({
      "GET /coding/agents": () => ({ json: { agents: [] } }),
      "GET /coding/sessions": () => ({ json: { sessions: [session] } }),
      "GET /coding/inbox": () => ({ json: { version: 0, items: [] } }),
    });
    const m = new CodingModel({ url: "http://s", token: "t", fetch }, 10);
    await m.start();
    m.select("cs-1");
    await vi.waitFor(() => expect(m.getState().error).toContain("ended with the server"));
    expect(m.getState()).toMatchObject({ sessions: [], selected: undefined });
    m.stop();
  });

  it("C02-9: zweimal schnell geklickt legt eine Sitzung an, nicht zwei", async () => {
    const { fetch, calls } = fakeServer({ "POST /coding/sessions": () => ({ json: { session } }) });
    const m = new CodingModel({ url: "http://s", token: "t", fetch }, 10);
    const input = { agentId: "fake", cwd: "/w" } as never;
    await Promise.all([m.create(input), m.create(input)]);
    expect(calls.filter((c) => c === "POST /coding/sessions")).toHaveLength(1);
    expect(m.getState().creating).toBe(false);
    m.stop();
  });

  it("Server ohne Coding-Agenten: verständlicher Fehler statt Absturz", async () => {
    const { fetch } = fakeServer({});
    const m = new CodingModel({ url: "http://s", token: "t", fetch }, 10);
    await m.start();
    expect(m.getState().error).toMatch(/--coding-root/);
    expect(await m.send("x")).toBe(false);
  });
  it("BSD-408: ⇧Tab schnell hintereinander – eine ältere Antwort setzt den Modus nicht zurück", async () => {
    const modes = [{ id: "default", name: "Default" }, { id: "acceptEdits", name: "Accept edits" }, { id: "plan", name: "Plan" }];
    let serverMode = "default";
    const view = () => ({ ...session, state: "idle", modes, agentMode: serverMode });
    const later = <T,>(ms: number, v: () => T) => new Promise<T>((res) => setTimeout(() => res(v()), ms));
    const json = (v: unknown) => new Response(JSON.stringify(v));
    const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      const key = `${init?.method ?? "GET"} ${u.pathname}`;
      if (key === "GET /coding/agents") return json({ agents: [] });
      if (key === "GET /coding/sessions") return json({ sessions: [view()] });
      if (key === "GET /coding/inbox") return later(20, () => json({ version: 0, items: [] }));
      if (key === "GET /coding/sessions/cs-1/events") {
        const snap = view(); // Stand bei Anfrage, die Antwort kommt später (Long-Poll)
        return later(15, () => json({ events: [], next: 0, state: "idle", session: snap }));
      }
      if (key === "POST /coding/sessions/cs-1/agent-mode") {
        const mode = (JSON.parse(String(init!.body)) as { mode: string }).mode;
        serverMode = mode; // der Server übernimmt sofort, die Antwort auf die erste Anfrage kommt zuletzt
        const answer = view();
        return later(mode === "acceptEdits" ? 40 : 5, () => json(answer));
      }
      return new Response("{}", { status: 404 });
    }) as typeof globalThis.fetch;
    const m = new CodingModel({ url: "http://s", token: "t", fetch }, 5);
    await m.start();
    m.select("cs-1");
    const mode = () => m.getState().sessions.find((x) => x.id === "cs-1")?.agentMode;
    await vi.waitFor(() => expect(mode()).toBe("default"));
    const a = m.setAgentMode("acceptEdits");
    expect(mode()).toBe("acceptEdits");
    const b = m.setAgentMode("plan");
    expect(mode()).toBe("plan");
    await Promise.all([a, b]);
    // die langsame Antwort auf „acceptEdits“ und die Long-Polls dazwischen ändern nichts mehr
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 10));
      expect(mode()).toBe("plan");
    }
    m.stop();
  });

  // Rechte und Freigaben: Antworten kommen erst, wenn der Test sie freigibt.
  async function open(initial: Record<string, unknown> = {}) {
    const server = { ...session, modes: [{ id: "default", name: "Default" }, { id: "plan", name: "Plan" }], agentMode: "default", ...initial };
    const posts: { path: string; body: { mode?: string; optionId?: string | null }; reply: (json: unknown, status?: number) => void; fail: () => void }[] = [];
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    const items = [{ id: "ask-1", agent: "Fake", title: "Run", argument: "ls", options: [] }];
    const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (init?.method === "POST") return new Promise<Response>((res, rej) => { posts.push({ path, body: JSON.parse(String(init.body)), reply: (v, s) => res(json(v, s)), fail: () => rej(new TypeError("offline")) }); });
      if (path === "/coding/agents") return json({ agents: [] });
      if (path === "/coding/sessions") return json({ sessions: [{ ...server }] });
      await new Promise((r) => setTimeout(r, 3));
      return path === "/coding/inbox" ? json({ version: 1, items }) : json({ events: [], next: 0, state: "idle", session: { ...server } });
    }) as typeof globalThis.fetch;
    const m = new CodingModel({ url: "http://s", token: "t", fetch }, 3);
    await m.start();
    m.select("cs-1");
    await vi.waitFor(() => expect(m.getState().inbox).toHaveLength(1));
    return { m, server, posts, view: () => m.getState().sessions[0]! };
  }
  const settle = () => new Promise((r) => setTimeout(r, 25));

  it("eine Freigabe bleibt stehen, wenn die Antwort nicht ankam, und verschwindet, wenn sie erledigt ist", async () => {
    const { m, posts } = await open();
    let done = m.answer("ask-1", undefined);
    posts[0]!.fail();
    await done;
    expect(m.getState().inbox.map((i) => i.id)).toEqual(["ask-1"]);
    done = m.answer("ask-1", undefined);
    posts[1]!.reply({ error: "permission request not found (already answered?)" }, 404);
    await done;
    expect(m.getState().inbox).toEqual([]);
    m.stop();
  });

  it("Rechte, die ein anderes Gerät ändert, erscheinen hier", async () => {
    const { m, server, view } = await open({ mode: "free" });
    expect(view().mode).toBe("free");
    server.mode = "ask";
    await vi.waitFor(() => expect(view().mode).toBe("ask"));
    m.stop();
  });

  it("zwei Rechteänderungen gehen nacheinander hinaus, die letzte gilt", async () => {
    const { m, server, posts, view } = await open();
    const a = m.setMode("free");
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    const b = m.setMode("ask");
    await settle();
    expect(posts.map((p) => p.body.mode)).toEqual(["free"]);
    server.mode = "free";
    posts[0]!.reply({ ...server });
    await vi.waitFor(() => expect(posts.map((p) => p.body.mode)).toEqual(["free", "ask"]));
    expect(view().mode).toBe("askEdits"); // die überholte Antwort wird nicht gezeigt
    server.mode = "ask";
    posts[1]!.reply({ ...server });
    await Promise.all([a, b]);
    expect(view().mode).toBe("ask");
    m.stop();
  });

  it("die Antwort auf ⇧Tab überschreibt keine neueren Rechte; ein Fehler stellt den bestätigten Modus wieder her", async () => {
    const { m, server, posts, view } = await open({ mode: "free" });
    const a = m.setAgentMode("plan");
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    const old = { ...server, agentMode: "plan" };
    const b = m.setMode("ask");
    await vi.waitFor(() => expect(posts).toHaveLength(2));
    server.mode = "ask";
    posts[1]!.reply({ ...server });
    await b;
    server.agentMode = "plan";
    posts[0]!.reply(old);
    await a;
    expect(view()).toMatchObject({ mode: "ask", agentMode: "plan" });
    const c = m.setAgentMode("default");
    expect(view().agentMode).toBe("default");
    await vi.waitFor(() => expect(posts).toHaveLength(3));
    posts[2]!.fail();
    await c;
    expect(view().agentMode).toBe("plan");
    m.stop();
  });
});
