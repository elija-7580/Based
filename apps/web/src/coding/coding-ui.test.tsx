// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Coding-Ansicht: ein anderer Server beginnt leer, „@“ hängt nur an, was zum Text passt, und das Terminal verliert keine Taste.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CodingSessionView, FileMatch } from "@based/brain";
import { CodingScreen, optionLabel, startOf } from "./CodingScreen.js";
import { Composer } from "./Composer.js";
import type { CodingModel } from "./model.js";
import { TerminalView } from "./TerminalView.js";

const now = vi.hoisted(() => ({ connection: { url: "http://a", token: "t" }, models: {} as Record<string, unknown>, data: (_: string) => {} }));
vi.mock("./connection.js", () => ({
  useCodingConnection: () => ({ connection: now.connection, local: { status: "off" }, pending: false, turnOnLocal: () => undefined }),
  codingModelFor: (c: { url: string }) => now.models[c.url],
}));
vi.mock("@xterm/xterm", () => ({ Terminal: class {
  cols = 80; rows = 24; options = {};
  loadAddon() {} open() {} write() {} focus() {} dispose() {}
  onData(fn: (d: string) => void) { now.data = fn; return { dispose() {} }; }
  onResize() { return { dispose() {} }; }
} }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const button = (label: string) => [...host.querySelectorAll<HTMLElement>("button, [role=tab], [role=radio]")].find((b) => b.textContent?.trim() === label);

it("ein anderer Server zeigt kein CLI-Gespräch des vorigen und setzt es dort nicht fort", async () => {
  const state = { agents: [], sessions: [], selected: undefined, events: [], items: [], inbox: [], error: undefined, loading: false };
  const model = (title: string) => {
    const s = { tool: "codex", id: title, title, cwd: "/w", updatedAt: 1 };
    return { subscribe: () => () => undefined, getState: () => state, start: async () => undefined, watch: () => () => undefined, create: vi.fn(),
      client: { history: async () => [s], historyTranscript: async () => ({ session: s, events: [] }) } };
  };
  now.models = { "http://a": model("Talk on A"), "http://b": model("Talk on B") };
  now.connection = { url: "http://a", token: "t" };
  await act(async () => root.render(<CodingScreen />));
  await act(async () => button("CLI history")!.click());
  await act(async () => [...host.querySelectorAll<HTMLElement>("[data-testid=coding-history] button, [data-testid=coding-history] [role=button]")][0]!.click());
  expect(button("Continue in Based")).toBeTruthy();
  now.connection = { url: "http://b", token: "t" };
  await act(async () => root.render(<CodingScreen />));
  expect(button("Continue in Based")).toBeUndefined();
  expect(host.textContent).not.toContain("Talk on A");
});

it("Enter hängt keinen Treffer zu einem älteren Suchtext an", async () => {
  vi.useFakeTimers();
  const answers: ((m: FileMatch[]) => void)[] = [];
  const model = { searchFiles: () => new Promise<FileMatch[]>((r) => { answers.push(r); }) } as unknown as CodingModel;
  const session = { id: "s", agentName: "Fake", state: "idle", commands: [], modes: [] } as unknown as CodingSessionView;
  await act(async () => root.render(<Composer model={model} session={session} />));
  const area = host.querySelector("textarea")!;
  const type = (v: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, v);
    area.setSelectionRange(v.length, v.length);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const enter = () => act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const chips = () => host.querySelector("[data-testid=coding-file-chips]")?.textContent ?? "";
  await type("see @ap");
  await act(async () => { vi.advanceTimersByTime(100); });
  await act(async () => answers[0]!([{ name: "api.ts", path: "src/api.ts" } as FileMatch]));
  await type("see @apple");
  await enter();
  expect(chips()).toBe("");
  expect(area.value).toBe("see @apple");
  await act(async () => { vi.advanceTimersByTime(100); });
  await act(async () => answers[1]!([{ name: "apple.ts", path: "apple.ts" } as FileMatch]));
  await enter();
  expect(chips()).toContain("apple.ts");
  expect(area.value).toBe("see ");
});

it("vor der Verbindung Getipptes geht nach der Anmeldung vollständig hinaus", async () => {
  const sockets: { sent: string[]; readyState: number; onopen?: () => void }[] = [];
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    sent: string[] = []; readyState = 0;
    constructor() { sockets.push(this); }
    send(m: string) { if (this.readyState !== 1) throw new Error("not open"); this.sent.push(m); }
    close() {}
  });
  await act(async () => root.render(<TerminalView model={{ client: { opts: { url: "http://a", token: "synthetic" } } } as unknown as CodingModel} sessionId="s" />));
  await vi.waitFor(() => expect(sockets).toHaveLength(1));
  for (const c of "rm -r old/") now.data(c);
  const ws = sockets[0]!;
  ws.readyState = 1;
  ws.onopen!();
  now.data("tmp\r");
  const sent = ws.sent.map((m) => JSON.parse(m) as { type: string; data?: string });
  expect(sent[0]!.type).toBe("auth");
  expect(sent.slice(1).map((m) => m.data).join("")).toBe("rm -r old/tmp\r");
});

it("Freigabe: die erste Antwort sperrt die Frage, das Argument steht immer da", async () => {
  let done: () => void = () => undefined;
  const answer = vi.fn(() => new Promise<void>((r) => { done = r; }));
  const ask = { id: "q", agent: "Fake", title: "Run rm safely", argument: "rm", options: [
    { optionId: "y", name: "Allow", kind: "allow_once" }, { optionId: "n", name: "Reject", kind: "reject_once" }] };
  const state = { agents: [], sessions: [], selected: undefined, events: [], items: [], inbox: [ask], error: undefined, loading: false };
  now.models = { "http://a": { subscribe: () => () => undefined, getState: () => state, start: async () => undefined, watch: () => () => undefined, answer } };
  now.connection = { url: "http://a", token: "t" };
  await act(async () => root.render(<CodingScreen />));
  expect(host.querySelector("[data-testid=coding-permission] .coding-mono")?.textContent).toBe("rm");
  await act(async () => { button("Allow")!.click(); button("Reject")!.click(); button("Allow")!.click(); });
  await act(async () => button("Reject")!.click());
  expect(answer).toHaveBeenCalledExactlyOnceWith("q", "y");
  // nicht angenommen (Netz weg): die Frage steht noch da und lässt sich wieder beantworten
  await act(async () => done());
  await act(async () => button("Reject")!.click());
  expect(answer).toHaveBeenLastCalledWith("q", "n");
});

it("Freigabe: widerspricht der Name der Art, nennt der Knopf die Art", () => {
  expect(optionLabel({ kind: "reject_once", name: "Allow" })).toBe("Deny: Allow");
  expect(optionLabel({ kind: "allow_once", name: "Deny" })).toBe("Allow: Deny");
  expect(optionLabel({ kind: "allow_always", name: "Allow" })).toBe("Always allow: Allow");
  expect(optionLabel({ kind: "allow_once", name: "Always allow" })).toBe("Allow: Always allow");
  for (const [kind, name] of [["allow_once", "Allow"], ["allow_once", "Yes, proceed"], ["allow_always", "Always Allow"], ["allow_always", "Yes, and don't ask again for npm"],
    ["reject_once", "Reject"], ["reject_once", "No, and tell Claude what to do differently"], ["reject_always", "Never allow"]] as const) expect(optionLabel({ kind, name })).toBe(name);
});

it("C02-6: zweimal ⌘↩ sendet einmal, und was beim Senden dazukommt, bleibt stehen", async () => {
  sessionStorage.clear();
  let done!: (ok: boolean) => void;
  const send = vi.fn(() => new Promise<boolean>((r) => { done = r; }));
  const model = { send, searchFiles: async () => [] } as unknown as CodingModel;
  await act(async () => root.render(<Composer model={model} session={{ id: "s", state: "idle" } as unknown as CodingSessionView} />));
  const area = () => host.querySelector("textarea")!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area(), value);
    area().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const press = () => area().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
  await type("First");
  await act(async () => { press(); press(); });
  expect(send).toHaveBeenCalledTimes(1);
  await type("First and more");
  await act(async () => done(true));
  expect(area().value).toBe("First and more");
  await act(async () => press());
  await act(async () => done(true));
  expect(area().value).toBe("");
});

it("refreshes the session list once after the server resumes a scheduled session", async () => {
  vi.useFakeTimers();
  const state = { agents: [], sessions: [], selected: undefined, events: [], items: [], inbox: [], loading: false };
  let queued = true;
  const refreshSessions = vi.fn();
  const fetch = async (url: string) => Response.json(url.endsWith("/resets")
    ? queued ? [{ id: "original", at: Date.now() + 5000, agentId: "codex" }] : [] : { accounts: [] });
  now.connection = { url: "http://a", token: "t" };
  now.models = { "http://a": { subscribe: () => () => undefined, getState: () => state, watch: () => () => undefined,
    refreshSessions, client: { opts: { ...now.connection, fetch } } } };
  await act(async () => root.render(<CodingScreen />));
  expect(host.textContent).toContain("Waiting for a reset");
  expect(refreshSessions).not.toHaveBeenCalled();
  queued = false;
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(refreshSessions).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain("Waiting for a reset");
});

it("zwei Sitzungen mit demselben Agenten im selben Ordner unterscheidet ihr Beginn (Astra F137)", () => {
  const at = new Date(); at.setHours(9, 5, 7, 0);
  const one = { id: "1", agentName: "Fake", cwd: "/w/code", createdAt: at.getTime() } as CodingSessionView;
  const two = { ...one, id: "2", createdAt: at.getTime() + 3_600_000 }, soon = { ...one, id: "3", createdAt: at.getTime() + 20_000 }, other = { ...one, id: "4", cwd: "/w/notes" };
  expect(startOf(one, [one, other])).toBeUndefined();
  expect(startOf(one, [one, two])).toBe("Started 09:05");
  expect(startOf(two, [one, two])).toBe("Started 10:05");
  // In derselben Minute begonnen: Dann sagen es die Sekunden.
  expect([one, soon].map((x) => startOf(x, [one, soon]))).toEqual(["Started 09:05:07", "Started 09:05:27"]);
});
