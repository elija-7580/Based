// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { addMeetingContext, blockCommands as cmd, meetingInfo, MemoryPersistence, plainText, setMeetingTitle, WorkspaceStore, type Block, type Database, type WireRecord } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import type { NativeForm } from "./nativeForm.js";
import { useNativeThings } from "./NativeThings.js";

const tex = vi.hoisted(() => ({ load: async () => undefined as void }));
vi.mock("../equation.js", () => ({ loadTeX: () => tex.load(), renderTeX: (t: string) => (t.includes("{{") ? { error: "Expected }" } : { html: t }) }));

type Screens = { act(part: string, name: string, ...values: unknown[]): unknown };
const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens?: Screens };
const block = (id: string, type: string, parent: string, sk: string, more: Partial<Block> = {}): WireRecord =>
  ({ kind: "block", data: { id, type, parent, sk, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" }, ...more } as Block });
let form: NativeForm | null = null;
let end: () => void = () => undefined;

beforeEach(() => {
  form = null;
  tex.load = async () => undefined;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { part?: string; model: NativeForm | null }) => { if (m.part === "form") form = m.model; return true; } } } };
});
afterEach(() => { end(); end = () => undefined; delete shell.webkit; delete shell.basedShell; });

/** React führt seine Effekte aus, und die Hülle hört davon. */
const settle = () => new Promise((r) => setTimeout(r, 25));

function mount(client: Partial<StoreClient> = {}) {
  let now = 1000, out: ReturnType<typeof useNativeThings>;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([
    block("P", "page", "w", "a0", { text: "Page" }), block("Q", "page", "w", "a1", { text: "Other" }), block("q", "equation", "b:P", "a0", { props: { expression: "a" } }), block("h", "code", "b:P", "a1", { text: "", props: { language: "html" } }),
    block("m", "meeting", "b:P", "a2", { text: "Kickoff" }), block("e", "text", "b:P", "a3", { text: "" }), block("k", "bookmark", "b:P", "a4"),
    { kind: "database", data: { id: "D", blockID: "d", title: "Tasks", properties: [], createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" } } as unknown as Database },
  ]), node: "n", now: () => (now += 10) });
  const root = createRoot(document.createElement("main"));
  const Host = ({ readOnly }: { readOnly: boolean }) => {
    out = useNativeThings({ client: { listDatabases: async () => [], includeDatabase: async () => true, ...client } as unknown as StoreClient, store, pageID: "P", readOnly, later: () => undefined, open: () => undefined, web: () => undefined });
    return null;
  };
  const show = (readOnly = false) => flushSync(() => root.render(<Host readOnly={readOnly} />));
  show();
  end = () => flushSync(() => root.unmount());
  const act = async (name: string, ...values: unknown[]) => { shell.basedScreens!.act("form", name, ...values); await settle(); };
  const tap = async (id: string, what = "tap", value?: string) => { await out.on.thing(id, what, value); await settle(); };
  return { store, show, act, tap, linkDatabase: (after: string) => out.linkDatabase(after, true), text: (id: string) => plainText(store.blocks.get(id)!.text), tex: () => store.blocks.get("q")!.props?.expression, value: () => (form?.sections[0]?.items[0] as { value?: string } | undefined)?.value };
}

it("speichert Quelltext Zeichen für Zeichen", async () => {
  const t = mount(), code = "<p title=\"Sie sagt „Ja“\">A—B ’s</p>";
  await t.tap("h");
  await t.act("set", "text", code);
  await t.act("save");
  expect(t.text("h")).toBe(code);
  expect(form).toBeNull();
});

it("lässt „Done“ ohne eigene Änderung stehen, was ein anderes Gerät inzwischen schrieb", async () => {
  const t = mount();
  await t.tap("q");
  cmd.setBlockProps(t.store, ["q"], { expression: "b" });
  await t.act("save");
  expect(form).toBeNull();
  expect(t.tex()).toBe("b");
  await t.tap("m");
  setMeetingTitle(t.store, "m", "Review");
  await t.act("save");
  expect(form).toBeNull();
  expect(t.text("m")).toBe("Review");
});

it("ersetzt eine fremde Änderung erst nach einem zweiten „Done“, auch wenn sie beim Prüfen der Formel kam", async () => {
  const t = mount();
  await t.tap("m");
  await t.act("set", "text", "Mine");
  setMeetingTitle(t.store, "m", "Theirs");
  await t.act("save");
  expect(form?.error).toContain("changed somewhere else");
  expect(t.text("m")).toBe("Theirs");
  await t.act("save");
  expect(t.text("m")).toBe("Mine");
  await t.tap("q");
  await t.act("set", "text", "c");
  tex.load = async () => { tex.load = async () => undefined; cmd.setBlockProps(t.store, ["q"], { expression: "b" }); };
  await t.act("save");
  expect(t.tex()).toBe("b");
  expect(form?.error).toContain("changed somewhere else");
  await t.act("save");
  expect(t.tex()).toBe("c");
});

it("hebt den Entwurf auf, wenn die Seite währenddessen gesperrt wird", async () => {
  const t = mount();
  for (const [id, what] of [["h", "tap"], ["m", "contextNote"]] as const) {
    await t.tap(id, what);
    await t.act("set", "text", "Entwurf 7");
    t.show(true);
    await settle();
    expect(form).toBeNull();
    t.show(false);
    await t.tap(id, what);
    expect(t.value()).toBe("Entwurf 7");
    // Wer selbst schließt, will ihn nicht mehr.
    await t.act("close");
    await t.tap(id, what);
    expect(t.value()).toBe("");
    await t.act("close");
  }
});

it("nimmt als Lesezeichen nur Adressen, die es zeigen kann", async () => {
  const t = mount(), url = () => t.store.blocks.get("k")!.props?.url;
  await t.tap("k");
  await t.act("set", "text", "mailto:a@example.org");
  await t.act("save");
  expect(form?.error).toContain("Enter a web address");
  expect(url()).toBeUndefined();
  await t.act("set", "text", "example.org:8080/a");
  await t.act("save");
  expect(form).toBeNull();
  expect(url()).toBe("https://example.org:8080/a");
});

it("lässt nach einer gescheiterten Suche nichts von der vorigen stehen und sucht noch einmal", async () => {
  let down = true;
  const t = mount({ listDatabases: async (q: string) => { if (q === "Beta" && down) throw new Error("Offline"); return [{ id: q || "all", title: q + " Tasks" }] as never; } });
  flushSync(() => t.linkDatabase("e"));
  await t.act("search", "Alpha");
  const ids = () => form!.sections.flatMap((s) => s.items.map((i) => i.id));
  await vi.waitFor(() => expect(ids()).toEqual(["Alpha"]));
  await t.act("search", "Beta");
  await vi.waitFor(() => expect(ids()).toEqual(["lost", "search:again"]));
  down = false;
  await t.act("press", "search:again");
  await vi.waitFor(() => expect(ids()).toEqual(["Beta"]));
});

it("schließt das Blatt erst, wenn die Datenbank da ist, und lässt es noch einmal versuchen", async () => {
  let ready: (ok: boolean) => void = () => undefined;
  const t = mount({ listDatabases: async () => [{ id: "X", title: "Far" }] as never, includeDatabase: () => new Promise<boolean>((done) => { ready = done; }) });
  flushSync(() => t.linkDatabase("e"));
  await settle();
  const before = t.store.blocks.size;
  await t.act("press", "X");
  expect(form).toMatchObject({ id: "thing-database", busy: true });
  ready(false);
  await settle();
  expect(form?.busy).toBeUndefined();
  expect(form?.error).toContain("couldn’t be loaded");
  // Abgebrochen heißt abgebrochen, auch wenn sie danach noch kommt.
  await t.act("press", "X");
  await t.act("close");
  ready(true);
  await settle();
  expect(form).toBeNull();
  expect(t.store.blocks.size).toBe(before);
});

it("zeigt eine Notiz aus dem Kontext ganz, auch auf einer gesperrten Seite", async () => {
  const t = mount();
  addMeetingContext(t.store, "m", { kind: "text", text: "Start\nTor 7" });
  const item = meetingInfo(t.store, "m")!.context![0]!.id;
  t.show(true);
  await t.tap("m", "chip", item);
  expect(form?.sections[0]?.items[0]).toMatchObject({ kind: "words", label: "Start\nTor 7" });
  await t.act("close");
  expect(form).toBeNull();
});

it("legt die verknüpfte Datenbank nicht auf einer anderen Seite an", async () => {
  let ready: (ok: boolean) => void = () => undefined;
  const t = mount({ includeDatabase: () => new Promise<boolean>((done) => { ready = done; }) });
  t.store.transact("Forget", (tx) => tx.remove("database:D"));
  flushSync(() => t.linkDatabase("e"));
  await t.act("press", "D");
  t.store.transact("Move", (tx) => tx.update("e", (b) => { b.parent = "b:Q"; }));
  const before = t.store.blocks.size;
  ready(true);
  await settle();
  expect(t.store.blocks.size).toBe(before);
  expect(t.store.children("b:Q")).toEqual(["e"]);
});
