// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { createOverlay, Shown, type Overlay } from "./overlay.js";

it("Öffnen und Schließen zeichnet nur die Einblendung, neue Werte der App kommen trotzdem an", () => {
  const host = document.createElement("div"), root = createRoot(host);
  let apps = 0, setTitle: (t: string) => void = () => undefined, overlay: Overlay | undefined;
  function App() {
    apps++;
    const [title, set] = useState("one");
    const [open] = useState(createOverlay);
    setTitle = set;
    overlay = open;
    return <Shown when={open}>{() => <p>{title}</p>}</Shown>;
  }
  try {
    flushSync(() => root.render(<App />));
    expect([host.textContent, apps]).toEqual(["", 1]);
    flushSync(() => overlay!.set((v) => !v));
    expect([host.textContent, apps]).toEqual(["one", 1]);
    flushSync(() => setTitle("two"));
    expect([host.textContent, apps]).toEqual(["two", 2]);
    flushSync(() => { overlay!.set(true); overlay!.set(false); });
    expect([host.textContent, apps]).toEqual(["", 2]);
  } finally { root.unmount(); }
});
