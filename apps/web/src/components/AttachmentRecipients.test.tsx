// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { serverRuntime } from "../chat/serverRuntime.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { homeDraftKey, RequestComposer } from "./RequestComposer.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture() {
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  store.saveMain(d => { d.model = "openai/mock"; });
  const client = {} as StoreClient, send = vi.fn(), upload = vi.fn();
  const server = { url: "https://workspace.example", token: "fixture" };
  const login = vi.spyOn(syncConfig, "get").mockReturnValue(server);
  const owns = vi.spyOn(serverRuntime(), "owns").mockReturnValue(true);
  vi.stubGlobal("fetch", upload);
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  cleanup.push(() => { root.unmount(); host.remove(); });
  const render = (id = "", overrideModel?: string) => flushSync(() => root.render(<RequestComposer client={client} snap={store.snapshot()}
    draftKey={homeDraftKey(id, undefined, false, true)} projectID={id} overrideModel={overrideModel} showDetails={false} onSubmit={send} />));
  const field = () => host.querySelector("textarea")!;
  const button = () => host.querySelector<HTMLButtonElement>(".send")!;
  const submit = () => flushSync(() => field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const type = (text: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const picture = async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const file = new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], "example.png", { type: "image/png" });
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files: [file] } });
    flushSync(() => field().dispatchEvent(paste));
    await vi.waitFor(() => expect(host.querySelector("img")).toBeTruthy());
  };
  const documentFile = async (beforeChoice?: () => void) => {
    const input = host.querySelector<HTMLInputElement>('input[accept*=".txt"]')!;
    const file = Object.assign(new File(["sample"], "sample.txt"), { arrayBuffer: async () => new TextEncoder().encode("sample").buffer });
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Attach"]')!.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes("Attach document"));
    expect(option).toBeDefined();
    flushSync(() => option!.click());
    beforeChoice?.();
    Object.defineProperty(input, "files", { value: [file] });
    flushSync(() => input.dispatchEvent(new Event("change", { bubbles: true })));
    if (!beforeChoice) await vi.waitFor(() => expect(host.textContent).toContain("sample.txt"));
  };
  render();
  return { host, field, button, type, submit, render, picture, documentFile, send, upload, store, owns, login };
}

it("offers both supported file types at one entry point and isolates a late choice from a new project", async () => {
  const t = fixture();
  t.type("Check this");
  const bar = t.host.querySelector('[role="group"][aria-label="Message controls"]')!;
  expect(bar.querySelectorAll('button[aria-label="Attach"]')).toHaveLength(1);
  expect(bar.querySelectorAll('button[aria-label="Add pictures"], button[aria-label="Attach document"]')).toHaveLength(0);
  expect(bar.querySelectorAll('button[type="submit"]')).toHaveLength(1);
  const input = t.host.querySelector<HTMLInputElement>('input[accept*=".txt"]')!;
  const open = vi.spyOn(input, "click").mockImplementation(() => {});
  await t.documentFile(() => t.render(t.store.createProject("Studio").id));
  expect(open).toHaveBeenCalledOnce();
  expect(t.host.querySelector('[aria-label="Add pictures"]')).toBeTruthy();
  expect(t.host.querySelector('input[accept*=".txt"]')).toBeNull();
  expect(t.field().value).toBe("");
  t.render();
  expect(t.field().value).toBe("Check this");
  expect(t.host.textContent).not.toContain("sample.txt");
  expect(t.send).not.toHaveBeenCalled();
  expect(t.upload).not.toHaveBeenCalled();
});

it("blocks pictures before Enter when the queue is unavailable or the project uses an override", async () => {
  const t = fixture();
  t.owns.mockReturnValue(false);
  t.type("Check this");
  await t.picture();
  expect(t.button().disabled).toBe(true);
  expect(t.host.textContent).toContain("Pictures kept");
  t.submit();
  expect(t.field().value).toBe("Check this");
  const project = t.store.createProject("Example", { createLead: true });
  t.owns.mockReturnValue(true);
  t.render(project.id, "opencode/auto");
  await t.picture();
  expect(t.button().disabled).toBe(true);
  expect(t.host.textContent).toContain("agent default");
  t.submit();
  expect(t.upload).not.toHaveBeenCalled();
  expect(t.send).not.toHaveBeenCalled();
});

it("keeps a document in Main across project visits, model changes and failed delivery", async () => {
  const t = fixture();
  t.type("Read this");
  await t.documentFile();
  for (const createLead of [true, false]) {
    const project = t.store.createProject("Example", { createLead });
    t.render(project.id);
    expect(t.host.textContent).not.toContain("sample.txt");
    expect(t.field().value).toBe("");
  }
  t.store.saveMain(d => { d.model = "openai/other"; });
  t.render();
  expect(t.host.textContent).toContain("sample.txt");
  expect(t.button().disabled).toBe(true);
  t.submit();
  expect(t.send).not.toHaveBeenCalled();
  t.store.saveMain(d => { d.model = "openai/mock"; });
  t.render();
  expect(t.button().disabled).toBe(false);
  t.send.mockRejectedValueOnce(new Error("Offline"));
  t.submit();
  await vi.waitFor(() => expect(t.host.textContent).toContain("Offline"));
  expect(t.field().value).toBe("Read this");
  expect(t.host.textContent).toContain("sample.txt");
  expect(t.send).toHaveBeenCalledOnce();
});

it("shows the conflict before sending pictures and a document and keeps both editable", async () => {
  const t = fixture();
  t.type("Read this");
  await t.documentFile();
  await t.picture();
  expect(t.host.textContent).toContain("separately");
  expect(t.button().disabled).toBe(true);
  t.submit();
  expect(t.send).not.toHaveBeenCalled();
  expect(t.upload).not.toHaveBeenCalled();
  flushSync(() => t.host.querySelector<HTMLButtonElement>('[aria-label="Remove image 1"]')!.click());
  expect(t.button().disabled).toBe(false);
  expect(t.host.textContent).toContain("sample.txt");
  expect(t.field().value).toBe("Read this");
});

it("checks the login again when Enter arrives before the account change has rendered", async () => {
  const t = fixture();
  t.type("Read this");
  await t.documentFile();
  t.login.mockReturnValue({ url: "https://workspace.example", token: "another" });
  t.submit();
  expect(t.send).not.toHaveBeenCalled();
  expect(t.host.textContent).toContain("sample.txt");
  expect(t.field().value).toBe("Read this");
});
