// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Composer } from "./Composer.js";

const speech = vi.hoisted(() => ({ readyServer: vi.fn(), recordDictation: vi.fn() }));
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
  const show = (draftKey: string) => flushSync(() => root.render(<Composer draftKey={draftKey} showDetails={false} onSubmit={onSubmit} />));
  try {
    show("voice-one");
    click('[data-testid="dictate"]');
    await vi.waitFor(() => expect(host.textContent).toContain("based.example"));
    expect(host.textContent).not.toContain(server.token);
    expect(host.textContent).toContain("Detect language");
    expect(speech.recordDictation).not.toHaveBeenCalled();
    click(".dictation-status button");
    expect(speech.recordDictation).toHaveBeenCalledWith(server, "auto", expect.any(Object));
    click('[data-testid="dictate"]');
    expect(stop).toHaveBeenCalledOnce();
    flushSync(() => speech.recordDictation.mock.calls[0]![2].finish("Dienstag. Call Lea."));
    expect(host.querySelector("textarea")?.value).toBe("Dienstag. Call Lea.");
    expect(onSubmit).not.toHaveBeenCalled();
    click('[data-testid="dictate"]');
    await vi.waitFor(() => expect(host.textContent).toContain("Start dictation"));
    click(".dictation-status button");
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
