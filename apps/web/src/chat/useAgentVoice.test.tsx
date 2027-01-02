// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentSnapshot } from "@based/brain";
import type { SpeechInput } from "../components/dictation.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { useAgentVoice } from "./useAgentVoice.js";

const send = vi.hoisted(() => vi.fn());
vi.mock("./sendMainTurn.js", () => ({ sendMainTurn: send }));
vi.mock("../tasks/runtime.js", () => ({ tasksRuntime: () => ({ canConverse: () => true }) }));

type Line = { text: string; voice?: unknown; onend?: () => void; onerror?: () => void };
let view: ReturnType<typeof mountView>;
afterEach(() => {
  view.close();
  vi.unstubAllGlobals();
  send.mockReset();
});

const local = { lang: navigator.language, localService: true };
function setup(voices = [local]) {
  const spoken: Line[] = [], cancel = vi.fn(), stop = vi.fn(), abort = vi.fn();
  let api: SpeechInput;
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("SpeechRecognition", class {
    start() { api = this as unknown as SpeechInput; }
    stop = stop;
    abort = abort;
  });
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  vi.stubGlobal("speechSynthesis", { getVoices: () => voices, speak: (line: Line) => spoken.push(line), cancel });
  send.mockResolvedValueOnce({ id: "first" }).mockResolvedValueOnce({ id: "second" });
  const main = { model: "same" };
  const client = { getState: () => ({ ready: true, status: { state: "ready" }, agents: { main } }) } as unknown as StoreClient;
  function Voice({ id }: { id: string }) {
    const snap = { main, runs: [{ id, data: { status: "done", result: "First sentence. Last sentence." } }] } as unknown as AgentSnapshot;
    const voice = useAgentVoice(client, true, false, snap);
    return <div data-capturing={voice.capturing}>{voice.button}{voice.status}</div>;
  }
  view = mountView(<Voice id="other" />);
  const button = () => view.host.querySelector<HTMLButtonElement>('[data-testid="agent-talk"]')!;
  const tap = () => flushSync(() => button().click());
  const start = () => flushSync(() => api.onstart?.());
  const finish = () => flushSync(() => {
    api.onresult?.({ results: [{ isFinal: true, 0: { transcript: "A voice message" } }] });
    api.onend?.();
  });
  const submit = () => { start(); tap(); finish(); };
  tap();
  view.press("Start talking");
  return { tap, button, start, finish, submit, stop, abort, cancel, main, spoken, api: () => api,
    reply: (id: string) => view.render(<Voice id={id} />) };
}

it("cancels a microphone that has not started yet and ignores its late callbacks", () => {
  const { tap, abort, api } = setup();
  const late = api().onstart, result = api().onresult, end = api().onend;
  tap();
  expect(abort).toHaveBeenCalledOnce();
  flushSync(() => {
    late?.();
    result?.({ results: [{ isFinal: true, 0: { transcript: "Discard this" } }] });
    end?.();
  });
  expect(send).not.toHaveBeenCalled();
  expect(view.host.querySelector('[data-capturing="true"]')).toBeNull();
});

it("ignores double clicks and checks the current model even during transcription", () => {
  const { start, button, tap, main, finish, stop } = setup();
  start();
  flushSync(() => button().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })));
  expect(stop).not.toHaveBeenCalled();
  tap();
  expect(stop).toHaveBeenCalledOnce();
  expect(view.host.querySelector('[data-capturing="true"]')).toBeTruthy();
  main.model = "different";
  finish();
  expect(send).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain("Nothing was sent");
});

it.each([{ name: "unknown", voices: [] }, { name: "remote", voices: [{ ...local, localService: false }] }])("does not speak a private answer using a $name default", async ({ voices }) => {
  const { submit, spoken, reply } = setup(voices);
  submit();
  reply("first");
  await vi.waitFor(() => expect(view.host.textContent).toContain("Local speech is unavailable"));
  expect(spoken).toHaveLength(0);
});

it("reads only the matching answer and cannot revive or silence a later round from an old callback", async () => {
  const { submit, tap, spoken, reply, cancel } = setup();
  submit();
  await vi.waitFor(() => expect(view.host.textContent).toContain("Waiting for a reply"));
  expect(spoken).toHaveLength(0);
  reply("first");
  await vi.waitFor(() => expect(spoken).toHaveLength(1));
  expect(spoken[0]).toMatchObject({ text: "First sentence.", voice: local });
  const { onend, onerror } = spoken[0]!;
  tap();
  expect(cancel).toHaveBeenCalledOnce();
  tap();
  submit();
  reply("second");
  await vi.waitFor(() => expect(spoken).toHaveLength(2));
  flushSync(() => { onend?.(); onerror?.(); });
  expect(cancel).toHaveBeenCalledOnce();
  expect(spoken).toHaveLength(2);
  flushSync(() => spoken[1]!.onend?.());
  expect(spoken[2]?.text).toBe("Last sentence.");
});
