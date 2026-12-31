// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { Suspense, useState } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { mainDraftKey, RequestComposer } from "../components/RequestComposer.js";
import { ChatDock, ChatPage } from "../components/viewParts.js";
import type { History, Route } from "../shell/router.js";
import { mount } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { setMainInPanel } from "./panel.js";

const submit = vi.fn();
const controller = { getState: () => ({}), follow: () => undefined };
vi.mock("./runtime.js", async () => ({ ...await import("./panel.js"), chatController: () => controller }));
vi.mock("./ChatView.js", () => ({
  ChatView: ({ client, mode, onToggleMode }: { client: StoreClient; mode: string; onToggleMode(): void }) => <>
    <button onClick={onToggleMode}>Expand</button>
    <RequestComposer client={client} snap={client.getState().agents} inputID={mode} draftKey={mainDraftKey}
      projectID="" showDetails={false} onSubmit={submit} />
  </>,
}));

it("keeps live dictation on the first expansion before idle preloading, without sending", async () => {
  const agents = new AgentStore(new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() })).snapshot();
  const state = { chats: [], agents };
  const client = { getState: () => state, subscribe: () => () => undefined } as unknown as StoreClient;
  const abort = vi.fn();
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("SpeechRecognition", class {
    onstart?: () => void;
    onend?: () => void;
    onresult?: (event: unknown) => void;
    start() { this.onstart?.(); }
    stop() {
      this.onresult?.({ results: [{ isFinal: true, 0: { transcript: "Heft" } }] });
      this.onend?.();
    }
    abort = abort;
  });
  localStorage.setItem("based.chatOpen", "1");
  setMainInPanel(true);
  function Shell() {
    const [route, setRoute] = useState<Route>({ name: "home" });
    const history = { route, navigate(next: Route, opts: { then(): void }) { setRoute(next); opts.then(); } } as unknown as History;
    return <>
      <Suspense fallback={null}>{route.name === "chat" && <ChatPage client={client} history={history} route={route} />}</Suspense>
      <Suspense fallback={null}><ChatDock client={client} history={history} route={route} /></Suspense>
    </>;
  }
  const ui = mount(<Shell />);
  try {
    await vi.waitFor(() => expect(ui.button("Dictate")).toBeTruthy());
    const field = ui.host.querySelector<HTMLTextAreaElement>("#panel")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Bitte prüfen");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.setSelectionRange(6, 6);
    });
    ui.press("Dictate");
    await vi.waitFor(() => expect(ui.button("Start dictation")).toBeTruthy());
    ui.press("Start dictation");
    expect(ui.button("Finish dictation")).toBeTruthy();
    ui.press("Expand");
    expect(abort).not.toHaveBeenCalled();
    ui.press("Finish dictation");
    expect(ui.host.querySelector<HTMLTextAreaElement>("#page")!.value).toBe("Bitte Heft prüfen");
    expect(submit).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  }
});
