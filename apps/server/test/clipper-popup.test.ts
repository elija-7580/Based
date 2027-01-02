// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Popup des Web-Clippers (apps/clipper) mit nachgebildetem Browser: Reihenfolge von Antworten und Berechtigungen, die sich
// im echten Chromium nicht steuern lassen. Den Ablauf dort prüft apps/web/e2e/clipper.spec.ts.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const { JSDOM } = createRequire(new URL("../../web/package.json", import.meta.url))("jsdom");
const HTML = readFileSync(new URL("../../clipper/src/popup.html", import.meta.url), "utf8");
const A = "https://a.example.com", B = "https://b.example.com";
const TOKEN = "bdm_invented-first-token", NEXT = "bdm_invented-second-token";
const ID = { a: "AAAAAAAA-0000-4000-8000-000000000001", b: "BBBBBBBB-0000-4000-8000-000000000002" };
const connected = { server: A, token: TOKEN, allowed: ["inbox", "page"], target: { kind: "page" } };

interface Call { url: string; method: string }
interface Setup { local?: object; session?: object; waiting?: object[]; granted?: string[]; ask?: () => Promise<boolean>; answer?: (call: Call) => Promise<unknown> | unknown }

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const reply = (call: Call, page: string) => call.method === "tools/list"
  ? { tools: ["capture_idea", "append_markdown", "list_pages", "search", "create_page"].map((name) => ({ name })) }
  : { content: [{ text: page }] };

async function open({ local = {}, session = {}, waiting = [], granted = [], ask = async () => true, answer = (c) => reply(c, "") }: Setup) {
  const { window } = new JSDOM(HTML, { url: "https://extension.test/src/popup.html" });
  const area = (data: Record<string, unknown>) => ({
    data, get: async () => ({ ...data }), set: async (v: object) => { Object.assign(data, v); }, remove: async (k: string) => { delete data[k]; },
  });
  const areas = { local: area({ ...local }), session: area({ ...session }) };
  const permissions = new Set(granted), sent: { type: string; id?: string }[] = [];
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("Option", window.Option);
  vi.stubGlobal("browser", undefined);
  vi.stubGlobal("chrome", {
    storage: areas,
    permissions: {
      contains: async ({ origins }: { origins: string[] }) => permissions.has(origins[0]!),
      request: async ({ origins }: { origins: string[] }) => {
        const allowed = await ask();
        if (allowed) permissions.add(origins[0]!);
        return allowed;
      },
      remove: async ({ origins }: { origins: string[] }) => permissions.delete(origins[0]!),
    },
    tabs: { query: async () => [{ id: 1 }] },
    runtime: { sendMessage: async (m: { type: string }) => {
      sent.push(m);
      if (m.type === "waiting") return waiting;
      return m.type === "read" ? { title: "Page", url: "https://example.com/", markdown: "Text", cut: false, kind: "page", kinds: ["page"] } : {};
    } },
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { method } = JSON.parse(String(init.body)) as { method: string };
    return new Response(JSON.stringify({ result: await answer({ url, method }) }));
  });
  // @ts-expect-error – die Erweiterung ist reines JavaScript ohne Typen
  const ready = import("../../clipper/src/popup.js") as Promise<unknown>;
  const el = (id: string) => window.document.getElementById(id);
  const connect = (server: string, token: string) => {
    el("settings").click();
    el("server").value = server;
    el("token").value = token;
    el("connect").dispatchEvent(new window.Event("submit", { cancelable: true }));
  };
  return { ready, el, connect, sent, permissions, areas };
}

describe("Web-Clipper: Popup", () => {
  it("drops a late list of the server it has left", async () => {
    let late!: () => void;
    const first = new Promise<void>((r) => { late = r; });
    const popup = await open({ local: connected, granted: [`${A}/*`], answer: async (c) => {
      if (c.url.startsWith(A)) { await first; return reply(c, `- From A (id: ${ID.a})`); }
      return reply(c, `- From B (id: ${ID.b})`);
    } });
    await vi.waitFor(() => expect(popup.el("clip").hidden).toBe(false));
    popup.connect(B, NEXT);
    await vi.waitFor(() => expect(popup.areas.local.data.server).toBe(B));
    popup.el("kind").value = "page";
    const options = () => Array.from(popup.el("target").options as ArrayLike<{ value: string }>, (o) => o.value);
    popup.el("kind").dispatchEvent(new (popup.el("kind").ownerDocument.defaultView.Event)("change"));
    await vi.waitFor(() => expect(options()).toEqual([ID.b]));
    late();
    await popup.ready;
    await new Promise((r) => setTimeout(r, 20));
    expect(options()).toEqual([ID.b]);
  });

  it("explains a waiting clip without a server and sends it only after a choice", async () => {
    const popup = await open({ local: connected, waiting: [{ id: "old", at: 1, clip: { title: "Old clip" }, target: { kind: "page", id: ID.a } }] });
    await popup.ready;
    expect(popup.el("clip").hidden).toBe(false);
    expect(popup.el("unsent").textContent).toContain("It isn’t known which server this clip was meant for. “Save to Inbox” sends it to a.example.com.");
    const buttons = Array.from(popup.el("unsent").querySelectorAll("button") as ArrayLike<{ textContent: string; click(): void }>);
    expect(buttons.map((b) => b.textContent)).toEqual(["Discard", "Save to Inbox"]);
    expect(popup.sent.filter((m) => m.type === "retry")).toEqual([]);
    buttons[1]!.click();
    expect(popup.sent.at(-1)).toMatchObject({ type: "retry", id: "old", toInbox: true, server: A });
  });

  it("forgets a refused token at once, and an unanswered one at the next opening", async () => {
    const refused = await open({ local: connected, granted: [`${A}/*`], ask: async () => false });
    await refused.ready;
    refused.connect(B, NEXT);
    await vi.waitFor(() => expect(refused.el("status").textContent).toContain("needs access to your server"));
    expect(refused.areas.session.data).toEqual({});
    expect(refused.areas.local.data).toEqual(connected);
    vi.resetModules();
    const unanswered = await open({ local: connected, granted: [`${A}/*`], ask: () => new Promise(() => undefined) });
    await unanswered.ready;
    unanswered.connect(B, NEXT);
    await vi.waitFor(() => expect(unanswered.areas.session.data).toEqual({ draft: { server: B, token: NEXT } }));
    expect(unanswered.areas.local.data).toEqual(connected);
    vi.resetModules();
    const reopened = await open({ local: connected, session: unanswered.areas.session.data, granted: [`${A}/*`] });
    await reopened.ready;
    expect(reopened.areas.session.data).toEqual({});
    expect(reopened.areas.local.data).toEqual(connected);
    expect(reopened.el("clip").hidden).toBe(false);
  });

  it("gives back the access to a new server when resuming the connection fails", async () => {
    const draft = { server: B, token: NEXT };
    const fail = () => { throw new TypeError("Failed to fetch"); };
    const popup = await open({ local: connected, session: { draft }, granted: [`${A}/*`, `${B}/*`], answer: fail });
    await popup.ready;
    expect(popup.el("status").textContent).toContain("Can’t reach b.example.com");
    expect([...popup.permissions]).toEqual([`${A}/*`]);
    expect(popup.areas.session.data).toEqual({});
    expect(popup.areas.local.data).toEqual(connected);
    vi.resetModules();
    // Derselbe Host trägt noch die bisherige Verbindung: der Zugriff bleibt.
    const same = await open({ local: connected, session: { draft: { server: `${A}:8443`, token: NEXT } }, granted: [`${A}/*`], answer: fail });
    await same.ready;
    expect([...same.permissions]).toEqual([`${A}/*`]);
  });

  it("keeps the newer connection when a resumed one answers late", async () => {
    const C = "https://c.example.com";
    for (const outcome of ["answers", "fails"]) {
      let late!: () => void;
      const slow = new Promise<void>((r) => { late = r; });
      const popup = await open({ local: connected, session: { draft: { server: B, token: NEXT } }, granted: [`${A}/*`, `${B}/*`], answer: async (c) => {
        if (!c.url.startsWith(B)) return reply(c, "");
        await slow;
        if (outcome === "fails") throw new TypeError("Failed to fetch");
        return reply(c, "");
      } });
      await vi.waitFor(() => expect(popup.el("status").textContent).toBe("Connecting…"));
      popup.connect(C, "bdm_invented-third-token");
      await vi.waitFor(() => expect(popup.el("status").textContent).toBe("Connected."));
      late();
      await popup.ready;
      expect(popup.areas.local.data, outcome).toMatchObject({ server: C, token: "bdm_invented-third-token" });
      expect(popup.el("status").textContent, outcome).toBe("Connected.");
      expect([...popup.permissions], outcome).toEqual([`${C}/*`]);
      vi.resetModules();
    }
  });
});
