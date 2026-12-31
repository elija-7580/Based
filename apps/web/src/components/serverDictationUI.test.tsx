// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Composer } from "./Composer.js";

const speech = vi.hoisted(() => ({ alternativeServer: vi.fn(), readyServer: vi.fn(), recordDictation: vi.fn() }));
vi.mock("./serverDictation.js", async importOriginal => ({
  ...await importOriginal<typeof import("./serverDictation.js")>(), ...speech,
}));

it("shows where audio goes, asks before recording and inserts a mixed-language draft without sending", async () => {
  const host = document.body.appendChild(document.createElement("main"));
  const root = createRoot(host);
  const onSubmit = vi.fn(), stop = vi.fn(), abort = vi.fn();
  const server = { local: false, url: "https://based.example", token: "fixture" };
  speech.readyServer.mockResolvedValue(server);
  speech.recordDictation.mockReturnValue({ stop, abort });
  vi.stubGlobal("MediaRecorder", class {});
  vi.stubGlobal("OfflineAudioContext", class {});
  const previous = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  const click = (selector: string) => flushSync(() => host.querySelector<HTMLButtonElement>(selector)!.click());
  const expectMic = (label: string, icon: "mic" | "stop", disabled: boolean) => {
    const button = host.querySelector<HTMLButtonElement>('[data-testid="dictate"]')!;
    expect(button.getAttribute("aria-label")).toBe(label);
    expect(button.querySelector("svg")?.dataset.icon).toBe(icon);
    expect(button.disabled || button.getAttribute("aria-disabled") === "true").toBe(disabled);
  };
  const show = (draftKey: string) => flushSync(() => root.render(<Composer draftKey={draftKey} showDetails={false} onSubmit={onSubmit} />));
  try {
    const mac = { local: true, url: "http://127.0.0.1:3333", token: "local-fixture" };
    speech.readyServer.mockResolvedValueOnce(mac);
    speech.alternativeServer.mockReturnValue(server);
    show("voice-one");
    expectMic("Dictate", "mic", false);
    click('[data-testid="dictate"]');
    expectMic("Checking voice models…", "mic", true);
    await vi.waitFor(() => expect(host.textContent).toContain("Whisper on this Mac"));
    const switcher = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("Use Based server"));
    flushSync(() => switcher!.click());
    await vi.waitFor(() => expect(host.textContent).toContain("based.example"));
    expect(speech.readyServer).toHaveBeenLastCalledWith(expect.any(AbortSignal), server);
    expect(host.textContent).toContain("Use this Mac");
    expect(host.textContent).not.toContain(server.token);
    expect(host.textContent).toContain("Detect language");
    expect(speech.recordDictation).not.toHaveBeenCalled();
    click(".dictation-status button");
    expect(speech.recordDictation).toHaveBeenCalledWith(server, "auto", expect.any(Object));
    const recording = speech.recordDictation.mock.calls[0]![2];
    expectMic("Stop microphone setup", "mic", false);
    flushSync(() => recording.preview("Listening…", {}));
    expectMic("Finish dictation", "stop", false);
    expect(host.querySelector(".dictation-meter")?.textContent).toContain("0:00 / 15:00");
    click('[data-testid="dictate"]');
    expect(stop).toHaveBeenCalledOnce();
    expectMic("Finishing dictation…", "mic", true);
    flushSync(() => recording.transcribing());
    expect(host.textContent).toContain("Transcribing…");
    expect(host.querySelector('.dictation-status .status-circle[data-state="running"]')).not.toBeNull();
    expectMic("Transcribing…", "mic", true);
    expect(host.querySelector(".dictation-meter")).toBeNull();
    flushSync(() => speech.recordDictation.mock.calls[0]![2].finish("Dienstag. Call Lea."));
    expect(host.querySelector("textarea")?.value).toBe("Dienstag. Call Lea.");
    expect(onSubmit).not.toHaveBeenCalled();
    expectMic("Dictate", "mic", false);
    click('[data-testid="dictate"]');
    await vi.waitFor(() => expect(speech.recordDictation).toHaveBeenCalledTimes(2));
    // Re-check the approved service with current credentials, never a stored token.
    expect(speech.readyServer).toHaveBeenLastCalledWith(expect.any(AbortSignal), "server");
    expect(speech.recordDictation).toHaveBeenLastCalledWith(server, "auto", expect.any(Object));
    expect(host.textContent).not.toContain("Start dictation");
    flushSync(() => speech.recordDictation.mock.calls[1]![2].finish(""));
    // A changed target needs a new, explicit choice.
    speech.readyServer.mockResolvedValueOnce(mac);
    click('[data-testid="dictate"]');
    await vi.waitFor(() => expect(host.textContent).toContain("Whisper on this Mac"));
    expect(speech.recordDictation).toHaveBeenCalledTimes(2);
    click(".dictation-status button");
    expect(speech.recordDictation).toHaveBeenLastCalledWith(mac, "auto", expect.any(Object));
    show("voice-two");
    expect(abort).toHaveBeenCalledOnce();
    expect(host.querySelector("textarea")?.value).toBe("");
  } finally {
    root.unmount();
    host.remove();
    vi.unstubAllGlobals();
    if (previous) Object.defineProperty(navigator, "mediaDevices", previous);
    else Reflect.deleteProperty(navigator, "mediaDevices");
    sessionStorage.clear();
  }
});
