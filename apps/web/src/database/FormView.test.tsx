// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „Response submitted“ steht erst da, wenn die Antwort sicher ist. Ein Gast hat keinen Speicher: Bei ihm heißt das, dass
// der Server sie hat.
import { createDatabase, MemoryPersistence, plainText, WorkspaceStore, type DatabaseView } from "@based/core";
import { setQuestionRequired, type FormRenderProps } from "@based/database-ui";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StatusInfo } from "../worker/protocol.js";

let status: Partial<StatusInfo>;
const listeners = new Set<() => void>();
const client = {
  subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
  getState: () => ({ status }), settled: async () => undefined, command: async () => "",
};
vi.mock("../editorSlot.js", () => ({ editorClient: () => client }));
const { FormView } = await import("./FormView.js");

let host: HTMLElement, root: Root;
beforeEach(() => { vi.useFakeTimers(); host = document.createElement("main"); document.body.append(host); root = createRoot(host); });
afterEach(() => { flushSync(() => root.unmount()); host.remove(); listeners.clear(); vi.useRealTimers(); });
const now = (s: Partial<StatusInfo>) => flushSync(() => { status = s; for (const f of listeners) f(); });
const wait = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); flushSync(() => undefined); };
const says = () => ["Response submitted", "Sending your response…", "Not sent yet"].filter((t) => host.textContent!.includes(t));

let made = 0;
let kept: WorkspaceStore, dbID = "";
async function open(locked = false, optional = false) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test" + ++made });
  const { databaseID } = createDatabase(store, { parent: "w", title: "Beds", sampleRows: 0, undoable: false });
  const viewID = [...store.views.values()].find((v) => v.databaseID === databaseID)!.id;
  if (optional) setQuestionRequired(store, viewID, store.databases.get(databaseID)!.properties.find((p) => p.type === "title")!.id, false);
  const view = { ...store.views.get(viewID)!, type: "form" } as DatabaseView;
  kept = store; dbID = databaseID;
  const props = { store, db: store.databases.get(databaseID)!, view, locked, responses: 0 } as unknown as FormRenderProps;
  flushSync(() => root.render(<FormView {...props} />));
  const button = (name: string) => [...host.querySelectorAll<HTMLElement>("button, [role=radio], [role=tab]")].find((b) => b.textContent!.trim() === name);
  if (!locked) flushSync(() => button("Fill out")!.click());
  return () => {
    const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>("form input, form textarea")!;
    flushSync(() => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, "value")!.set!.call(field, "Two beds"); field.dispatchEvent(new Event("input", { bubbles: true })); });
    flushSync(() => host.querySelector("form")!.requestSubmit());
  };
}

it("Gast ohne Leitung: „Not sent yet“, bis der Server die Antwort hat", async () => {
  now({ state: "memory", persistent: false, sync: "synced" });
  const submit = await open();
  submit();
  expect(says()).toEqual(["Sending your response…"]);
  now({ state: "memory", persistent: false, sync: "offline", unsent: true });
  await wait(0);
  expect(says()).toEqual(["Not sent yet"]);
  now({ state: "memory", persistent: false, sync: "synced" });
  await wait(0);
  expect(says()).toEqual(["Response submitted"]);
  // Was danach noch unterwegs ist, gehört nicht zu dieser Antwort.
  now({ state: "memory", persistent: false, sync: "syncing", unsent: true });
  expect(says()).toEqual(["Response submitted"]);
});

it("auch die nächste Antwort nach dem geschlossenen Dank ist erst da, wenn der Server sie hat", async () => {
  now({ state: "memory", persistent: false, sync: "synced" });
  const submit = await open();
  submit();
  await wait(0);
  expect(says()).toEqual(["Response submitted"]);
  flushSync(() => host.querySelector<HTMLElement>("form button[aria-label^=Dismiss]")!.click());
  expect(says()).toEqual([]);
  now({ state: "memory", persistent: false, sync: "offline" });
  submit();
  now({ state: "memory", persistent: false, sync: "offline", unsent: true });
  await wait(0);
  expect(says()).toEqual(["Not sent yet"]);
  now({ state: "memory", persistent: false, sync: "synced" });
  await wait(0);
  expect(says()).toEqual(["Response submitted"]);
});

it("schweigt die Leitung nur, steht nach drei Sekunden dasselbe da", async () => {
  now({ state: "memory", persistent: false, sync: "synced" });
  const submit = await open();
  submit();
  now({ state: "memory", persistent: false, sync: "syncing", unsent: true });
  await wait(2900);
  expect(says()).toEqual(["Sending your response…"]);
  await wait(200); await wait(50);
  expect(says()).toEqual(["Not sent yet"]);
});

it("auf einem Gerät mit Speicher ist die Antwort sofort sicher, auch offline", async () => {
  now({ state: "offline", persistent: true });
  const submit = await open();
  submit();
  expect(says()).toEqual(["Response submitted"]);
});

it("wer nur ansehen darf, erfährt, dass er nicht absenden kann", async () => {
  now({ state: "memory", persistent: false });
  await open(true);
  expect(host.textContent).toContain("You can view this form, but not submit it.");
});

it("ohne Pflichtfrage legt ein Doppelklick auf Submit keine leere zweite Antwort an; später geht eine leere wieder", async () => {
  now({ state: "local", persistent: true });
  const submit = await open(false, true);
  const again = () => flushSync(() => host.querySelector("form")!.requestSubmit());
  const texts = () => [...kept.blocks.values()].filter((b) => b.parent === "d:" + dbID).map((b) => plainText(b.text));
  submit();
  await wait(150);
  again();
  expect(texts()).toEqual(["Two beds"]);
  expect(says()).toEqual(["Response submitted"]);
  await wait(1000);
  again();
  expect(texts()).toEqual(["Two beds", ""]);
});
