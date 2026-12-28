// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { foldTranscript, type CliSession, type TranscriptItem } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import type { NativeParts, TurnsPatch } from "./nativeScreens.js";

const cli = vi.hoisted(() => ({ list: [] as unknown[], items: [] as unknown[] }));
vi.mock("../coding/CliChats.js", async (original) => ({
  ...await original<object>(), useCliChats: () => ({ connection: {}, list: cli.list }),
  useCliTranscript: () => ({ items: cli.items, origin: "Codex", retry: () => {}, copy: () => {}, resume: () => {} }),
}));
const { NativeChats, NativeCliChat } = await import("./NativeChat.js");
const { NativeProjectChat } = await import("./NativeProjectChat.js");

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
const session = (n: number) => ({ tool: "codex", id: "s" + n, title: "Session " + n, cwd: "/x", updatedAt: n }) as unknown as CliSession;
const nothing = () => {};
let root: Root, list: NativeParts["list"] | undefined, turns: TurnsPatch[];

beforeEach(() => {
  list = undefined;
  turns = [];
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: unknown }) => {
    if (m.part === "list") list = m.model as NativeParts["list"];
    if (m.part === "turns") turns.push(m.model as TurnsPatch);
    return Promise.resolve();
  } } } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { flushSync(() => root.unmount()); });

it("„Mehr“ holt auch die Gespräche aus Claude Code und Codex", async () => {
  cli.list = Array.from({ length: 41 }, (_, i) => session(i));
  const state = {}, client = { subscribe: () => nothing, getState: () => state } as unknown as StoreClient;
  flushSync(() => root.render(<NativeChats client={client} chats={[]} active={{}} current={undefined} actions={{} as never} onTalk={nothing} onOpen={nothing} onRename={async () => {}} onDelete={nothing} onNew={nothing} onCli={nothing} />));
  const rows = () => list!.sections.find((s) => s.id === "coding")!.rows;
  await vi.waitFor(() => expect(rows()).toHaveLength(40));
  expect(list!.more).toBe(true);
  shell.basedScreens.act("list", "more");
  await vi.waitFor(() => expect(rows().at(-1)!.id).toBe("codex:s40"));
  expect(list!.more).toBeUndefined();
});

it("ein Gespräch aus dem Terminal zeigt den Code eines Artefakts, und eine lange Ausgabe gibt es ganz", async () => {
  cli.items = foldTranscript([
    { type: "userMessage", text: "Go" }, { type: "toolUse", id: "t1", name: "Bash", input: { command: "ls" } }, { type: "toolResult", id: "t1", output: "x".repeat(4001) + "END", isError: false },
    { type: "text", text: "Here.\n\n```html\n<!doctype html><title>Budget</title><p>Hi</p>\n```" }, { type: "result", text: "Here.", isError: false },
  ] as never).items as TranscriptItem[];
  flushSync(() => root.render(<NativeCliChat session={session(1)} connection={{} as never} onBack={nothing} />));
  const answer = () => turns.flatMap((t) => t.set).findLast((t) => t.kind === "answer")!, step = () => answer().pieces!.flatMap((p) => p.steps ?? [])[0]!;
  await vi.waitFor(() => expect(answer().pieces!.flatMap((p) => p.blocks ?? []).map((b) => b.kind)).toContain("code"));
  expect(answer().pieces!.some((p) => p.artifact)).toBe(false);
  expect([step().cut, step().output!.length]).toEqual([true, 4000]);
  shell.basedScreens.act("chat", "whole", answer().id, step().id);
  await vi.waitFor(() => expect(step().output!.endsWith("END")).toBe(true));
  expect(step().cut).toBeUndefined();
});

it("auch ein leeres Projekt sagt, dass nichts da ist: Sonst bliebe der Verlauf davor stehen", async () => {
  const snap = { projects: [{ id: "p", name: "Launch", data: { status: "paused" } }], tasks: [], runs: [], agents: [] } as never;
  flushSync(() => root.render(<NativeProjectChat snap={snap} projectID="p" entries={[]} status="Paused" history={{} as never} choose={nothing} />));
  await vi.waitFor(() => expect(turns).toEqual([{ page: "project", chat: "project:p", order: [], set: [] }]));
});
