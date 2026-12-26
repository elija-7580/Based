// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Composer } from "./Composer.js";
import type { SpeechInput } from "./dictation.js";

function mount() {
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const onSubmit = vi.fn(), onPick = vi.fn();
  const render = () => flushSync(() => root.render(<Composer draftKey="dictation-test" showDetails={false}
    onSubmit={onSubmit} onPick={onPick}
    options={{ compute: [{ name: "A", desc: "First", icon: "model" }, { name: "B", desc: "Second", icon: "model" }] }}
    picked={{ compute: "B" }} />));
  return {
    host, onSubmit, onPick, render,
    tap: (selector: string) => flushSync(() => host.querySelector<HTMLButtonElement>(selector)!.click()),
    unmount() { root.unmount(); host.remove(); vi.unstubAllGlobals(); sessionStorage.clear(); },
  };
}

it("opens the selected model, supports arrows and returns focus after selection", () => {
  const app = mount();
  try {
    app.render();
    app.tap('[data-option="compute"]');
    const list = app.host.querySelector('[role="listbox"]')!;
    expect(list.getAttribute("aria-label")).toBe("Model");
    expect(document.activeElement?.getAttribute("aria-selected")).toBe("true");
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowUp" }));
    expect(document.activeElement?.textContent).toContain("First");
    flushSync(() => (document.activeElement as HTMLButtonElement).click());
    expect(app.onPick).toHaveBeenCalledWith("compute", "A");
    expect(document.activeElement?.getAttribute("data-option")).toBe("compute");
    expect(app.host.querySelector('[role="listbox"]')).toBeNull();
  } finally { app.unmount(); }
});

it("requires an explicit first start, inserts only confirmed speech and leaves sending to the user", () => {
  const app = mount();
  const start = vi.fn();
  let api: SpeechInput | undefined;
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("SpeechRecognition", class {
    constructor() { api = this as unknown as SpeechInput; }
    start = start;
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
    flushSync(() => {
      api!.onresult?.({ results: [{ 0: { transcript: "Bilder auswählen" }, isFinal: true }] });
      api!.onend?.();
    });
    expect(field.value).toBe("Bilder auswählen");
    expect(app.onSubmit).not.toHaveBeenCalled();
    app.tap('[type="submit"]');
    expect(app.onSubmit).toHaveBeenCalledExactlyOnceWith("Bilder auswählen");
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
