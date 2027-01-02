// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Ein Menü an einer Antwort und eine angefangene Änderung gehören zu ihrem Chat und ihrer Nachricht, auch wenn inzwischen etwas anderes dasteht.
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import { MemoryPersistence, WorkspaceStore, attachSearchIndex, type JSONValue } from "@based/core";
import { ScriptedEngine, type ChatMeta, type StoredChatEvent } from "@based/brain";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { ChatHost, type ChatLoaded, type ToolCatalog } from "../worker/chat.js";
import type { StoreClient } from "../worker/client.js";
import { AiConfig } from "./aiConfig.js";
import { ChatController, type ChatBackend } from "./controller.js";
import { ChatView } from "./ChatView.js";
import { picturesFor } from "../components/PictureDraft.js";
import { documentsFor } from "../components/DocumentDraft.js";

let view: ReturnType<typeof mountView> | undefined;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  sessionStorage.clear();
});
afterEach(() => { view?.close(); view = undefined; document.querySelectorAll(".nf-layer, .nf-menu").forEach((el) => el.remove()); vi.unstubAllGlobals(); });

/** Zwei Chats mit je zwei Fragen; „B“ ist offen. */
async function open(mode: "panel" | "page" = "panel") {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const search = attachSearchIndex(store), host = new ChatHost(store, () => search.index);
  const call = <T,>(a: Parameters<ChatHost["handle"]>[0]) => Promise.resolve(host.handle(a)).then((r) => structuredClone(r) as T);
  const backend: ChatBackend = {
    chatList: () => call({ op: "list" }), chatCreate: (title) => call(title ? { op: "create", title } : { op: "create" }), chatLoad: (id) => call<ChatLoaded>({ op: "load", id }),
    chatSave: (id, base, events: StoredChatEvent[], meta?: ChatMeta, expectedEvents?: number, revision?: string) => call({ op: "save", id, base, events, ...(meta ? { meta } : {}), ...(expectedEvents !== undefined ? { expectedEvents } : {}), ...(revision ? { revision } : {}) }),
    chatDelete: (id) => call({ op: "delete", id }), chatToolSpecs: () => call<ToolCatalog>({ op: "toolSpecs" }), chatTool: (name, input: JSONValue) => call({ op: "tool", name, input }),
    chatFork: (id, upTo) => call({ op: "fork", id, upTo }),
  };
  const controller = new ChatController({ backend, saveEveryMs: 1 });
  controller.setEngineFactory((ctx) => new ScriptedEngine({ script: (req) => (req.prompt === "wait" ? [{ hold: true }] : [{ text: "Answer to " + req.prompt }]), tools: ctx.tools, policy: ctx.policy }));
  const idle = () => vi.waitFor(async () => { expect(controller.getState().running).toBe(false); await new Promise((r) => setTimeout(r, 10)); expect(controller.getState().running).toBe(false); }, { timeout: 4_000 });
  const ids: string[] = [];
  for (const name of ["A", "B"]) {
    controller.newChat();
    for (const n of [1, 2]) { controller.send(`${name}${n}`); await idle(); }
    ids.push(controller.getState().chatID!);
  }
  const state = { ready: true, status: { state: "live" }, titles: new Map(), agents: undefined, chats: [] };
  const client = { subscribe: () => () => undefined, getState: () => state, agents: async () => undefined, agentSnapshot: async () => undefined } as unknown as StoreClient;
  view = mountView(<ChatView client={client} controller={controller} chats={[]} mode={mode} config={new AiConfig({ storage: undefined })} />);
  const field = () => document.getElementById("chat-input-" + mode) as HTMLTextAreaElement;
  const go = async (id: string) => { await controller.open(id); flushSync(() => undefined); await new Promise((r) => setTimeout(r, 20)); };
  return { controller, host, backend, idle, ids, field, go,
    type: (text: string) => flushSync(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text); field().dispatchEvent(new Event("input", { bubbles: true })); }),
    click: (testID: string, at: number) => flushSync(() => document.querySelectorAll<HTMLElement>(`[data-testid=${testID}]`)[at]!.click()),
    choose: (label: string) => { const row = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent!.includes(label))!; flushSync(() => { row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); row.click(); }); } };
}

it.each(["Shorter", "Simpler", "Fork from here", "Save as page"])("„%s“ aus einem Menü, das vor dem Chatwechsel aufging, ändert keinen Chat", async (label) => {
  const { controller, host, idle, ids: [a, b], go, click, choose } = await open();
  await go(a!);
  const before = [a, b].map((id) => structuredClone(host.chats.load(id!))), page = vi.spyOn(controller, "saveAnswerAsPage"), fork = vi.spyOn(controller, "fork");
  click("chat-more", 0);
  await go(b!);
  choose(label);
  await idle();
  expect([a, b].map((id) => host.chats.load(id!))).toEqual(before);
  expect(page).not.toHaveBeenCalled();
  expect(fork).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("This chat has changed since.");
});

it("im selben Chat tut das Menü weiter, was es sagt; ist die Nachricht inzwischen eine andere, nicht mehr", async () => {
  const { controller, idle, field, click, choose, type } = await open();
  click("chat-more", 1);
  choose("Shorter");
  await vi.waitFor(() => expect(controller.getState().running).toBe(true));
  await idle();
  const rewrite = vi.spyOn(controller, "rewrite");
  click("chat-more", 1);
  controller.edit(2);
  type("B2 sharper");
  flushSync(() => field().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await vi.waitFor(() => expect(controller.userText(2)).toBe("B2 sharper"));
  await idle();
  choose("Shorter");
  expect(rewrite).not.toHaveBeenCalled();
});

it("welche Fassung einer Antwort zu sehen ist, gilt nicht im nächsten Chat", async () => {
  const { controller, idle, ids: [a, b], go } = await open();
  const shown = () => document.querySelector("[data-testid=answer-versions] .t-data")?.textContent;
  for (const id of [a!, b!]) { await go(id); await controller.rewrite(2, "again"); await idle(); }
  // In A läuft noch etwas: Er steht beim Wechsel sofort da, ohne „Loading…“ dazwischen.
  await go(a!);
  controller.send("wait");
  await go(b!);
  await vi.waitFor(() => expect(shown()).toBe("2 / 2"));
  flushSync(() => document.querySelector<HTMLElement>('[aria-label="Previous version"]')!.click());
  expect(shown()).toBe("1 / 2");
  await go(a!);
  expect(shown()).toBe("2 / 2");
  controller.stop();
});

it("eine angefangene Änderung bleibt, wenn man eine andere Nachricht bearbeitet oder den Chat wechselt; Abbrechen verwirft sie", async () => {
  const { controller, ids: [a, b], go, click, field, type } = await open();
  type("half a thought");
  click("chat-edit", 0);
  expect(field().value).toBe("B1");
  type("B1 half changed");
  click("chat-edit", 1);
  expect(field().value).toBe("B2");
  click("chat-edit", 0);
  expect(field().value).toBe("B1 half changed");
  await go(a!);
  await go(b!);
  await vi.waitFor(() => expect(field().value).toBe("half a thought"));
  click("chat-edit", 0);
  expect(field().value).toBe("B1 half changed");
  flushSync(() => field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await vi.waitFor(() => expect(field().value).toBe("half a thought"));
  expect(controller.getState().editing).toBeUndefined();
  click("chat-edit", 0);
  expect(field().value).toBe("B1");
});

const elsewhere = (text: string): StoredChatEvent[] => [{ type: "userMessage", text }, { type: "text", text: "Sure." }, { type: "result", text: "", isError: false }];
const submit = (field: HTMLTextAreaElement) => flushSync(() => field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

it("E3-001: ist die bearbeitete Nachricht woanders ersetzt, bleibt der Text im Feld und geht als neue hinaus", async () => {
  const { controller, host, backend, idle, ids: [, b], field, type, click } = await open();
  click("chat-edit", 1);
  type("B2 changed");
  const saved = host.chats.load(b!);
  host.handle({ op: "save", id: b!, base: saved.findLastIndex((e) => e.type === "userMessage"), events: elsewhere("from the phone") });
  controller.follow(await backend.chatList());
  await vi.waitFor(() => expect(document.body.textContent).toContain("from the phone"));
  submit(field());
  await vi.waitFor(() => expect(controller.getState().editing).toBeUndefined());
  await new Promise((r) => setTimeout(r, 30));
  expect(field().value).toBe("B2 changed");
  expect(JSON.stringify(host.chats.load(b!))).toContain("from the phone");
  submit(field());
  await vi.waitFor(() => expect(JSON.stringify(host.chats.load(b!))).toContain("Answer to B2 changed"));
  await idle();
  expect(JSON.stringify(host.chats.load(b!))).toContain("from the phone");
});

it("E3-003: was beim Löschen des Chats noch geschrieben wird, steht danach im neuen", async () => {
  const { controller, host, backend, ids: [, b], field, type } = await open();
  const remove = backend.chatDelete;
  let release = () => {};
  backend.chatDelete = async (id) => { await new Promise<void>((r) => { release = r; }); return remove(id); };
  const gone = controller.remove(b!);
  await vi.waitFor(() => expect(controller.deleting).toBe(true));
  type("one more thing");
  submit(field());
  await new Promise((r) => setTimeout(r, 20));
  expect(field().value).toBe("one more thing");
  expect(document.body.textContent).toContain("This chat is being deleted.");
  release();
  await gone;
  expect(host.chats.get(b!)).toBeUndefined();
});

it("E3-009: „/retry“ nach einem Fehler behält, was schon getan ist, wie der Knopf daneben", async () => {
  const { controller, idle, field, type } = await open();
  controller.setEngineFactory((ctx) => new ScriptedEngine({ script: () => [{ tool: "create_page", input: { title: "Made" } }, { fail: "overloaded" }], tools: ctx.tools, policy: ctx.policy }));
  controller.send("make it");
  await vi.waitFor(() => expect(controller.getState().approvals.some((a) => !a.checking)).toBe(true));
  controller.answer(controller.getState().approvals[0]!.key, true);
  await idle();
  controller.setEngineFactory((ctx) => new ScriptedEngine({ script: () => [{ text: "Done." }], tools: ctx.tools, policy: ctx.policy }));
  type("/retry");
  submit(field());
  await vi.waitFor(() => expect(JSON.stringify(controller.getState().events)).toContain("Done."));
  await idle();
  expect(controller.getState().events.filter((e) => e.type === "toolResult")).toHaveLength(1);
  expect(JSON.stringify(controller.getState().events)).toContain("overloaded");
});

it("E3-029: scheitert das Kopieren, steht das da", async () => {
  await open();
  document.querySelectorAll<HTMLElement>("[data-testid=chat-copy]")[0]!.click();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Could not copy."));
});

it("iPhone-App: scheitert das Bearbeiten, kommt der Text nur in ein leeres Feld desselben Chats zurück; sonst holt ihn „Edit message“", async () => {
  const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens?: { act(part: string, name: string, ...v: unknown[]): unknown } };
  // Die Hülle zeichnet nur im Handy-Layout (nativeScreens).
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_LAYOUT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async () => undefined } } };
  try {
    const { controller, backend, ids: [a], go, field } = await open("page");
    const act = (name: string, ...v: unknown[]) => flushSync(() => { shell.basedScreens!.act("chat", name, ...v); });
    const save = backend.chatSave;
    let fail = () => {};
    const stuck = () => { backend.chatSave = () => new Promise((_, no) => { fail = () => no(new Error("disk full")); }); };
    const over = async () => { await vi.waitFor(() => expect(controller.getState().running).toBe(true)); await new Promise((r) => setTimeout(r, 10)); fail(); await new Promise((r) => setTimeout(r, 30)); };
    const edit = async () => { act("tool", controller.getState().chatID + "/u1", "edit"); await new Promise((r) => setTimeout(r, 10)); };
    await edit();
    expect(field().value).toBe("B1");
    stuck();
    act("send", "B1 sharper");
    expect(field().value).toBe("");
    await over();
    expect(field().value).toBe("B1 sharper");
    act("send", "B1 sharper");
    act("type", "something newer");
    await over();
    expect(field().value).toBe("something newer");
    act("type", "B1 third");
    act("send", "B1 third");
    await vi.waitFor(() => expect(controller.getState().running).toBe(true));
    const b = controller.getState().chatID!;
    await go(a!);
    fail();
    await new Promise((r) => setTimeout(r, 30));
    expect(field().value).toBe("");
    backend.chatSave = save;
    await go(b);
    await edit();
    expect(field().value).toBe("B1 third");
  } finally { view?.close(); view = undefined; delete shell.basedShell; delete shell.webkit; }
});

it("keeps a pasted document on its chat across navigation and sends its last row only on request", async () => {
  const { controller, field, idle, go, ids: [a, b], type } = await open();
  const request = new ScriptedEngine({ script: req => [{ text: req.prompt.includes("marker-F234") ? "found" : "missing" }] });
  controller.setEngineFactory(() => request);
  const csv = "row,value\n".repeat(3299) + "marker-F234";
  const file = Object.assign(new File([csv], "list.csv"), { arrayBuffer: async () => new TextEncoder().encode(csv).buffer });
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files: [file] } });
  type("Check the last row");
  flushSync(() => { field().dispatchEvent(event); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Sends text only"));
  await go(a!);
  expect(document.body.textContent).not.toContain("list.csv");
  await go(b!);
  expect(document.body.textContent).toContain("list.csv");
  expect(request.requests).toHaveLength(0);
  submit(field());
  await vi.waitFor(() => expect(request.requests).toHaveLength(1));
  await idle();
  expect(request.requests[0]?.prompt).toContain("marker-F234");
  expect(document.body.textContent).not.toContain("marker-F234");
  expect(field().value).toBe("");
});

it("iPhone-App: Das reine Textfeld sendet weder unsichtbare Anhänge noch ihren Begleittext", async () => {
  const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens?: { act(part: string, name: string, ...v: unknown[]): unknown } };
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_LAYOUT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async () => undefined } } };
  try {
    const { controller, field } = await open("page");
    const text = vi.spyOn(controller, "send"), images = vi.spyOn(controller, "sendPictures").mockResolvedValue();
    const draft = picturesFor(controller.pictureScope);
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const paste = (type: string) => draft.paste({ clipboardData: { files: [new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "fixture.png", { type })] }, preventDefault() {} } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);
    const send = () => flushSync(() => { shell.basedScreens!.act("chat", "send", "Caption"); });
    await paste("image/png");
    send();
    expect(images).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
    expect(field().value).toBe("Caption");
    expect(draft.snapshot().images).toEqual([{ mimeType: "image/png", data }]);
    draft.remove(0);
    await paste("image/gif");
    send();
    expect(text).not.toHaveBeenCalled();
    expect(field().value).toBe("Caption");
    draft.dismissRejected();
    const docs = documentsFor(draft);
    await docs.add(Object.assign(new File(["Hello"], "example.txt"), { arrayBuffer: async () => new TextEncoder().encode("Hello").buffer }), undefined);
    send();
    expect(text).not.toHaveBeenCalled();
    expect(field().value).toBe("Caption");
    docs.clear();
    send();
    expect(text).toHaveBeenCalledTimes(1);
    expect(field().value).toBe("");
  } finally { view?.close(); view = undefined; delete shell.basedShell; delete shell.webkit; }
});

it("iPhone-App: „Add or review pictures“ öffnet dasselbe Gespräch, übergibt den Entwurf und sendet nur nach Bestätigung", async () => {
  const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens?: { act(part: string, name: string, ...v: unknown[]): unknown } };
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_LAYOUT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
  shell.basedShell = { screens: true };
  let action: string | undefined;
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (message: { part: string; model?: { field?: { menu: { id: string }[] } } }) => {
    if (message.part === "chat") action = message.model?.field?.menu.find(m => m.id.startsWith("pictures:"))?.id;
  } } } };
  try {
    const { controller, field, go, ids: [a, b], host, idle } = await open("page");
    const act = (name: string, value: string) => flushSync(() => { shell.basedScreens!.act("chat", name, value); });
    const first = action!;
    expect(first).toBeTruthy();
    await go(a!);
    act("menu", first);
    expect(field().hidden).toBe(true);
    await go(b!);
    const engine = Object.assign(new ScriptedEngine({ script: [{ text: "ok" }], delayMs: 40 }), { imageInput: true });
    controller.setEngineFactory(() => engine);
    act("type", "Caption");
    act("menu", action!);
    expect(field().hidden).toBe(false);
    expect(field().value).toBe("Caption");
    expect(controller.getState().chatID).toBe(b);
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files: [new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "fixture.png", { type: "image/png" })] } });
    flushSync(() => { field().dispatchEvent(event); });
    const preview = () => document.querySelectorAll('[aria-label="Attached images"] img').length;
    await vi.waitFor(() => expect(preview()).toBe(1));
    flushSync(() => document.querySelector<HTMLButtonElement>("[data-native-back] button")!.click());
    expect(field().hidden).toBe(true);
    expect(field().value).toBe("Caption");
    act("send", "Caption");
    expect(engine.requests).toHaveLength(0);
    act("menu", action!);
    expect(preview()).toBe(1);
    expect(engine.requests).toHaveLength(0);
    submit(field());
    flushSync(() => document.querySelector<HTMLButtonElement>("[data-native-back] button")!.click());
    expect(field().hidden).toBe(false);
    await vi.waitFor(() => expect(engine.requests).toHaveLength(1));
    await idle();
    expect(engine.requests[0]?.images).toEqual([{ mimeType: "image/png", data }]);
    expect(engine.requests[0]?.prompt).toContain("Caption");
    expect(controller.getState().chatID).toBe(b);
    expect(JSON.stringify(host.chats.load(b!))).not.toContain(data);
    expect(preview()).toBe(0);
    flushSync(() => document.querySelector<HTMLButtonElement>("[data-native-back] button")!.click());
    expect(field().hidden).toBe(true);
    expect(field().value).toBe("");
  } finally { view?.close(); view = undefined; delete shell.basedShell; delete shell.webkit; }
});

it("„More“ nennt den Füllstand, sobald er bekannt ist, auch unter der Hälfte, wo das Feld ihn noch nicht zeigt", async () => {
  const { controller, idle } = await open("page");
  const more = () => {
    const button = document.querySelector<HTMLElement>('button[aria-label="More"]')!;
    flushSync(() => button.click());
    const row = [...document.querySelectorAll("[role=menuitem]")].map((e) => e.textContent!).find((text) => text.startsWith("Usage"));
    flushSync(() => button.click());
    return row;
  };
  expect(more()).toBeUndefined();
  controller.setEngineFactory((ctx) => new ScriptedEngine({ script: () => [{ text: "Done." }, { event: { type: "usage", inputTokens: 0, outputTokens: 0, context: { source: "acp", used: 12, size: 100 } } }], tools: ctx.tools, policy: ctx.policy }));
  controller.send("measure");
  await idle();
  await vi.waitFor(() => expect(more()).toContain("Context · 12% used"), { timeout: 4_000 });
  expect(document.querySelector("[data-testid=chat-context-usage]")).toBeNull();
}, 20_000);
