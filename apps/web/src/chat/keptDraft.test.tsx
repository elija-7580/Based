// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Composer } from "../components/Composer.js";
import { fillComposer } from "./ChatTools.js";
import { keptDraft, useKeptDraft } from "./keptDraft.js";

it("keeps the unsent text per chat, across a reload and without storage", async () => {
  keptDraft("a").write("half a thought");
  expect(keptDraft("b").read()).toBe("");
  expect(keptDraft("a").read()).toBe("half a thought");
  vi.resetModules();
  expect((await import("./keptDraft.js")).keptDraft("a").read()).toBe("half a thought");
  keptDraft("a").write("");
  expect(keptDraft("a").read()).toBe("");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("private mode"); });
  keptDraft("a").write("still here");
  expect(keptDraft("a").read()).toBe("still here");
});

it("puts the text back into the field once editing ended, sent or cancelled", async () => {
  vi.restoreAllMocks();
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  let stored!: () => void, editing = true;
  const View = () => {
    useKeptDraft("c", "field", editing, "chat");
    return <Composer inputID="field" draftKey="c" showDetails={false} onSubmit={() => new Promise<void>((r) => { stored = r; })} />;
  };
  const render = () => flushSync(() => root.render(<View />));
  const field = () => host.querySelector("textarea")!;
  try {
    render();
    keptDraft("c").write("half a thought");
    flushSync(() => fillComposer("field", "First question, sharper"));
    flushSync(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(field().value, "stays until it is stored").toBe("First question, sharper");
    editing = false;
    render();
    stored();
    await vi.waitFor(() => expect(field().value).toBe("half a thought"));
    await new Promise((r) => setTimeout(r, 20));
    expect(field().value).toBe("half a thought");
    expect(keptDraft("c").read()).toBe("");
  } finally { root.unmount(); host.remove(); }
});

it("keeps what was typed while the edit was being saved", async () => {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  let editing = true, typed = "";
  const View = () => {
    useKeptDraft("d", "field-d", editing, "chat", () => typed);
    return <Composer inputID="field-d" draftKey="d" showDetails={false} onSubmit={() => undefined} />;
  };
  try {
    flushSync(() => root.render(<View />));
    keptDraft("d").write("half a thought");
    typed = "one more thing";
    flushSync(() => fillComposer("field-d", typed));
    editing = false;
    flushSync(() => root.render(<View />));
    await vi.waitFor(() => expect(host.querySelector("textarea")!.value).toBe("half a thought\n\none more thing"));
    expect(keptDraft("d").read()).toBe("");
  } finally { root.unmount(); host.remove(); }
});
