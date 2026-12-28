// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { NativeFormHandlers } from "./nativeForm.js";

let on: NativeFormHandlers;
vi.mock("./nativeForm.js", () => ({ useNativeForm: (_: unknown, handlers: NativeFormHandlers) => { on = handlers; } }));
const { NativeSavedSearch } = await import("./NativeSavedSearch.js");

it("zwei rasche Änderungen einer Regel gelten beide (B5-013)", async () => {
  const saveSearch = vi.fn(() => Promise.resolve()), root = createRoot(document.createElement("div"));
  const s = { accounts: [], folders: [], selection: {} } as never;
  flushSync(() => root.render(<NativeSavedSearch input={{ name: "Bills", q: "invoice" }} s={s} store={{ saveSearch } as never} />));
  // Ohne dass dazwischen gezeichnet wurde.
  flushSync(() => { on.set!("read", true); on.set!("flag", true); on.set!("to", "archive"); });
  await on.save!();
  expect(saveSearch).toHaveBeenCalledWith(expect.objectContaining({ apply: { read: true, flag: true, to: "archive" } }));
  root.unmount();
});
