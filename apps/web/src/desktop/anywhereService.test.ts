// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// „Write anywhere“ im Hauptfenster: Ereignisse und Kürzel mit nachgestellter Hülle, Modell und Schwärzen echt.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  listeners: new Map<string, (e: { payload: unknown }) => void>(),
  refuse: "" as string,
  shortcuts: [] as (string | null)[],
  answers: [] as { id: string; text?: string; error?: string }[],
}));
vi.mock("../desktop.js", () => ({ isTauri: () => true, DESKTOP_PREVIEW: false }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (_cmd: string, a: { shortcut: string | null }) => void shell.shortcuts.push(a.shortcut) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, fn: (e: { payload: unknown }) => void) => {
    if (name === shell.refuse) throw new Error("no events");
    shell.listeners.set(name, fn);
    return () => void shell.listeners.delete(name);
  },
  emitTo: async (_to: string, _name: string, a: (typeof shell.answers)[number]) => void shell.answers.push(a),
}));
const chat = vi.hoisted(() => ({ controller: undefined as unknown }));
vi.mock("../chat/load.js", () => ({ loadChatRuntime: async () => ({ chatController: () => chat.controller }) }));

import { BrainClient } from "../brain/client.js";
import { maskPeople, NAMES_UNAVAILABLE, privacyMask } from "../brain/mask.js";
import { BrainChat } from "../brain/runtime.js";
import { brainSettings } from "../brain/settings.js";
import { AiConfig } from "../chat/aiConfig.js";
import { ChatController, type ChatBackend } from "../chat/controller.js";
import { aiSetting } from "../shell/ai.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import type { StoreClient } from "../worker/client.js";
import { ANYWHERE_ASK, ANYWHERE_CANCEL, ANYWHERE_OFF, ANYWHERE_SHORTCUTS, anywhereShortcutError, EMPTY_CONTEXT } from "./anywhere.js";
import { startAnywhereService } from "./anywhereStart.js";

const context = { ...EMPTY_CONTEXT, app: "Mail", text: "Hi, Anna Schmidt here. Mail me: anna@example.org" };
const MEMORY = "About me: married to Jonas Weber.";
let stop: (() => void) | undefined;
let names: () => Promise<string[]>;
let sent: { model: string; body: string }[];
let hold: Promise<void> | undefined;

async function start(model: "openai/away" | "ollama/here") {
  const kv = new Map<string, string>();
  const config = new AiConfig({ storage: { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => void kv.set(k, v) }, secrets: () => secrets, server: () => undefined, mask: privacyMask });
  const secrets = new SecretStore(memoryKV());
  config.setProvider("openai", { models: ["away"] });
  config.setProvider("ollama", { models: ["here"] });
  await config.setKey("openai", "k");
  config.setModel(model);
  const fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { model: string; messages: { content: string }[] };
    sent.push({ model: body.model, body: String(init.body) });
    await hold;
    const name = /<PERSON_\d+>|Anna Schmidt/.exec(body.messages.at(-1)!.content)![0];
    const frame = (delta: object, finish: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    return new Response(frame({ content: `Dear ${name}` }, null) + frame({}, "stop") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  }) as typeof globalThis.fetch;
  const client = { request: async (r: { action: { op: string } }) => (r.action.op === "personNames" ? names() : r.action.op === "personal" ? MEMORY : undefined) } as unknown as StoreClient;
  const controller = new ChatController({ backend: {} as ChatBackend, config, fetch });
  new BrainChat(new BrainClient(client), controller).install();
  chat.controller = controller;
  stop = startAnywhereService(client);
  await vi.waitFor(() => expect(shell.shortcuts.at(-1)).toBe(ANYWHERE_SHORTCUTS[0].id));
}
const redact = (o: { enabled?: boolean; check?: boolean }) => brainSettings().update((s) => ({ ...s, anywhere: true, redact: { ...s.redact, enabled: false, check: false, names: ["Jonas Weber"], ...o } }));
async function ask(id = "1") {
  shell.listeners.get(ANYWHERE_ASK)!({ payload: { id, instruction: "Reply", context } });
  await vi.waitFor(() => expect(shell.answers.map((a) => a.id)).toContain(id));
  return shell.answers.find((a) => a.id === id)!;
}

beforeEach(() => {
  sent = [];
  hold = undefined;
  names = async () => ["Anna Schmidt"];
  maskPeople(() => names());
  Object.assign(shell, { refuse: "", shortcuts: [], answers: [] });
  shell.listeners.clear();
  aiSetting.set(true);
  redact({});
});
afterEach(async () => { stop?.(); stop = undefined; await new Promise((r) => setTimeout(r, 5)); });

it.each([{ enabled: true }, { check: true }])("a model elsewhere gets placeholders for the field and for the memory (%o)", async (how) => {
  redact(how);
  await start("openai/away");
  expect(await ask()).toEqual({ id: "1", text: "Dear Anna Schmidt" });
  expect(sent).toHaveLength(1);
  for (const s of ["Anna Schmidt", "anna@example.org", "Jonas Weber"]) expect(sent[0]!.body).not.toContain(s);
  expect(sent[0]!.body).toContain("married to <PERSON_");
});

it("a model on this Mac reads the text as it is, like in the chat", async () => {
  redact({ enabled: true });
  await start("ollama/here");
  expect(await ask()).toEqual({ id: "1", text: "Dear Anna Schmidt" });
  expect(sent[0]!.body).toContain("Jonas Weber");
});

it("when the names to hide can't be loaded nothing is sent, and it says so", async () => {
  redact({ enabled: true });
  names = async () => { throw new Error("worker"); };
  await start("openai/away");
  expect(await ask()).toEqual({ id: "1", error: NAMES_UNAVAILABLE });
  expect(sent).toEqual([]);
});

it("turning it off ends what is being written and refuses a window that is still open", async () => {
  let go!: () => void;
  hold = new Promise((r) => { go = r; });
  await start("openai/away");
  const first = ask("1");
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  brainSettings().update((s) => ({ ...s, anywhere: false }));
  go();
  expect(await first).toEqual({ id: "1", error: ANYWHERE_OFF });
  expect(await ask("2")).toEqual({ id: "2", error: ANYWHERE_OFF });
  aiSetting.set(false);
  brainSettings().update((s) => ({ ...s, anywhere: true }));
  expect(await ask("3")).toEqual({ id: "3", error: ANYWHERE_OFF });
  expect(sent).toHaveLength(1);
  expect(shell.shortcuts.at(-1)).toBeNull();
});

it.each([ANYWHERE_ASK, ANYWHERE_CANCEL])("without %s the shortcut stays off and the settings say why", async (name) => {
  shell.refuse = name;
  await start("openai/away").catch(() => undefined);
  await vi.waitFor(() => expect(anywhereShortcutError.get()).toContain("Restart Based"));
  expect(shell.shortcuts.every((s) => s === null)).toBe(true);
  expect(shell.listeners.size).toBe(0);
});
