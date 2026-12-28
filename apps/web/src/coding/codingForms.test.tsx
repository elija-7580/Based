// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht der Coding-Ansicht (E2): Aufträge gehen dorthin, wo sie geschrieben wurden, und Meldungen stimmen.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CodingSessionView, HostView } from "@based/brain";
import { Changes } from "./Changes.js";
import { CodingScreen } from "./CodingScreen.js";
import { Composer } from "./Composer.js";
import { HostSession } from "./HostAgents.js";
import type { HostsModel } from "./hosts.js";
import type { CodingModel } from "./model.js";
import { splitCommand } from "./Programs.js";
import { TerminalView } from "./TerminalView.js";

const now = vi.hoisted(() => ({ conn: {} as Record<string, unknown>, model: undefined as unknown, focus: vi.fn() }));
vi.mock("./connection.js", () => ({ useCodingConnection: () => ({ local: { status: "off" }, pending: false, turnOnLocal: () => undefined, ...now.conn }), codingModelFor: () => now.model }));
vi.mock("@xterm/xterm", () => ({ Terminal: class {
  cols = 80; rows = 24; options = {}; focus = now.focus;
  loadAddon() {} open() {} write() {} dispose() {}
  onData() { return { dispose() {} }; } onResize() { return { dispose() {} }; }
} }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  sessionStorage.clear(); localStorage.clear(); now.conn = {};
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const show = (node: ReactNode) => act(async () => root.render(node));
const later = <T,>() => { let done!: (v: T) => void, fail!: (e: unknown) => void; const p = new Promise<T>((a, b) => { done = a; fail = b; }); return { p, done, fail }; };
const named = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button, [role=tab], [role=radio]")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === label);
const click = (label: string, nth = 0) => act(async () => named(label)[nth]!.click());
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const field = (label: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.trim().startsWith(label))!.control as HTMLTextAreaElement;
const session = (more = {}) => ({ id: "a", agentId: "fake", agentName: "Fake", cwd: "/w", state: "idle", mode: "askEdits", createdAt: 1, eventCount: 0, ...more }) as unknown as CodingSessionView;
type Reply = { status?: number; json: unknown } | Promise<{ status?: number; json: unknown }>;
/** Ein Server aus Antworten je Pfad. */
const server = (routes: Record<string, (body: Record<string, unknown>) => Reply>) => vi.fn(async (url: string, init?: RequestInit) => {
  const path = new URL(url).pathname.replace("/coding/", "");
  const r = await (routes[path]?.(init?.body ? JSON.parse(String(init.body)) : {}) ?? { status: 404, json: {} });
  return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
}) as unknown as typeof fetch;
const screen = (routes: Parameters<typeof server>[0], client: object = {}, state: object = {}) => {
  const s = { agents: [{ id: "claude", name: "Claude" }], sessions: [], selected: undefined, events: [], items: [], inbox: [], creating: false, loading: false, ...state };
  const model = { subscribe: () => () => undefined, getState: () => s, start: async () => true, watch: () => () => undefined, select: vi.fn(), refreshSessions: vi.fn(async () => undefined), create: vi.fn(async () => undefined), resumeWith: vi.fn(async () => undefined),
    client: { opts: { url: "http://a", token: "t", fetch: server(routes) }, ...client } };
  now.model = model;
  now.conn = { connection: { url: "http://a", token: "t" } };
  return model;
};

it("E2-030: ein Pfad mit Leerzeichen bleibt ein Programm", () => {
  expect(splitCommand("my-agent --acp")).toEqual(["my-agent", "--acp"]);
  expect(splitCommand('"/Users/me/My Agent/run" --name "A B" \'\'')).toEqual(["/Users/me/My Agent/run", "--name", "A B", ""]);
  expect(splitCommand("/Users/me/My\\ Agent/run --x")).toEqual(["/Users/me/My Agent/run", "--x"]);
  expect(splitCommand("C:\\bin\\agent.exe --x")).toEqual(["C:\\bin\\agent.exe", "--x"]);
  expect(splitCommand('"/Users/me/My Agent')).toBeUndefined();
});

it("E2-012: wer während des Sendens „Setup“ ansieht, schickt denselben Auftrag nicht noch einmal", async () => {
  const sent = later<boolean>(), send = vi.fn(() => sent.p);
  const model = { send, searchFiles: async () => [] } as unknown as CodingModel;
  const area = () => host.querySelector("textarea")!;
  await show(<Composer model={model} session={session()} />);
  await type(area(), "Fix it");
  await click("Send");
  await show(null);
  await show(<Composer model={model} session={session()} />);
  expect(area().value).toBe("Fix it");
  expect(named("Send")[0]!.disabled || named("Send")[0]!.getAttribute("aria-disabled") === "true").toBe(true);
  await click("Send");
  expect(send).toHaveBeenCalledOnce();
  await act(async () => sent.done(true));
  expect(area().value).toBe("");
});

it("E2-029: ein neues Bild setzt die Auswahl im Menü nicht zurück", async () => {
  vi.useFakeTimers();
  const model = { searchFiles: async () => [{ name: "a.ts", path: "a.ts" }, { name: "b.ts", path: "b.ts" }] } as unknown as CodingModel;
  await show(<Composer model={model} session={session()} />);
  const area = host.querySelector("textarea")!;
  await type(area, "@");
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  const picked = () => [...host.querySelectorAll("[role=option]")].findIndex((o) => o.getAttribute("aria-selected") === "true");
  await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  expect(picked()).toBe(1);
  await show(<Composer model={model} session={session({ eventCount: 5 })} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(picked()).toBe(1);
});

it("E2-014: das fertige Terminal nimmt einem Eingabefeld den Fokus nicht weg", async () => {
  vi.stubGlobal("WebSocket", class { static OPEN = 1; close() {} send() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const model = { client: { opts: { url: "http://a", token: "t" } } } as unknown as CodingModel;
  now.focus.mockClear();
  const input = document.body.appendChild(document.createElement("input"));
  input.focus();
  await show(<TerminalView model={model} sessionId="a" />);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(now.focus).not.toHaveBeenCalled();
  input.blur();
  await show(<TerminalView model={model} sessionId="b" />);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(now.focus).toHaveBeenCalledOnce();
});

it("E2-020: scheitert „Refresh changes“, ist der alte Stand kein Beleg für einen sauberen Ordner", async () => {
  const changes = vi.fn().mockResolvedValueOnce({ branch: "x", base: "0123456789abcdef", diff: "" }).mockRejectedValueOnce(new Error("offline"));
  await show(<Changes model={{ client: { changes } } as unknown as CodingModel} session={session({ state: "closed" })} />);
  expect(host.textContent).toContain("No changes to show.");
  expect(named("Remove clean worktree")).toHaveLength(1);
  await click("Refresh changes");
  expect(host.textContent).toContain("Could not refresh the changes.");
  expect(host.textContent).not.toContain("No changes to show.");
  expect(named("Remove clean worktree")).toHaveLength(0);
});

it("E2-015: ohne Kontenliste startet nichts unter dem Hauptkonto; ein Server ohne Konten startet", async () => {
  let accounts: { status?: number; json: unknown } = { status: 500, json: {} };
  const model = screen({ accounts: () => accounts });
  const start = () => host.querySelector<HTMLButtonElement>("[data-testid=coding-start]")!;
  const off = () => start().disabled || start().getAttribute("aria-disabled") === "true";
  await show(<CodingScreen />);
  await type(field("Folder on the server") as never, "/w");
  expect(host.textContent).toContain("Couldn’t load your accounts");
  expect(off()).toBe(true);
  accounts = { status: 404, json: {} };
  await click("Retry");
  expect(off()).toBe(false);
  await act(async () => start().click());
  expect(model.create).toHaveBeenCalledWith({ agent: "claude", cwd: "/w" });
});

it("E2-019: die Meldung zu einem Lauf bleibt, bis er selbst wieder dran ist; eine alte Liste zeigt Angehaltenes nicht", async () => {
  const run = (id: string) => ({ id, agentId: "agent-" + id, failed: true, at: 1 });
  let poll: Reply = { json: [run("A"), run("B")] };
  vi.useFakeTimers();
  screen({ resets: () => poll, "resets/A": () => ({ status: 500, json: {} }), "resets/B": () => ({ json: [run("A")] }) });
  await show(<CodingScreen />);
  await click("Try again", 0);
  expect(host.textContent).toContain("Could not resume this session.");
  const old = later<{ json: unknown }>();
  poll = old.p;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  await click("Stop", 1);
  expect(host.textContent).toContain("Could not resume this session.");
  await act(async () => old.done({ json: [run("A"), run("B")] }));
  expect(host.textContent).not.toContain("agent-B");
});

it("E2-028: nach „Check again“ steht kein altes Testergebnis neben dem neuen Stand", async () => {
  const doctor = vi.fn(async () => ({ tools: [], agents: [{ id: "claude", name: "Claude", state: "ready", summary: "Signed in" }] }));
  screen({}, { doctor, testAgent: async () => ({ message: "Not signed in" }) });
  await show(<CodingScreen />);
  await click("Setup");
  await click("Test");
  expect(host.textContent).toContain("Not signed in");
  await click("Check again");
  expect(host.textContent).not.toContain("Not signed in");
  expect(host.textContent).toContain("Signed in");
});

it("E2-007: fehlt der Zugang zum Server auf diesem Mac, wählt der Mensch den anderen", async () => {
  const retryLocal = vi.fn(), switchToSync = vi.fn();
  now.conn = { unreachable: true, retryLocal, switchToSync };
  await show(<CodingScreen />);
  expect(host.textContent).toContain("Couldn’t load the access to the local server on this Mac");
  await click("Retry");
  await click("Use the sync server");
  expect(retryLocal).toHaveBeenCalledOnce();
  expect(switchToSync).toHaveBeenCalledOnce();
});

it("E2-013: die Sitzung bietet einen nicht angekommenen Fortsetzungsauftrag wieder an", async () => {
  const model = screen({}, {}, { sessions: [session()], selected: "a", unsent: { id: "a", text: "Go on" } });
  await show(<CodingScreen />);
  await click("Continue the request");
  expect(model.resumeWith).toHaveBeenCalledWith("a", "Go on");
});

it("E2-003, E2-004: jeder Agent behält seinen Auftrag, und nur die verschickte Fassung geht weg", async () => {
  const sent = later<object>(), prompts: unknown[] = [];
  const agent = (n: string) => ({ id: n, name: n, folder: "/code/" + n, state: "ready" as const });
  const host = { id: "herdr", enabled: true, agents: [agent("A"), agent("B")], programs: [] } as unknown as HostView;
  const model = { act: (_: string, b: { action: string; agent: string; text?: string }) => {
    if (b.action !== "send") return Promise.resolve({ text: "" });
    prompts.push([b.agent, b.text]);
    return sent.p;
  } } as unknown as HostsModel;
  const open = (id: string) => show(<HostSession key={id} model={model} host={host} agent={id} client={undefined} onNavigate={undefined} />);
  const prompt = () => field("Message");
  await open("A");
  await type(prompt(), "For A");
  await open("B");
  expect(prompt().value).toBe("");
  await type(prompt(), "For B");
  await click("Send");
  await type(prompt(), "For B and more");
  await act(async () => sent.done({}));
  expect(prompts).toEqual([["B", "For B"]]);
  expect(prompt().value).toBe("For B and more");
  await open("A");
  expect(prompt().value).toBe("For A");
});
