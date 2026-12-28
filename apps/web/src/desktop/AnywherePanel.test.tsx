// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { later, mount, settle } from "../shell/testDom.js";
import type { AnywhereAnswer, AnywhereAsk, AnywhereContext } from "./anywhere.js";
import { EMPTY_CONTEXT } from "./anywhere.js";
import { AnywherePanel, type AnywhereBridge } from "./AnywherePanel.js";

let ui: ReturnType<typeof mount> | undefined;
afterEach(() => { ui?.unmount(); ui = undefined; vi.useRealTimers(); });

const FIELD = "What should Based write?";
const mail: AnywhereContext = { ...EMPTY_CONTEXT, app: "Mail", text: "Can we meet?" };

/** Das Fenster mit einer nachgestellten Hülle; `asks` sind die Anfragen ans Hauptfenster. */
async function open(o: Partial<AnywhereBridge> = {}) {
  const asks: AnywhereAsk[] = [];
  let answer: (a: AnywhereAnswer) => void = () => undefined, reopen = () => undefined as void;
  const bridge = {
    context: vi.fn(async () => mail), ask: vi.fn(async (a: AnywhereAsk) => { asks.push(a); }), cancel: vi.fn(async (_id: string) => undefined),
    insert: vi.fn(async (_text: string) => "done" as const), copy: vi.fn(async (_text: string) => undefined), hide: vi.fn(async () => undefined), access: vi.fn(async () => undefined),
    onOpen: vi.fn(async (fn: () => void) => { reopen = fn; return () => undefined; }), onAnswer: vi.fn(async (fn: (a: AnywhereAnswer) => void) => { answer = fn; return () => undefined; }),
    ...o,
  } satisfies AnywhereBridge;
  ui = mount(<AnywherePanel bridge={bridge} />);
  await settle();
  const write = async (text = "Greet") => { ui!.type(FIELD, text); ui!.press("Write"); await settle(); };
  return {
    bridge, asks, write, answer: async (a: Omit<AnywhereAnswer, "id">, id = asks.at(-1)!.id) => { answer({ id, ...a }); await settle(); }, reopen: () => reopen(),
    result: async (text = "Hello") => { await write(); answer({ id: asks.at(-1)!.id, text }); await settle(); },
  };
}
const key = (name: string, on: EventTarget = document.activeElement ?? document.body, o: KeyboardEventInit = {}) => on.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...o }));
const phase = () => document.querySelector("[data-phase]")!.getAttribute("data-phase");
const shown = () => document.querySelector('[data-testid="anywhere-result"]')?.textContent;
const alert = () => document.querySelector("[role=alert]")?.textContent;

it("Enter inserts the result, except on a focused button, which keeps its own Enter", async () => {
  const p = await open();
  await p.result();
  key("Enter", ui!.button("Try again")!);
  expect(p.bridge.insert).not.toHaveBeenCalled();
  // Eine gehaltene Taste vom Absenden zählt nicht.
  key("Enter", document.body, { repeat: true });
  expect(p.bridge.insert).not.toHaveBeenCalled();
  key("Enter", document.body);
  expect(p.bridge.insert).toHaveBeenCalledWith("Hello");
});

it("inserts once, however often it is asked", async () => {
  const done = later<"done">();
  const p = await open({ insert: vi.fn(() => done.promise) });
  await p.result();
  key("Enter"); key("Enter");
  ui!.button("Insert into Mail")!.click();
  expect(p.bridge.insert).toHaveBeenCalledTimes(1);
  done.resolve("done");
  await settle();
  expect(phase()).toBe("ask");
});

it.each([["refused", async () => "failed" as const], ["moved", async () => "moved" as const], ["broken", async () => { throw new Error("gone"); }]])("a result that couldn't be pasted (%s) stays, and can be copied", async (_name, insert) => {
  const p = await open({ insert: vi.fn(insert) });
  await p.result();
  key("Enter");
  await settle();
  expect(shown()).toBe("Hello");
  expect(alert()).toContain("use Copy");
  ui!.press("Copy");
  await settle();
  expect(p.bridge.copy).toHaveBeenCalledWith("Hello");
  expect(p.bridge.hide).toHaveBeenCalled();
});

it("copying and closing fail separately, and the text stays", async () => {
  const copy = vi.fn(async () => { throw new Error("no clipboard"); }) as unknown as AnywhereBridge["copy"];
  const p = await open({ copy });
  await p.result();
  ui!.press("Copy");
  await settle();
  expect([shown(), alert()]).toEqual(["Hello", "Couldn't copy. Select the text and copy it yourself."]);
  expect(p.bridge.hide).not.toHaveBeenCalled();
  ui!.unmount();
  const q = await open({ hide: vi.fn(async () => { throw new Error("no window"); }) });
  await q.result();
  ui!.press("Copy");
  await settle();
  expect([shown(), alert()]).toEqual(["Hello", "Copied. The window couldn't be closed."]);
  key("Escape");
  await settle();
  expect([shown(), alert()]).toEqual(["Hello", "The window couldn't be closed. Try again."]);
});

it("opened again over another app, only that app's text is sent, however slowly it is read", async () => {
  let now = mail;
  const slow = later<AnywhereContext>();
  let wait = false;
  const p = await open({ context: vi.fn(() => (wait ? slow.promise : Promise.resolve(now))) });
  expect(ui!.text()).toContain("Mail");
  wait = true;
  p.reopen();
  await settle();
  expect(ui!.text()).not.toContain("Mail");
  expect(ui!.button("Reply")).toBeUndefined();
  await p.write();
  expect(p.asks).toEqual([]);
  now = { ...EMPTY_CONTEXT, app: "Notes", text: "Shopping" };
  slow.resolve(now);
  await settle();
  expect(p.asks.map((a) => a.context)).toEqual([now]);
});

it("a password field sends no content", async () => {
  const p = await open({ context: async () => ({ ...mail, title: "Sign in", text: "hunter2", secure: true }) });
  await p.write();
  expect(p.asks[0]!.context).toMatchObject({ app: "Mail", title: "", text: "", selection: "", secure: true });
});

it("opening again stops the request before, and nothing late from it counts", async () => {
  const lost = later<void>();
  const p = await open({ ask: vi.fn((a: AnywhereAsk) => { p.asks.push(a); return p.asks.length === 1 ? lost.promise : Promise.resolve(); }) });
  await p.write("First");
  const first = p.asks[0]!.id;
  p.reopen();
  expect(p.bridge.cancel).toHaveBeenCalledWith(first);
  await settle();
  await p.write("Second");
  lost.reject(new Error("late"));
  await p.answer({ text: "Old" }, first);
  expect(phase()).toBe("writing");
  await p.answer({ text: "New" });
  expect(shown()).toBe("New");
});

it("without a way back for the answer nothing is asked; the next try connects again", async () => {
  let broken = true;
  const heard: ((a: AnywhereAnswer) => void)[] = [];
  const p = await open({ onAnswer: async (fn) => { if (broken) throw new Error("no events"); heard.push(fn); return () => undefined; } });
  expect(alert()).toContain("couldn't connect");
  await p.write();
  expect(p.asks).toEqual([]);
  expect(phase()).toBe("error");
  broken = false;
  ui!.press("Write");
  await settle();
  expect(p.asks).toHaveLength(1);
  heard.at(-1)!({ id: p.asks[0]!.id, text: "Hello" });
  await settle();
  expect(shown()).toBe("Hello");
});

it("no answer for too long: the request is stopped and can be tried again", async () => {
  const p = await open();
  vi.useFakeTimers();
  ui!.type(FIELD, "Greet");
  ui!.press("Write");
  await vi.advanceTimersByTimeAsync(170_000);
  expect(phase()).toBe("writing");
  await vi.advanceTimersByTimeAsync(20_000);
  vi.useRealTimers();
  await settle();
  expect(phase()).toBe("error");
  expect(p.bridge.cancel).toHaveBeenCalledWith(p.asks[0]!.id);
  expect(ui!.field(FIELD)!.value).toBe("Greet");
  expect(ui!.button("Write")!.disabled).toBe(false);
});

it("Stop goes back to the field, and says when the model couldn't be stopped", async () => {
  const p = await open({ cancel: vi.fn(async () => { throw new Error("gone"); }) });
  await p.write();
  ui!.press("Stop");
  await settle();
  expect(phase()).toBe("ask");
  expect(document.activeElement).toBe(ui!.field(FIELD));
  expect(alert()).toContain("couldn't stop the model");
  await p.answer({ text: "Late" });
  expect(phase()).toBe("ask");
});

it("the result takes the focus, so that Enter inserts it", async () => {
  const p = await open();
  await p.result();
  expect(document.activeElement?.getAttribute("data-testid")).toBe("anywhere-result");
  key("Enter");
  expect(p.bridge.insert).toHaveBeenCalledTimes(1);
});

it("E9-001: is the selection too long to read whole, the answer is only copied, never put in its place", async () => {
  const p = await open({ context: vi.fn(async () => ({ ...mail, selection: "START and a lot more", selection_cut: true })) });
  await p.result();
  expect(ui!.button("Insert into Mail")).toBeUndefined();
  key("Enter", document.body);
  await settle();
  expect(p.bridge.insert).not.toHaveBeenCalled();
  expect(p.bridge.copy).toHaveBeenCalledWith("Hello");
});
