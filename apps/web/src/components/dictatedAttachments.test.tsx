// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { AgentStore, DOCUMENT_MARK, ScriptedEngine, type ChatImage } from "@based/brain";
import { MemoryPersistence, WorkspaceStore, attachSearchIndex } from "@based/core";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ChatController, type ChatBackend } from "../chat/controller.js";
import { serverRuntime } from "../chat/serverRuntime.js";
import { syncConfig } from "../shell/storage.js";
import { mount } from "../shell/testDom.js";
import { ChatHost } from "../worker/chat.js";
import type { StoreClient } from "../worker/client.js";
import { Composer } from "./Composer.js";
import { picturesFor } from "./PictureDraft.js";
import { RequestComposer, homeDraftKey } from "./RequestComposer.js";

const voice = vi.hoisted(() => ({ readyServer: vi.fn(), recordDictation: vi.fn() }));
vi.mock("./serverDictation.js", async original => ({ ...await original<typeof import("./serverDictation.js")>(), ...voice }));
const login = { url: "https://workspace.example", token: "fixture" };
// Same synthetic striped card as the server test, which reads its centre pixel after provider serialization.
const png = "iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAYAAAAMJL+VAAAAQ0lEQVR4AbXBIRGAQAAAweNKEIdKRKHSx8GgmEGCRb653eW5r5cJ23HyN/aVGRKTmMQkJjGJSUxiEpOYxCQmMYlJ7ANK0gb4e0VMjgAAAABJRU5ErkJggg==";
const csv = "row,value\n".repeat(3299) + "tag,F7312\n";
const model = "openai/fixture";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sessionStorage.clear();
  window.localStorage?.clear();
});

function independentChat(store: WorkspaceStore) {
  const search = attachSearchIndex(store), host = new ChatHost(store, () => search.index);
  const call = async <T,>(a: Parameters<ChatHost["handle"]>[0]) => await host.handle(a) as T;
  const backend: ChatBackend = {
    chatCreate: () => call({ op: "create" }), chatList: () => call({ op: "list" }), chatLoad: id => call({ op: "load", id }),
    chatSave: (id, base, events) => call({ op: "save", id, base, events }), chatDelete: id => call({ op: "delete", id }),
    chatToolSpecs: () => call({ op: "toolSpecs" }), chatTool: (name, input) => call({ op: "tool", name, input }),
  };
  return new ChatController({ backend });
}

it.each(["main", "project", "new"])("keeps a recording and both chosen files through composer handoff (%s)", async target => {
  const store = new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() });
  const agent = new AgentStore(store);
  agent.saveMain(d => { d.model = model; });
  const project = target === "project" ? agent.createProject("Atlas", { createLead: true }) : undefined;
  if (project?.data.lead) agent.updateAgent(project.data.lead.agentID, { model });
  const projectID = project?.id ?? "";
  const client = {} as StoreClient, plain = vi.fn(), stop = vi.fn(), abort = vi.fn();
  const old = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  vi.stubGlobal("MediaRecorder", class {});
  vi.stubGlobal("OfflineAudioContext", class {});
  vi.spyOn(syncConfig, "get").mockReturnValue(login);
  vi.spyOn(serverRuntime(), "owns").mockReturnValue(true);
  voice.readyServer.mockResolvedValue({ ...login, local: false });
  voice.recordDictation.mockReturnValue({ stop, abort });

  const chat = independentChat(store);
  const pictures = picturesFor(chat.pictureScope);
  const echo = vi.fn((text: string, images?: readonly ChatImage[]) => {
    const [words, raw] = text.split(DOCUMENT_MARK);
    const file = JSON.parse(raw!);
    return [words, file.text.trimEnd().split(",").at(-1), images?.[0]?.data === png ? "stripe" : "missing"].join(" · ");
  });
  chat.setEngineFactory(() => Object.assign(new ScriptedEngine({ script: r => [{ text: echo(r.prompt, r.images) }] }), { imageInput: true }));
  let id = "", answer = "";
  const transport = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      const turn = JSON.parse(String(init.body));
      expect(turn).toMatchObject({ projectID, model, keepDecisions: false });
      id = turn.id;
      answer = echo(turn.text, turn.images);
      if (target === "project") throw new Error("Missing acknowledgement");
    } else expect(url).toBe(login.url + "/agents/v1/picture-turns/" + id);
    return Response.json({ id, status: "done" });
  });
  vi.stubGlobal("fetch", transport);

  const render = (view: string) => target === "new"
    ? <Composer key={view} client={client} draftKey="new-chat" showDetails={false} pictures={pictures} pictureRecipient={model}
        onSubmit={body => chat.sendPictures(body, pictures.snapshot().images)} />
    : <RequestComposer key={view} client={client} showDetails={false} onSubmit={plain} snap={agent.snapshot()}
        projectID={projectID} draftKey={homeDraftKey(projectID, undefined, false, true)} />;
  const ui = mount(render(target === "new" ? "chat" : "home"));
  const field = () => ui.host.querySelector("textarea")!;
  const choose = (label: string, selector: string, file: File) => {
    const input = ui.host.querySelector<HTMLInputElement>(selector)!;
    expect(input.disabled).toBe(false);
    ui.press(label);
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    flushSync(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  try {
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "Bitte prüfen");
      field().dispatchEvent(new Event("input", { bubbles: true }));
      field().setSelectionRange(6, 6);
    });
    ui.press("Dictate");
    await vi.waitFor(() => expect(ui.button("Start dictation")).toBeTruthy());
    ui.press("Start dictation");
    const events = voice.recordDictation.mock.calls[0]![2];
    flushSync(() => events.preview("Listening…"));
    const doc = Object.assign(new File([csv], "items.csv"), { arrayBuffer: async () => new TextEncoder().encode(csv).buffer });
    choose("Attach", 'input[accept*=".csv"]', doc);
    choose("Attach", 'input[accept*="image/png"]', new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], "sample.png", { type: "image/png" }));
    await vi.waitFor(() => expect(ui.host.querySelector("img")).toBeTruthy());
    ui.render(render("panel"));
    ui.render(render("full"));
    expect(ui.text()).toContain("33,000");
    expect(ui.host.querySelector("img")).toBeTruthy();
    expect(ui.button("Send")!.disabled).toBe(true);
    ui.press("Finish dictation");
    expect(stop).toHaveBeenCalledOnce();
    flushSync(() => { events.finish("Heft"); events.finish("Heft"); });
    expect(field().value).toBe("Bitte Heft prüfen");
    expect(echo).not.toHaveBeenCalled();
    ui.press("Send");
    if (target === "project") {
      await vi.waitFor(() => expect(ui.text()).toContain("Check the conversation"));
      expect(field().value).toBe("Bitte Heft prüfen");
      expect(ui.text()).toContain("items.csv");
      expect(ui.host.querySelector("img")).toBeTruthy();
      ui.press("Send");
    }
    await vi.waitFor(() => expect(field().value).toBe(""));
    expect(target === "new" ? chat.answerText(1) : answer).toBe("Bitte Heft prüfen · F7312 · stripe");
    expect(echo).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledTimes(target === "new" ? 0 : target === "project" ? 2 : 1);
    expect(plain).not.toHaveBeenCalled();
    expect(abort).not.toHaveBeenCalled();
    expect(ui.host.querySelector("img")).toBeNull();
    expect(ui.text()).not.toContain("items.csv");
  } finally {
    ui.unmount();
    if (old) Object.defineProperty(navigator, "mediaDevices", old);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  }
});
