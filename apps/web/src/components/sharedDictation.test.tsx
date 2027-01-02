// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { deviceNode, syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { RequestComposer, homeDraftKey } from "./RequestComposer.js";

const voice = vi.hoisted(() => ({ readyServer: vi.fn(), recordDictation: vi.fn() }));
vi.mock("./serverDictation.js", async original => ({
  ...await original<typeof import("./serverDictation.js")>(), ...voice,
}));

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  sessionStorage.clear();
});

function setup(strict = false) {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const first = store.createProject("Atlas", { createLead: true }), second = store.createProject("Atlas", { createLead: true });
  const client = {} as StoreClient, submit = vi.fn(), abort = vi.fn(), stop = vi.fn();
  const previous = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  vi.stubGlobal("MediaRecorder", class {});
  vi.stubGlobal("OfflineAudioContext", class {});
  voice.readyServer.mockResolvedValue({ local: false, url: "https://based.example", token: "fixture" });
  voice.recordDictation.mockReturnValue({ abort, stop });
  cleanup.push(() => {
    root.unmount(); host.remove();
    if (previous) Object.defineProperty(navigator, "mediaDevices", previous);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });
  const view = (id: string, project = "", disabled = false, workspace = client) => <RequestComposer key={id} client={workspace} inputID={id} disabled={disabled}
    snap={store.snapshot()} projectID={project} draftKey={homeDraftKey(project, undefined, false, true)}
    showDetails={false} onSubmit={text => submit(project, text)} />;
  const show = (...views: ReturnType<typeof view>[]) => flushSync(() => root.render(strict ? <StrictMode>{views}</StrictMode> : <>{views}</>));
  const field = (id: string) => host.querySelector<HTMLTextAreaElement>("#" + id)!;
  const settings = (id: string) => flushSync(() => field(id).closest(".composer")!.querySelector('[data-testid="dictate"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })));
  const click = (id: string, selector: string) => flushSync(() => field(id).closest(".composer")!.querySelector<HTMLButtonElement>(selector)!.click());
  const type = (id: string, text: string) => flushSync(() => {
    const input = field(id);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const pick = async (id: string, language: string) => {
    click(id, ".dictation-status .based-picker button");
    const option = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(el => el.textContent === language);
    await vi.waitFor(() => expect(option()).toBeTruthy());
    flushSync(() => option()!.click());
  };
  const start = async (id: string, language?: string) => {
    click(id, '[data-testid="dictate"]');
    await vi.waitFor(() => expect(host.textContent).toContain("Start dictation"));
    if (language) await pick(id, language);
    click(id, ".dictation-status button");
    expect(voice.recordDictation).toHaveBeenCalledOnce();
  };
  const end = (id: string) => click(id, '[data-testid="dictate"]');
  const finish = (words: string) => flushSync(() => voice.recordDictation.mock.calls[0]![2].finish(words));
  const send = (id: string) => flushSync(() => { field(id).form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  return { view, show, field, settings, click, type, start, pick, end, finish, send, first, second, submit, abort, stop, host, store };
}

it.each([false, true])("hands off Home, panel and full view with one insertion at the original selection (Strict Mode %s)", async strict => {
  const t = setup(strict);
  t.show(t.view("home"));
  t.type("home", "Call someone tomorrow.");
  t.field("home").setSelectionRange(5, 12);
  await t.start("home");
  t.end("home");
  expect(t.stop).toHaveBeenCalledOnce();
  t.show(t.view("panel"));
  t.show(t.view("full"));
  await Promise.resolve();
  t.finish("Léa");
  t.finish("Léa");
  expect(t.field("full").value).toBe("Call Léa tomorrow.");
  expect(t.abort).not.toHaveBeenCalled();
  expect(t.submit).not.toHaveBeenCalled();
  t.show(t.view("home"), t.view("panel"));
  expect(t.field("panel").value).toBe("Call Léa tomorrow.");
  t.send("home");
  expect(t.submit).toHaveBeenCalledExactlyOnceWith("", "Call Léa tomorrow.");
});

it("can stop during microphone startup and cancel before a late transcript reaches the draft", async () => {
  const t = setup();
  t.show(t.view("home"));
  t.type("home", "My draft");
  await t.start("home");
  t.end("home");
  expect(t.stop).toHaveBeenCalledOnce();
  flushSync(() => voice.recordDictation.mock.calls[0]![2].transcribing());
  t.click("home", ".dictation-status button");
  expect(t.abort).toHaveBeenCalledOnce();
  t.finish("late");
  expect(t.field("home").value).toBe("My draft");
  expect(t.submit).not.toHaveBeenCalled();
});

it("keeps the original selection across Escape during A and inserts only B, once, without sending", async () => {
  const t = setup();
  t.show(t.view("home"));
  t.type("home", "Call tomorrow.");
  t.field("home").setSelectionRange(4, 4);
  await t.start("home");
  const first = voice.recordDictation.mock.calls[0]![2];
  flushSync(() => first.preview("Listening…", {}));
  t.end("home");
  flushSync(() => first.transcribing());
  const back = vi.fn();
  window.addEventListener("keydown", back);
  try {
    flushSync(() => t.field("home").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(back).not.toHaveBeenCalled();
  } finally { window.removeEventListener("keydown", back); }
  expect(t.abort).toHaveBeenCalledOnce();
  expect(t.field("home").value).toBe("Call tomorrow.");
  t.end("home");
  await vi.waitFor(() => expect(voice.recordDictation).toHaveBeenCalledTimes(2));
  const second = voice.recordDictation.mock.calls[1]![2];
  flushSync(() => { second.preview("Listening…", {}); first.transcribing(); first.finish("late"); });
  expect(t.host.querySelector(".dictation-meter")).not.toBeNull();
  t.end("home");
  flushSync(() => { second.finish("Léa"); first.finish("late"); second.finish("Léa"); });
  expect(t.field("home").value).toBe("Call Léa tomorrow.");
  expect(t.submit).not.toHaveBeenCalled();
});

it("remembers just the approved destination for this device and account after reopening, until revoked", async () => {
  const t = setup();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const url = "https://based.example";
  const profile = { role: "admin", login: "one@example.invalid" };
  vi.stubGlobal("crypto", webcrypto);
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(profile)));
  const config = vi.spyOn(syncConfig, "get").mockReturnValue({ url, token: "fixture" });
  const device = vi.spyOn(deviceNode, "get").mockReturnValue("first-workspace");
  const reopen = () => {
    t.show();
    flushSync(() => syncConfig.announce());
    t.show(t.view("home", "", false, {} as StoreClient));
    t.end("home");
  };
  t.show(t.view("home"));
  await t.start("home", "Deutsch (AT)");
  expect(voice.recordDictation.mock.calls[0]![1]).toBe("de-AT");
  t.end("home");
  t.finish("Test");
  const stored = JSON.stringify([...saved]);
  expect(stored).not.toMatch(/fixture|first-workspace|based\.example|one@example/);
  config.mockReturnValue({ url, token: "renewed" });
  voice.readyServer.mockResolvedValue({ local: false, url, token: "renewed" });
  reopen();
  await vi.waitFor(() => expect(voice.recordDictation).toHaveBeenCalledTimes(2));
  expect(voice.recordDictation.mock.calls[1]![0].token).toBe("renewed");
  expect(voice.recordDictation.mock.calls[1]![1]).toBe("de-AT");
  t.end("home");
  flushSync(() => voice.recordDictation.mock.calls[1]![2].finish(""));
  profile.login = "two@example.invalid";
  reopen();
  await vi.waitFor(() => expect(t.host.textContent).toContain("Start dictation"));
  expect(t.host.querySelector(".dictation-status .based-picker")?.textContent).toContain("Detect language");
  profile.login = "one@example.invalid";
  device.mockReturnValue("second-workspace");
  reopen();
  await vi.waitFor(() => expect(t.host.textContent).toContain("Start dictation"));
  expect(voice.recordDictation).toHaveBeenCalledTimes(2);
  device.mockReturnValue("first-workspace");
  t.show(t.view("panel"));
  t.settings("panel");
  await vi.waitFor(() => expect(t.host.textContent).toContain("Forget choice"));
  await t.pick("panel", "English");
  t.click("panel", ".dictation-status button");
  expect(voice.recordDictation.mock.calls[2]![1]).toBe("en");
  t.end("panel");
  flushSync(() => voice.recordDictation.mock.calls[2]![2].finish(""));
  t.settings("panel");
  await vi.waitFor(() => expect(t.host.textContent).toContain("Forget choice"));
  flushSync(() => Array.from(t.host.querySelectorAll("button")).find(b => b.textContent === "Forget choice")!.click());
  reopen();
  await vi.waitFor(() => expect(t.host.textContent).toContain("Start dictation"));
  expect(voice.recordDictation).toHaveBeenCalledTimes(3);
  expect(t.submit).not.toHaveBeenCalled();
});

it("never falls back to browser speech or a different server on a failed or changed destination", async () => {
  const t = setup();
  const browser = vi.fn();
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("SpeechRecognition", class { start = browser; });
  t.show(t.view("home"));
  await t.start("home");
  t.end("home");
  t.finish("Existing draft");
  voice.readyServer.mockResolvedValueOnce(undefined);
  t.end("home");
  await vi.waitFor(() => expect(t.host.textContent).toContain("Voice model unavailable"));
  expect(browser).not.toHaveBeenCalled();
  voice.readyServer.mockResolvedValueOnce({ url: "https://new.example", local: false, token: "fixture" });
  t.end("home");
  await vi.waitFor(() => expect(t.host.textContent).toContain("new.example"));
  expect(voice.recordDictation).toHaveBeenCalledOnce();
  flushSync(() => t.field("home").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(t.host.querySelector(".dictation-status")).toBeNull();
  expect(t.field("home").value).toBe("Existing draft");
  expect(t.submit).not.toHaveBeenCalled();
});

it("does not submit partially dictated text from another view", async () => {
  const t = setup();
  t.show(t.view("home"), t.view("panel"));
  t.type("home", "Bitte");
  await t.start("panel");
  t.end("panel");
  t.send("home");
  expect(t.submit).not.toHaveBeenCalled();
  t.finish("prüfen");
  expect(t.field("home").value).toBe("Bitte prüfen");
  expect(t.field("panel").value).toBe("Bitte prüfen");
});

it("never puts a late result in another project and leaves its own draft editable", async () => {
  const t = setup();
  t.show(t.view("home", t.first.id));
  t.type("home", "A");
  await t.start("home");
  t.end("home");
  t.show(t.view("home", t.second.id));
  t.type("home", "B");
  await Promise.resolve();
  t.finish("private words");
  expect(t.abort).toHaveBeenCalledOnce();
  expect(t.field("home").value).toBe("B");
  t.send("home");
  expect(t.submit).toHaveBeenCalledExactlyOnceWith(t.second.id, "B");
});

it("editing the shared draft cancels dictation even when the recorder belongs to another view", async () => {
  const t = setup();
  t.show(t.view("home"), t.view("panel"));
  await t.start("panel");
  t.type("home", "My edit");
  t.finish("stale");
  expect(t.field("panel").value).toBe("My edit");
  expect(t.abort).toHaveBeenCalledOnce();
});

it("hands over the recording controls only to an identical project and accepts a stop there", async () => {
  const t = setup();
  t.show(t.view("home", t.first.id));
  await t.start("home");
  flushSync(() => voice.recordDictation.mock.calls[0]![2].preview("Listening…"));
  t.show(t.view("full", t.first.id), t.view("other", t.second.id));
  expect(t.field("full").form!.querySelector('[aria-label="Finish dictation"]')).not.toBeNull();
  expect(t.field("other").form!.querySelector('[aria-label="Finish dictation"]')).toBeNull();
  t.end("full");
  t.finish("Guten Morgen");
  expect(t.stop).toHaveBeenCalledOnce();
  expect(t.field("full").value).toBe("Guten Morgen");
  expect(t.field("other").value).toBe("");
  expect(t.submit).not.toHaveBeenCalled();
});

it.each(["close", "read-only", "lead", "workspace", "device", "escape", "pagehide", "login"])("rejects a late result after %s", async change => {
  const t = setup(), id = t.first.id;
  const login = vi.spyOn(syncConfig, "get").mockReturnValue({ url: "https://based.example", token: "fixture" });
  if (change === "device") vi.spyOn(deviceNode, "get").mockReturnValue("first-workspace");
  t.show(t.view("home", id), t.view("panel", id));
  await t.start("home");
  t.end("home");
  if (change === "close") t.show();
  if (change === "read-only") t.show(t.view("home", id, true), t.view("panel", id));
  if (change === "lead") {
    t.store.updateProject(id, { lead: t.second.data.lead! });
    t.show(t.view("home", id), t.view("panel", id));
  }
  if (change === "workspace") t.show(t.view("home", id, false, {} as StoreClient));
  if (change === "device") vi.spyOn(deviceNode, "get").mockReturnValue("another-workspace");
  if (change === "escape") flushSync(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  if (change === "pagehide") flushSync(() => { window.dispatchEvent(new Event("pagehide")); });
  if (change === "login") {
    login.mockReturnValue({ url: "https://based.example", token: "other" });
    flushSync(() => syncConfig.announce());
  }
  t.finish("late");
  expect(t.abort).toHaveBeenCalledOnce();
  for (const field of t.host.querySelectorAll("textarea")) expect(field.value).toBe("");
  expect(t.submit).not.toHaveBeenCalled();
  t.show(t.view("home", id));
  expect(t.field("home").value).toBe("");
});

it("does not copy a result back from a stale project snapshot into a replacement with a different lead", async () => {
  const t = setup(), id = t.first.id;
  const old = t.view("home", id);
  t.show(old, t.view("panel", id));
  await t.start("panel");
  t.end("panel");
  t.store.updateProject(id, { lead: t.second.data.lead! });
  t.show(old, t.view("panel", id));
  t.finish("late");
  expect(t.field("panel").value).toBe("");
  t.send("panel");
  expect(t.submit).not.toHaveBeenCalled();
});

// Beim ersten Besuch kommt die Kennung des Geräts erst, wenn der Speicher antwortet. Ein Klick davor ging still verloren.
it.each(["while the speech service is checked", "before Start dictation"])("keeps the first dictation when this device gets its ID %s", async when => {
  localStorage.removeItem("based.device");
  cleanup.push(() => localStorage.removeItem("based.device"));
  const t = setup(), name = () => deviceNode.set("FIRST");
  if (when.startsWith("while")) voice.readyServer.mockImplementationOnce(async () => { name(); return { local: false, url: "https://based.example", token: "fixture" }; });
  t.show(t.view("home"));
  t.click("home", '[data-testid="dictate"]');
  await vi.waitFor(() => expect(t.host.textContent).toContain("Start dictation"));
  if (!when.startsWith("while")) name();
  t.click("home", ".dictation-status button");
  expect(voice.recordDictation).toHaveBeenCalledOnce();
});

it("rejects a late result when the device ID changes again after the first one", async () => {
  localStorage.removeItem("based.device");
  cleanup.push(() => localStorage.removeItem("based.device"));
  const t = setup();
  t.show(t.view("home"));
  t.click("home", '[data-testid="dictate"]');
  await vi.waitFor(() => expect(t.host.textContent).toContain("Start dictation"));
  deviceNode.set("FIRST");
  t.click("home", ".dictation-status button");
  expect(voice.recordDictation).toHaveBeenCalledOnce();
  deviceNode.set("OTHER");
  t.finish("late");
  expect(t.abort).toHaveBeenCalledOnce();
  expect(t.field("home").value).toBe("");
});
