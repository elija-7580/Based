// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentSnapshot } from "@based/brain";
import type { StoreClient } from "../worker/client.js";
import type { NativeForm, NativeItem } from "../mobile/nativeForm.js";
import { prompts } from "../shell/prompts.js";
import { NativeSchedule, NativeScheduleWait } from "./ChatSchedule.js";

const runsThere = vi.hoisted(() => ({ on: false }));
vi.mock("./serverRuntime.js", async (real) => ({ ...await real<object>(), runsOnServer: () => runsThere.on }));

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
let root: Root, sent: NativeForm | null | undefined;
beforeEach(() => {
  sent = undefined;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeForm | null }) => { if (m.part === "form") sent = m.model; return Promise.resolve(); } } } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { root.unmount(); runsThere.on = false; });
const act = (...values: [string, ...unknown[]]) => flushSync(() => { shell.basedScreens.act("form", ...values); });
const item = (id: string) => sent!.sections.flatMap((s) => s.items).find((x) => x.id === id) as NativeItem;

const snap = { agents: [], projects: [], main: { model: "openai/gpt-5" } } as unknown as AgentSnapshot;
const show = (initial: string, agents = vi.fn(), manage = vi.fn(), writable = true) => {
  const client = { agents, getState: () => ({ status: { state: "local" } }) } as unknown as StoreClient;
  flushSync(() => root.render(<NativeSchedule client={client} writable={writable} snap={snap} initial={initial} close={vi.fn()} manage={manage} />));
  return { agents, manage };
};

it("angefangen ist, was sich vom Anfang unterscheidet", async () => {
  show("Summarize this chat");
  await vi.waitFor(() => expect(sent?.id).toBe("chat-schedule"));
  expect(sent!.dirty).toBeUndefined();
  act("set", "prompt", "Summarize this chat today");
  await vi.waitFor(() => expect(sent!.dirty).toBe(true));
  act("set", "prompt", "Summarize this chat");
  await vi.waitFor(() => expect(sent!.dirty).toBeUndefined());
  act("set", "time", "07:15");
  await vi.waitFor(() => expect(sent!.dirty).toBe(true));
});

it("wirft Geschriebenes erst nach einer Rückfrage weg (F117)", async () => {
  const close = vi.fn(), client = { agents: vi.fn(), getState: () => ({ status: { state: "local" } }) } as unknown as StoreClient;
  flushSync(() => root.render(<NativeSchedule client={client} writable snap={snap} initial="" close={close} manage={vi.fn()} />));
  await vi.waitFor(() => expect(sent?.id).toBe("chat-schedule"));
  act("set", "prompt", "Evaluate the minutes");
  await vi.waitFor(() => expect(sent!.dirty).toBe(true));
  // Zweimal gezogen fragt einmal.
  act("close");
  act("close");
  await vi.waitFor(() => expect(prompts.current()).toMatchObject({ title: "Discard changes?", okLabel: "Discard", cancelLabel: "Keep editing" }));
  prompts.settle(prompts.current()!.id, false);
  expect(prompts.current()).toBeUndefined();
  await Promise.resolve();
  expect(close).not.toHaveBeenCalled();
  expect(item("prompt")).toMatchObject({ value: "Evaluate the minutes" });
  await vi.waitFor(() => { act("close"); expect(prompts.current()).toBeDefined(); });
  prompts.settle(prompts.current()!.id, true);
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("wird der Workspace nur lesbar, bleibt das Geschriebene im Blatt stehen", async () => {
  show("Summarize this chat");
  await vi.waitFor(() => expect(sent?.id).toBe("chat-schedule"));
  act("set", "prompt", "Summarize this chat today");
  if ((item("charges") as { on?: boolean } | undefined)?.on === false) act("set", "charges", true);
  await vi.waitFor(() => expect(sent!.save!.disabled).toBeUndefined());
  show("Summarize this chat", undefined, undefined, false);
  await vi.waitFor(() => expect(sent).toMatchObject({ id: "chat-schedule", error: "This workspace is read-only.", save: { disabled: true } }));
  expect(item("prompt")).toMatchObject({ value: "Summarize this chat today" });
  show("Summarize this chat");
  await vi.waitFor(() => expect(sent!.save!.disabled).toBeUndefined());
  expect(sent!.error).toBeUndefined();
});

it("solange gespeichert wird, führt „All routines“ nicht weg", async () => {
  let done: (x: { id: string }) => void = () => undefined;
  const { agents, manage } = show("Summarize my day", vi.fn(() => new Promise((ok) => { done = ok as typeof done; })));
  await vi.waitFor(() => expect(sent?.id).toBe("chat-schedule"));
  if ((item("charges") as { on?: boolean } | undefined)?.on === false) act("set", "charges", true);
  await vi.waitFor(() => expect(sent!.save!.disabled).toBeUndefined());
  act("save");
  await vi.waitFor(() => expect(sent!.busy).toBe(true));
  expect(agents).toHaveBeenCalledOnce();
  expect(item("all").disabled).toBe(true);
  act("press", "all");
  expect(manage).not.toHaveBeenCalled();
  done({ id: "r1" });
  await vi.waitFor(() => expect(sent?.id).toBe("chat-scheduled"));
  act("press", "manage");
  expect(manage).toHaveBeenCalledWith("r1");
});

it("bis die Agenten da sind, steht ein Blatt da, das sich abbrechen lässt", async () => {
  const close = vi.fn();
  flushSync(() => root.render(<NativeScheduleWait close={close} />));
  await vi.waitFor(() => expect(sent).toMatchObject({ title: "Schedule task", close: "Cancel" }));
  act("close");
  expect(close).toHaveBeenCalledOnce();
});

it("sagt, wo der Lauf geschieht: auf dem Server oder nur bei offenem Based", async () => {
  const note = () => sent!.sections.find((s) => s.id === "who")?.note;
  show("Summarize my day");
  await vi.waitFor(() => expect(note()).toMatch(/^Keep Based open for the run\. /));
  runsThere.on = true;
  show("Summarize my day");
  await vi.waitFor(() => expect(note()).toMatch(/^Runs on your server\. /));
});
