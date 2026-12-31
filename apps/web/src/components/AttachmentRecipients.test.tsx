// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { serverRuntime } from "../chat/serverRuntime.js";
import { chatPictureRecipient } from "../chat/attachmentTarget.js";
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
    const input = host.querySelector<HTMLInputElement>('.composer-bar input[accept*=".txt"]')!;
    const file = Object.assign(new File(["sample"], "sample.txt"), { arrayBuffer: async () => new TextEncoder().encode("sample").buffer });
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Attach"]')!.click());
    beforeChoice?.();
    Object.defineProperty(input, "files", { value: [file] });
    flushSync(() => input.dispatchEvent(new Event("change", { bubbles: true })));
    if (beforeChoice) return;
    await vi.waitFor(() => expect(host.textContent).toContain("Sends text only"));
    expect(host.textContent).toContain("sample.txt");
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
  expect(t.host.querySelectorAll('[aria-label="Attach"]')).toHaveLength(1);
  const next = t.host.querySelector<HTMLInputElement>('input[accept*=".txt"]')!;
  expect(next).not.toBe(input);
  expect(next.accept).toContain("image/png");
  expect(next.multiple).toBe(true);
  expect(t.host.textContent).not.toContain("sample.txt");
  expect(t.field().value).toBe("");
  t.render();
  expect(t.field().value).toBe("Check this");
  expect(t.host.textContent).not.toContain("sample.txt");
  expect(t.send).not.toHaveBeenCalled();
  expect(t.upload).not.toHaveBeenCalled();
});

it("keeps a new chat's attachments tied to the same login even on an identical model", () => {
  const t = fixture();
  const model = { kind: "openai", ref: "openai/mock", model: "mock", source: "server", usable: true } as const;
  const recipient = chatPictureRecipient(model);
  expect(recipient).not.toContain("fixture");
  expect(recipient).not.toContain("workspace.example");
  expect(chatPictureRecipient(model)).toBe(recipient);
  t.login.mockReturnValue({ url: "https://workspace.example", token: "changed" });
  expect(chatPictureRecipient(model)).not.toBe(recipient);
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

it("sends a picture and document together as one foreign message without capturing decisions", async () => {
  const t = fixture();
  t.type("Read this");
  await t.documentFile();
  await t.picture();
  expect(t.button().disabled).toBe(false);
  t.upload.mockImplementation(async (_url, init) => Response.json({ id: JSON.parse(init.body).id, status: "done" }));
  t.submit();
  expect(t.send).not.toHaveBeenCalled();
  expect(t.upload).toHaveBeenCalledOnce();
  expect(JSON.parse(t.upload.mock.calls[0]![1].body)).toMatchObject({
    text: expect.stringContaining('{"name":"sample.txt","text":"sample"}'),
    images: [{ mimeType: "image/png" }], keepDecisions: false,
  });
  await vi.waitFor(() => expect(t.field().value).toBe(""));
  expect(t.host.textContent).not.toContain("sample.txt");
  expect(t.host.querySelector("img")).toBeNull();
});

it("keeps a 33 KB project document when a broken attachment is removed and sends the marker only on request", async () => {
  const t = fixture();
  const project = t.store.createProject("Sample project", { createLead: true });
  t.render(project.id);
  t.type("Read this");
  expect(t.host.querySelector('[aria-label="Attach"]')).toBeTruthy();
  const contents = "a".repeat(32990) + "marker8345";
  const document = Object.assign(new File([contents], "review.md"), { arrayBuffer: async () => new TextEncoder().encode(contents).buffer });
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", { value: { files: [document, new File(["bad"], "broken.unknown")], types: ["Files"] } });
  flushSync(() => t.field().dispatchEvent(drop));
  expect(drop.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(t.host.textContent).toContain("33,000"));
  expect(t.host.textContent).toContain("broken.unknown");
  expect(t.button().disabled).toBe(true);
  t.submit();
  expect(t.send).not.toHaveBeenCalled();
  flushSync(() => t.host.querySelector<HTMLButtonElement>('[aria-label="Remove broken.unknown"]')!.click());
  expect(t.button().disabled).toBe(false);
  expect(t.field().value).toBe("Read this");
  t.submit();
  expect(t.send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("marker8345"));
  expect(t.upload).not.toHaveBeenCalled();
});

it("previews and replaces one document in a pasted batch without sending a different file", async () => {
  const t = fixture();
  const file = (name: string, value: string) => Object.assign(new File([value], name), {
    arrayBuffer: async () => new TextEncoder().encode(value).buffer,
  });
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { files: [file("one.txt", "<b>old</b>"), file("two.md", "# Keep")] } });
  flushSync(() => t.field().dispatchEvent(paste));
  await vi.waitFor(() => expect(t.button().disabled).toBe(false));
  const press = (label: string) => flushSync(() => t.host.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!.click());
  press("Preview one.txt");
  expect(t.host.querySelector("pre")?.textContent).toBe("<b>old</b>");
  expect(t.host.querySelector("pre b")).toBeNull();
  press("Replace one.txt");
  const input = t.host.querySelector<HTMLInputElement>('.composer-attachments input[type="file"]')!;
  Object.defineProperty(input, "files", { value: [file("new.txt", "Updated")] });
  flushSync(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() => expect(t.button().disabled).toBe(false));
  expect(t.host.textContent).not.toContain("one.txt");
  expect(t.send).not.toHaveBeenCalled();
  t.submit();
  expect(t.send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"name":"new.txt","text":"Updated"'));
  expect(t.send).toHaveBeenCalledWith(expect.stringContaining('"name":"two.md","text":"# Keep"'));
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
