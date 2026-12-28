// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { PrivateNote } from "./PrivateNote.js";

it("private note: leaving right after typing saves it, and a change from outside shows up", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const notes = new Map([["p1", "Old"], ["p2", ""]]);
  const listeners = new Set<() => void>();
  const client = {
    objectRevision: 0,
    subscribeObjects: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
    customers: async (q: { op: string; id: string; body?: string }) => {
      if (q.op === "saveNote" && q.body !== undefined) notes.set(q.id, q.body);
      return { body: notes.get(q.id) ?? "", agents: false };
    },
  };
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const show = (id: string) => flushSync(() => root.render(<PrivateNote client={client as unknown as StoreClient} personID={id} name="Anna" />));
  const area = () => host.querySelector("textarea")!;
  const type = (v: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area(), v);
    area().dispatchEvent(new Event("input", { bubbles: true }));
  });
  show("p1");
  await vi.waitFor(() => expect(area().value).toBe("Old"));
  notes.set("p1", "Old\n\nFrom the merged person");
  client.objectRevision++;
  flushSync(() => { for (const f of listeners) f(); });
  await vi.waitFor(() => expect(area().value).toBe("Old\n\nFrom the merged person"));

  type("Typed just now");
  show("p2");
  await vi.waitFor(() => expect(notes.get("p1")).toBe("Typed just now"));
  await vi.waitFor(() => expect(area().value).toBe(""));
  type("For p2");
  root.unmount();
  expect(notes).toEqual(new Map([["p1", "Typed just now"], ["p2", "For p2"]]));
  host.remove();
  vi.unstubAllGlobals();
});

it("private note: what could not be saved when leaving comes back and is saved as soon as it works", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  let down = true;
  let stored = "Old";
  const client = {
    objectRevision: 0,
    subscribeObjects: () => () => {},
    customers: async (q: { op: string; id: string; body?: string }) => {
      if (q.op === "saveNote") { if (down) throw new Error("offline"); if (q.body !== undefined) stored = q.body; }
      return { body: q.id === "p1" ? stored : "", agents: false };
    },
  };
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const show = (id: string) => flushSync(() => root.render(<PrivateNote client={client as unknown as StoreClient} personID={id} name="Anna" />));
  const area = () => host.querySelector("textarea")!;
  show("p1");
  await vi.waitFor(() => expect(area().value).toBe("Old"));
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area(), "Typed offline");
    area().dispatchEvent(new Event("input", { bubbles: true }));
  });
  show("p2");
  await vi.waitFor(() => expect(area().value).toBe(""));
  expect(stored).toBe("Old");
  show("p1");
  await vi.waitFor(() => expect(area().value).toBe("Typed offline"));
  await vi.waitFor(() => expect(host.textContent).toContain("Not saved yet"));
  // Wieder weg, ohne dass jemand zurückkommt: der Versuch im Hintergrund reicht.
  show("p2");
  down = false;
  await vi.waitFor(() => expect(stored).toBe("Typed offline"), { timeout: 4000 });
  root.unmount();
  host.remove();
  vi.unstubAllGlobals();
});

it("private note: typing without a pause is saved on the way", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  let stored = "";
  const client = { objectRevision: 0, subscribeObjects: () => () => {}, customers: async (q: { op: string; body?: string }) => { if (q.op === "saveNote" && q.body !== undefined) stored = q.body; return { body: stored, agents: false }; } };
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  flushSync(() => root.render(<PrivateNote client={client as unknown as StoreClient} personID="p1" name="Anna" />));
  await vi.waitFor(() => expect(host.querySelector("textarea")).toBeTruthy());
  vi.useFakeTimers();
  try {
    let text = "";
    for (let i = 0; i < 30; i++) {
      text += "word ";
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(host.querySelector("textarea"), text);
        host.querySelector("textarea")!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(stored.length).toBeGreaterThan(80);
    await vi.advanceTimersByTimeAsync(800);
    expect(stored).toBe(text);
  } finally { vi.useRealTimers(); root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});
