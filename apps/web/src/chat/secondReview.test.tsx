// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras zweite Durchsicht des Chats (E4): Anmeldung, Modellwahl, Geräte, GitHub und die Aufzeichnung der Läufe.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoredChatEvent } from "@based/brain";
import type { StoreClient } from "../worker/client.js";
import { claudeFlow, ClaudeLogin } from "./ClaudeLogin.js";
import { ConnectedDevices, Controls } from "./ConnectedDevices.js";
import { GithubReview } from "./GithubReview.js";
import type { AiConfig } from "./aiConfig.js";
import { ModelPicker } from "./ModelPicker.js";
import { recordChatRun } from "./runtime.js";
import type { Connection } from "./stations.js";

const stations = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("./stations.js", async (original) => ({ ...await original<object>(), connectStations: stations.connect }));
vi.mock("../desktop.js", async (original) => ({ ...await original<object>(), openExternal: async () => undefined }));
const rows = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("./modelChoices.js", async (original) => ({ ...await original<object>(), modelChoices: () => rows.list, currentChoice: () => "openai/a" }));
vi.mock("../coding/Accounts.js", () => ({ useAccounts: () => [], runtimeRequest: vi.fn() }));

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  HTMLElement.prototype.showPopover ??= function () { this.setAttribute("popover-open", ""); };
  HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover-open"); };
  Element.prototype.scrollIntoView ??= () => undefined;
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const show = (node: ReactNode) => act(async () => root.render(node));
const named = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button, [role=menuitem], [role=option], [role=tab], [role=radio]")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name));
const off = (b: HTMLButtonElement) => b.disabled || b.getAttribute("aria-disabled") === "true";
const click = (name: string) => act(async () => named(name)[0]!.click());
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const URL_ = "https://claude.ai/oauth/authorize?state=1";
type Step = "waiting" | "complete" | number | "lost" | "silent";
/** Ein Server, der auf jede Aktion der Reihe nach antwortet; die letzte Antwort bleibt. */
function login(answers: { code?: Step[]; poll?: Step[] }) {
  const calls: string[] = [];
  const fetch = (async (_: string, init: RequestInit) => {
    const { action } = JSON.parse(String(init.body)) as { action: "start" | "code" | "poll" | "cancel" };
    calls.push(action);
    if (action === "start") return Response.json({ url: URL_, ticket: "t" });
    const list = answers[action as "code" | "poll"] ?? ["waiting"], step = list.length > 1 ? list.shift()! : list[0]!;
    if (step === "lost") throw new TypeError("Failed to fetch");
    if (step === "silent") return new Promise<Response>((_r, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason as Error)));
    return typeof step === "number" ? new Response("{}", { status: step }) : Response.json({ state: step });
  }) as typeof globalThis.fetch;
  return { calls, target: { url: "http://s", token: "t", fetch } };
}

it("E4-017: ein Aussetzer beim Abschicken verwirft den Code nicht; war er doch angekommen, geht es ohne zweiten weiter", async () => {
  vi.useFakeTimers();
  const { calls, target } = login({ code: ["lost", 409], poll: ["waiting", "waiting", "waiting", "complete"] });
  const ready = vi.fn();
  await show(<ClaudeLogin target={target as never} local={false} onReady={ready} />);
  await click("Sign in on server");
  const field = () => host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), "code-12345678");
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Finish sign-in");
  expect(host.textContent).toContain("Could not confirm that your code arrived.");
  expect(host.textContent).not.toContain("expired");
  expect(field().value).toBe("code-12345678");
  expect(calls).not.toContain("cancel");
  await click("Finish sign-in"); // Der Server kennt den Code schon und lehnt den zweiten ab.
  expect(host.textContent).not.toContain("expired");
  await tick(9000);
  expect(ready).toHaveBeenCalledOnce();
});

it("E4-018: bleibt jede Antwort aus, endet das Warten nach einer Minute", async () => {
  vi.useFakeTimers();
  const { target } = login({ poll: ["silent"] });
  const flow = claudeFlow(target as never);
  await flow.start(new AbortController().signal);
  const ended = vi.fn();
  void flow.settled!(new AbortController().signal).then(ended, ended);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(ended).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(ended).toHaveBeenCalledOnce();
});

it("E4-019: gesperrt lässt sich weder die Denkstufe noch eine offene Kostenfrage anwenden", async () => {
  const choice = { ref: "openai/a", kind: "openai", model: "a" };
  rows.list = [{ id: "openai/a", label: "A", detail: "API", group: "API", choice, api: true }, { id: "openai/b", label: "B", detail: "API", group: "API", choice: { ...choice, ref: "openai/b" }, api: true }];
  const setModel = vi.fn();
  const programHosts = vi.fn(() => []);
  const config = new Proxy({ programHosts, subscribe: () => () => undefined, getState: () => state, activeModel: () => choice, thinking: () => ({ value: "", efforts: [{ id: "high", name: "High" }] }), withThinking: (r: string, e: string) => r + e, setModel, planModel: () => undefined }, {
    get: (o, k) => (o as Record<PropertyKey, unknown>)[k] ?? (() => undefined) }) as unknown as AiConfig;
  const state = { settings: {} };
  const view = (disabled: boolean) => <ModelPicker config={config} testID="m" disabled={disabled} />;
  await show(view(false));
  await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=m] button, button[data-testid=m]")!.click());
  expect(programHosts).toHaveBeenCalled();
  await click("B");
  expect(named("Use this option")).toHaveLength(1);
  await show(view(true));
  expect(named("Use this option")).toHaveLength(0);
  expect(off(named("Thinking")[0]!)).toBe(true);
  await show(view(false));
  expect(named("Use this option"), "nach dem Sperren wird neu gefragt").toHaveLength(0);
  expect(setModel).not.toHaveBeenCalled();
});

const status = (manual = true) => JSON.stringify({ platform: "darwin", stopped: false, sessions: [{ id: "one", origin: "https://example.org", manual }], origins: [], folders: [], apps: [], commands: [], vision: false, history: [] });

it("E4-004, E4-021: nach einer Aktion ist erst das nächste Bild klickbar, und jede Anfrage hat eine Frist", async () => {
  let preview: () => Promise<{ text: string; jpeg?: string }> = async () => ({ text: "", jpeg: "AAAA" });
  const ops: string[] = [], signals: (AbortSignal | undefined)[] = [];
  const act_ = vi.fn(async (_d: string, _a: string, action: { op: string }, signal?: AbortSignal) => {
    ops.push(action.op); signals.push(signal);
    return action.op === "status" ? { text: status() } : action.op === "preview" ? preview() : { text: "" };
  });
  await show(<Controls device="mac" agent="chat" connection={{ devices: [], act: act_ } as unknown as Connection} />);
  await vi.waitFor(() => expect(host.querySelector("img")).toBeTruthy());
  let ready!: (v: { text: string; jpeg: string }) => void;
  preview = () => new Promise((r) => { ready = r; });
  await click("Down");
  await vi.waitFor(() => expect(off(named("Down")[0]!)).toBe(false));
  // `isTrusted` lässt sich nicht nachahmen: Der Handler wird mit einem echten Klick des Nutzers gerufen.
  const press = () => act(async () => {
    const img = host.querySelector("img")!, key = Object.keys(img).find((k) => k.startsWith("__reactProps"))!;
    (img as unknown as Record<string, { onClick: (e: object) => void }>)[key]!.onClick({ isTrusted: true, currentTarget: img, clientX: 0, clientY: 0 });
  });
  await press();
  expect(ops).not.toContain("manualClick");
  await vi.waitFor(() => expect(ready).toBeTypeOf("function"));
  await act(async () => ready({ text: "", jpeg: "BBBB" }));
  await press();
  expect(ops).toContain("manualClick");
  expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
});

it("E4-020: ein Gerät, das später dazukommt, erscheint beim Zurückkehren ins Fenster", async () => {
  stations.connect.mockResolvedValueOnce({ devices: [] }).mockResolvedValue({ devices: [{ id: "mac", name: "Mac", agents: ["chat"] }] });
  await show(<ConnectedDevices />);
  expect(named("Devices")).toHaveLength(0);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(named("Devices")).toHaveLength(1);
});

it("E4-022, E4-023: Dateien, Summen und Prüfungen gehören zu einem Stand, und jede Prüfung zählt", async () => {
  const A = "a".repeat(40), B = "b".repeat(40);
  let head = A;
  const pull = () => ({ title: "PR", body: "", state: "open", user: { login: "kim" }, labels: [], additions: head === A ? 1 : 7, deletions: 0, changed_files: head === A ? 1 : 2, head: { ref: "x", sha: head }, base: { ref: "main" } });
  const green = Array.from({ length: 100 }, (_, i) => ({ name: "c" + i, conclusion: "success", status: "completed" }));
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/check-runs")) return Response.json({ total_count: url.includes(A) ? 101 : 1, check_runs: url.includes(B) ? green.slice(0, 1) : url.includes("page=2") ? [{ name: "Last one", conclusion: "failure", status: "completed" }] : green });
    if (url.includes("/files")) return Response.json(Array.from({ length: head === A ? 1 : 2 }, (_, i) => ({ filename: "f" + i, additions: 1, deletions: 0 })));
    return Response.json(url.includes("/comments") ? [] : pull());
  });
  await show(<GithubReview text="https://github.com/acme/app/pull/3" />);
  await click("acme/app #3");
  await vi.waitFor(() => expect(document.body.textContent).toContain("1 unsuccessful · 101 checks"));
  expect(document.body.textContent).toContain("Last one · failure");
  head = B;
  await click("Changes +1");
  await vi.waitFor(() => expect(document.body.textContent).toContain("f1 +1"));
  expect(document.body.textContent).not.toContain("2 of 2 files");
  expect(named("Changes +7")).toHaveLength(1);
  await click("Summary");
  expect(document.body.textContent).toContain("1 check");
  expect(document.body.textContent).not.toContain("Last one");
});

it("E4-024: ein Lauf, der sich nicht eintragen ließ, wird nachgetragen und zählt einmal", async () => {
  const seen: { id: string }[] = [];
  const agents = vi.fn(async (q: { id: string }) => { seen.push(q); if (seen.length < 3) throw new Error("busy"); });
  await recordChatRun({ agents } as unknown as StoreClient, { chatID: "c", prompt: "Hi", events: [{ type: "result", text: "Done", isError: false }] }, [0, 0]);
  expect(seen).toHaveLength(3);
  expect(new Set(seen.map((q) => q.id)).size).toBe(1);
});

it("E4-025: die Kurzfassung ist das Ergebnis, nicht der Zwischenstand", async () => {
  const kept = async (...events: object[]) => {
    const agents = vi.fn(async (_: { data: { result: string } }) => undefined);
    await recordChatRun({ agents } as unknown as StoreClient, { chatID: "c", prompt: "Hi", events: events as StoredChatEvent[] });
    return agents.mock.calls[0]![0].data.result;
  };
  const text = (t: string) => ({ type: "text", text: t }), result = (t: string) => ({ type: "result", text: t, isError: false });
  expect(await kept(text("Looking"), result("Done"))).toBe("Done");
  expect(await kept(result("Done"))).toBe("Done");
  expect(await kept(text("Looking"), text("Done"), result("Looking\n\nDone"))).toBe("Done");
  expect(await kept(text("Done"), result(""))).toBe("Done");
});

it("E4-014: gelingt erst die zweite Abfrage des Web-Status, sucht schon diese Nachricht", async () => {
  vi.resetModules();
  const web = { loadWebAccess: vi.fn(async (force?: boolean) => { if (force) api = { search: 1 }; return {}; }), webApiNow: () => api, setTestWebApi: vi.fn(), webTools: () => undefined };
  let api: object | undefined;
  vi.doMock("./web.js", () => web);
  const { chatController } = await import("./runtime.js");
  const client = new Proxy({} as StoreClient, { get: (_, key) => (key === "subscribe" ? () => () => undefined : key === "getState" ? () => ({ ready: false, status: {} }) : async () => []) });
  const chat = chatController(client) as unknown as { options?: { web(): Promise<unknown> }; o?: { web(): Promise<unknown> }; opts?: { web(): Promise<unknown> } };
  const options = chat.options ?? chat.o ?? chat.opts;
  expect(await options!.web()).toBe(api);
  expect(api).toBeTruthy();
  vi.doUnmock("./web.js");
});

it("E4-006: scheitert das Laden des Chats einmal, lädt der nächste Versuch neu", async () => {
  vi.resetModules();
  let broken = true;
  vi.doMock("./runtime.js", () => { if (broken) throw new Error("offline"); return { chatController: () => ({ write: async () => "ok" }), needsModelSetup: () => false }; });
  const load = await import("./load.js");
  const write = () => load.chatWrite({} as StoreClient, "s", "p", new AbortController().signal);
  await expect(write()).rejects.toThrow("Based could not load the AI part.");
  broken = false;
  vi.doMock("./runtime.js", () => ({ chatController: () => ({ write: async () => "ok" }), needsModelSetup: () => false }));
  expect(await write()).toBe("ok");
  vi.doUnmock("./runtime.js");
});
