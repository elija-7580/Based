// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createMeeting, createPage, MemoryPersistence, replaceTranscript, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { CallScreen } from "./CallScreen.js";
import { CallsScreen } from "./CallsScreen.js";

const recorder = vi.hoisted(() => ({ state: { recording: false, meetingID: undefined as string | undefined, summarizing: [], processing: [] }, startOnPage: vi.fn(async () => true) }));
vi.mock("../editorSlot.js", () => ({ meetingHost: () => ({
  subscribe: () => () => {}, getState: () => recorder.state, canRecord: () => true, hasTranscriber: () => true, hasSummaryEngine: () => true, summaryAvailable: () => true, errorFor: () => undefined, startOnPage: recorder.startOnPage,
}) }));
vi.mock("../shell/ai.js", async (original) => ({ ...(await original<object>()), aiEnabled: () => true }));
vi.mock("../components/Connected.js", () => ({ Connected: () => null }));
vi.mock("./CallsSidebar.js", () => ({ CallsSidebar: () => null }));

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let host: HTMLElement, root: Root, store: WorkspaceStore, id: string, pageID: string;
const command = vi.fn(async () => ({ ok: true }));
const showNotice = vi.fn();
const navigate = vi.fn();
let created: ((made: object) => void) | undefined;
const client = {
  objectRevision: 0, subscribeObjects: () => () => {}, subscribe: () => () => {}, getState: () => ({}),
  openPage: async () => ({ store, close() {} }),
  calls: (q: { op: string }) => q.op === "create" ? new Promise((r) => { created = r; }) : Promise.resolve(q.op === "get" ? { pageID, kind: "meeting" } : []),
  command, showNotice,
} as unknown as StoreClient;
const shell = (state: string) => ({ ready: true, titles: new Map(), status: { state } }) as unknown as ShellState;
const call = (state: string) => flushSync(() => root.render(<CallScreen client={client} state={shell(state)} callID={id} onNavigate={navigate} onOpenPage={() => {}} />));
const list = (state: string) => flushSync(() => root.render(<CallsScreen client={client} state={shell(state)} onNavigate={navigate} onOpenPage={() => {}} />));
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name) || b.textContent?.startsWith(name));
const press = (key: string) => flushSync(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  pageID = createPage(store, { title: "Planning" });
  id = createMeeting(store, { parent: "b:" + pageID, title: "Planning", info: { status: "done" } });
  replaceTranscript(store, id, [{ id: "1", s: 0, e: 2, t: "Hello" }]);
  recorder.state = { ...recorder.state, recording: false, meetingID: undefined };
  for (const f of [command, showNotice, navigate, recorder.startOnPage]) f.mockClear();
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
  Object.assign(proto, { showModal, close });
  vi.unstubAllGlobals();
});

it("Nur Lesen: kein Umbenennen, Löschen oder Zusammenfassen, auch nicht über die Tasten; Exportieren bleibt", async () => {
  call("ready");
  await vi.waitFor(() => expect(button("Generate summary")).toBeTruthy());
  expect(button("Edit attendees")).toBeTruthy();
  flushSync(() => button("More")!.click());
  expect(button("Rename")).toBeTruthy();
  expect(button("Delete")).toBeTruthy();

  root.unmount();
  root = createRoot(host);
  call("ready");
  await vi.waitFor(() => expect(button("Generate summary")).toBeTruthy());
  press(ACTION_KEYS.edit);
  expect(document.querySelector('[data-testid="call-rename"]')).toBeTruthy();

  root.unmount();
  root = createRoot(host);
  call("readonly");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No summary yet."));
  expect(button("Generate summary")).toBeUndefined();
  press(ACTION_KEYS.edit);
  press(ACTION_KEYS.remove);
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(document.querySelector('[data-testid="call-rename"]')).toBeNull();
  flushSync(() => button("More")!.click());
  expect(button("Export transcript")).toBeTruthy();
  expect([...document.querySelectorAll("[role=menuitem]")].filter((m) => /^(Rename|Delete|Import)/.test(m.textContent ?? ""))).toEqual([]);
});

it("wird der Workspace zu „nur Lesen“, schließt das offene Formular der Teilnehmer", async () => {
  call("ready");
  await vi.waitFor(() => expect(button("Edit attendees")).toBeTruthy());
  flushSync(() => button("Edit attendees")!.click());
  expect(document.querySelector('[data-testid="call-attendees"]')).toBeTruthy();
  call("readonly");
  expect(document.querySelector('[data-testid="call-attendees"]')).toBeNull();
});

it("Löschen fragt nach; beginnt währenddessen eine Aufnahme, bleibt das Meeting", async () => {
  call("ready");
  await vi.waitFor(() => expect(button("More")).toBeTruthy());
  flushSync(() => button("More")!.click());
  flushSync(() => button("Delete")!.click());
  const confirm = () => [...document.querySelectorAll<HTMLElement>("dialog button, [role=alertdialog] button")].find((b) => b.textContent?.startsWith("Delete"));
  await vi.waitFor(() => expect(confirm()).toBeTruthy());
  recorder.state = { ...recorder.state, recording: true, meetingID: id };
  flushSync(() => confirm()!.click());
  await vi.waitFor(() => expect(showNotice).toHaveBeenCalledWith("Stop the recording before you delete it."));
  expect(command).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
});

it("Liste: nur Lesen legt nichts an; wer weggeht, bevor die Notiz da ist, wird weder zurückgeholt noch aufgenommen", async () => {
  list("readonly");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No meetings yet"));
  expect(button("New meeting")).toBeUndefined();

  list("ready");
  flushSync(() => button("New meeting")!.click());
  flushSync(() => button("Record a meeting")!.click());
  expect(created).toBeTruthy();
  root.unmount();
  created!({ id, pageID });
  await new Promise((r) => setTimeout(r, 20));
  expect(navigate).not.toHaveBeenCalled();
  expect(recorder.startOnPage).not.toHaveBeenCalled();
  root = createRoot(host);
});
