// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { BasedPicker } from "@based/ui/astryx";
import { PictureDraft } from "./PictureDraft.js";
import { Composer } from "./Composer.js";
import { ModelSetupButton } from "./ModelState.js";
import type { SpeechInput } from "./dictation.js";

function mount() {
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const onSubmit = vi.fn();
  const render = (modelPicker?: ReactNode) => flushSync(() => root.render(<Composer draftKey="dictation-test" showDetails={false} modelPicker={modelPicker}
    onSubmit={onSubmit} permission={<BasedPicker label="Permission" brief value="b" onChange={() => undefined}
      options={[{ id: "a", label: "Ask every time", short: "Ask always" }, { id: "b", label: "Ask before edits", short: "Ask first" }]} />} />));
  return {
    host, onSubmit, render,
    tap: (selector: string) => flushSync(() => host.querySelector<HTMLButtonElement>(selector)!.click()),
    unmount() { root.unmount(); host.remove(); vi.unstubAllGlobals(); sessionStorage.clear(); },
  };
}

it("draws no menu of its own: the permission is the shared picker, named in full and short where space is tight", () => {
  const app = mount();
  try {
    app.render();
    const button = app.host.querySelector<HTMLButtonElement>(".composer-permission .based-picker button")!;
    expect(button.getAttribute("aria-label") ?? button.textContent).toContain("Permission: Ask before edits");
    expect(button.querySelector(".based-picker-full")?.textContent).toBe("Ask before edits");
    expect(button.querySelector(".based-picker-short")?.textContent).toBe("Ask first");
    expect(app.host.querySelector(".popover, .pill")).toBeNull();
  } finally { app.unmount(); }
});

it("⌘⇧M reaches the setup while there is no model to choose", () => {
  const app = mount(), setup = vi.fn();
  try {
    app.render(<ModelSetupButton onSetup={setup} />);
    flushSync(() => app.host.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "m", metaKey: true, shiftKey: true, bubbles: true })));
    expect(setup).toHaveBeenCalledOnce();
  } finally { app.unmount(); }
});

it("requires an explicit first start, inserts only confirmed speech and leaves sending to the user", async () => {
  const app = mount();
  const start = vi.fn();
  let api: SpeechInput | undefined;
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("SpeechRecognition", class {
    constructor() { api = this as unknown as SpeechInput; }
    start = start;
    stop = vi.fn();
    abort = vi.fn();
  });
  try {
    app.render();
    const field = app.host.querySelector("textarea")!;
    app.tap('[data-testid="dictate"]');
    expect(start).not.toHaveBeenCalled();
    app.tap(".dictation-status button");
    expect(start).toHaveBeenCalledOnce();
    flushSync(() => api!.onresult?.({ results: [{ 0: { transcript: "Bild" }, isFinal: false }] }));
    expect(field.value).toBe("");
    app.tap('[data-testid="dictate"]');
    flushSync(() => {
      api!.onresult?.({ results: [{ 0: { transcript: "Bilder auswählen" }, isFinal: true }] });
      api!.onend?.();
    });
    expect(field.value).toBe("Bilder auswählen");
    expect(app.onSubmit).not.toHaveBeenCalled();
    app.tap('[type="submit"]');
    expect(app.onSubmit).toHaveBeenCalledExactlyOnceWith("Bilder auswählen");
    await Promise.resolve();
    app.tap('[data-testid="dictate"]');
    expect(start).toHaveBeenCalledTimes(2);
    flushSync(() => api!.onstart!());
    expect(app.host.querySelector(".dictation-meter")).toBeTruthy();
    app.tap(".dictation-status button");
    const mic = app.host.querySelector('[data-testid="dictate"]')!;
    flushSync(() => mic.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })));
    expect(app.host.textContent).toContain("Start dictation");
    expect(start).toHaveBeenCalledTimes(2);
  } finally { app.unmount(); }
});

it("offers keyboard dictation and focuses the draft on unsupported devices", () => {
  const app = mount();
  vi.stubGlobal("isSecureContext", false);
  try {
    app.render();
    app.tap('[data-testid="dictate"]');
    expect(app.host.querySelector(".dictation-status")?.textContent).toContain("keyboard");
    expect(document.activeElement).toBe(app.host.querySelector("textarea"));
    expect(app.onSubmit).not.toHaveBeenCalled();
  } finally { app.unmount(); }
});

it("keeps each conversation's draft to itself when the key changes in place", () => {
  sessionStorage.clear();
  const host = document.body.appendChild(document.createElement("main"));
  const root = createRoot(host);
  const sent = vi.fn((_: string, _text: string) => true);
  const show = (key: string) => flushSync(() => root.render(<Composer draftKey={key} showDetails={false} onSubmit={(text) => sent(key, text)} />));
  const field = () => host.querySelector("textarea")!;
  try {
    show("a");
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "Only for A");
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    show("b");
    expect(field().value).toBe("");
    show("a");
    expect(field().value).toBe("Only for A");
    expect(sent).not.toHaveBeenCalled();
  } finally { root.unmount(); host.remove(); sessionStorage.clear(); }
});

it("previews pasted files, leaves plain text alone and keeps the remaining picture after failure", async () => {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const pictures = new PictureDraft(), send = vi.fn().mockRejectedValueOnce(new Error("Server offline")).mockResolvedValueOnce(undefined);
  const render = (key: string, draft: PictureDraft) => flushSync(() => root.render(
    <Composer draftKey={key} pictures={draft} showDetails={false} busy onSubmit={send} />));
  const paste = (...files: File[]) => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { files } });
    flushSync(() => host.querySelector("textarea")!.dispatchEvent(e));
    return e.defaultPrevented;
  };
  const file = (data: string, type: string) => new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "local", { type });
  const queue = () => flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Queue message"]')!.click());
  try {
    render("a", pictures);
    expect(paste()).toBe(false);
    expect(paste(file("iVBORw0KGgoAAAANSUhEUg==", "image/png"), file("/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==", "image/jpeg"))).toBe(true);
    await vi.waitFor(() => expect(host.querySelectorAll("img")).toHaveLength(2));
    render("b", new PictureDraft());
    expect(host.querySelectorAll("img")).toHaveLength(0);
    render("a", pictures);
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Remove image 1"]')!.click());
    expect(host.querySelector("img")?.src).toContain("image/jpeg");
    expect(send).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    queue();
    await vi.waitFor(() => expect(host.textContent).toContain("Server offline"));
    expect(send).toHaveBeenCalledWith("");
    expect(host.querySelectorAll("img")).toHaveLength(1);
    queue();
    await vi.waitFor(() => expect(host.querySelectorAll("img")).toHaveLength(0));
    expect(paste(file("R0lGODlhAQABAAAA", "image/gif"))).toBe(true);
    expect(host.textContent).toContain("PNG or JPEG");
  } finally { root.unmount(); host.remove(); sessionStorage.clear(); }
});

it("retains the reason for a failed picture send when the first chat ID remounts the composer", async () => {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const pictures = new PictureDraft();
  try {
    const png = new File([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUg=="), c => c.charCodeAt(0))], "a.png", { type: "image/png" });
    await pictures.paste({ clipboardData: { files: [png] }, preventDefault() {} } as unknown as Parameters<PictureDraft["paste"]>[0]);
    pictures.begin("What colour?");
    flushSync(() => root.render(<Composer draftKey="assigned" pictures={pictures} onSubmit={() => false} showDetails={false} />));
    flushSync(() => pictures.finish(false, "Pictures kept"));
    await vi.waitFor(() => expect(host.querySelector("textarea")?.value).toBe("What colour?"));
    expect(host.textContent).toContain("Pictures kept");
    expect(host.querySelectorAll("img")).toHaveLength(1);
  } finally { root.unmount(); host.remove(); sessionStorage.clear(); }
});
