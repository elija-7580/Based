// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RequestComposer, mainDraftKey, homeDraftKey } from "./RequestComposer.js";
import { syncConfig } from "../shell/storage.js";
import { serverRuntime } from "../chat/serverRuntime.js";
import type { StoreClient } from "../worker/client.js";

const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
function paste(el: HTMLTextAreaElement, type = "image/png") {
  const png = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "sample.png", { type });
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files: [png] } });
  flushSync(() => { el.dispatchEvent(event); });
}
const send = (el: HTMLTextAreaElement) => flushSync(() => { el.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

it("keeps the shared main draft offline and never sends just its caption from Home", async () => {
  const client = {} as StoreClient, store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const text = vi.fn();
  const view = (id: string, key: string) => <RequestComposer key={id} client={client} inputID={id} snap={store.snapshot()}
    draftKey={key} showDetails={false} projectID="" onSubmit={text} />;
  try {
    flushSync(() => root.render(<>{view("home", homeDraftKey("", undefined, false, true))}{view("panel", mainDraftKey)}</>));
    const panel = host.querySelector<HTMLTextAreaElement>("#panel")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(panel, "Which colour?");
      panel.dispatchEvent(new Event("input", { bubbles: true }));
    });
    paste(panel, "image/gif");
    expect(host.textContent).toContain("Continue without pictures");
    send(host.querySelector<HTMLTextAreaElement>("#home")!);
    expect(text).not.toHaveBeenCalled();
    paste(panel);
    await vi.waitFor(() => expect(host.querySelectorAll("img")).toHaveLength(2));
    const home = host.querySelector<HTMLTextAreaElement>("#home")!;
    expect(home.value).toBe("Which colour?");
    send(home);
    await vi.waitFor(() => expect(host.textContent).toContain("Pictures kept"));
    expect(text).not.toHaveBeenCalled();
    expect(home.value).toBe("Which colour?");
    expect(JSON.stringify([sessionStorage, localStorage])).not.toContain(data);
  } finally { root.unmount(); host.remove(); sessionStorage.clear(); }
});

it("isolates image-only drafts in equal-name projects and checks the recipient after a lead change", async () => {
  const client = {} as StoreClient, store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const first = store.createProject("Atlas", { createLead: true }), second = store.createProject("Atlas", { createLead: true });
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const submit = vi.fn();
  const render = (id: string) => flushSync(() => root.render(<RequestComposer client={client} snap={store.snapshot()}
    projectID={id} draftKey={homeDraftKey(id, undefined, false, true)} showDetails={false} onSubmit={submit} />));
  try {
    render(first.id);
    paste(host.querySelector("textarea")!);
    await vi.waitFor(() => expect(host.querySelectorAll("img")).toHaveLength(1));
    render(second.id);
    expect(host.querySelectorAll("img")).toHaveLength(0);
    store.updateProject(first.id, { lead: second.data.lead! });
    render(first.id);
    expect(host.querySelectorAll("img")).toHaveLength(1);
    send(host.querySelector("textarea")!);
    await vi.waitFor(() => expect(host.textContent).toContain("Recipient or model changed"));
    expect(submit).not.toHaveBeenCalled();
    expect(host.querySelectorAll("img")).toHaveLength(1);
  } finally { root.unmount(); host.remove(); sessionStorage.clear(); }
});

it("uses one upload for simultaneous Home and panel sends and recovers a lost receipt", async () => {
  const client = {} as StoreClient, store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  store.saveMain(d => { d.model = "openai/mock"; });
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const submit = vi.fn();
  const server = { url: "https://workspace.example", token: "test" };
  const login = vi.spyOn(syncConfig, "get").mockReturnValue(server);
  const owns = vi.spyOn(serverRuntime(), "owns").mockReturnValue(true);
  let id = "";
  const requests = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      id = JSON.parse(String(init.body)).id;
      throw new Error("lost receipt");
    }
    return Response.json({ id: url.split("/").at(-1), status: "done" });
  });
  vi.stubGlobal("fetch", requests);
  const view = (inputID: string) => <RequestComposer key={inputID} inputID={inputID} client={client} snap={store.snapshot()}
    projectID="" draftKey={mainDraftKey} showDetails={false} onSubmit={submit}
    pictureContext={inputID === "panel" ? () => "Looking at Calendar" : undefined} />;
  try {
    flushSync(() => root.render(<>{view("home")}{view("panel")}</>));
    const home = host.querySelector<HTMLTextAreaElement>("#home")!, panel = host.querySelector<HTMLTextAreaElement>("#panel")!;
    paste(panel);
    await vi.waitFor(() => expect(host.querySelectorAll("img")).toHaveLength(2));
    expect(requests).not.toHaveBeenCalled();
    // Same URL, different workspace login. A re-render may not have happened yet.
    login.mockReturnValue({ ...server, token: "other" });
    send(home);
    await vi.waitFor(() => expect(host.textContent).toContain("Pictures kept"));
    expect(requests).not.toHaveBeenCalled();
    login.mockReturnValue(server);
    // Explicitly render with the original login again.
    flushSync(() => root.render(<>{view("home")}{view("panel")}</>));
    send(panel);
    send(home);
    await vi.waitFor(() => expect(host.textContent).toContain("Check the conversation"));
    expect(requests).toHaveBeenCalledTimes(1);
    expect(id).toBeTruthy();
    expect(JSON.parse(String(requests.mock.calls[0]![1].body))).toMatchObject({
      id, model: "openai/mock", projectID: "", context: "Looking at Calendar", images: [{ mimeType: "image/png", data }],
    });
    // Home has no panel context. It may check the run but never re-upload it with a different context.
    requests.mockResolvedValueOnce(new Response(null, { status: 404 }));
    send(home);
    await vi.waitFor(() => expect(host.textContent).toContain("Check the conversation"));
    expect(requests).toHaveBeenCalledTimes(2);
    expect(host.querySelectorAll("img")).toHaveLength(2);
    send(home);
    await vi.waitFor(() => expect(host.querySelectorAll("img")).toHaveLength(0));
    expect(requests).toHaveBeenCalledTimes(3);
    for (const [url, init] of requests.mock.calls.slice(1)) {
      expect(url).toBe(server.url + "/agents/v1/picture-turns/" + id);
      expect(init.body).toBeUndefined();
    }
    expect(submit).not.toHaveBeenCalled();
    expect(JSON.stringify([sessionStorage, localStorage])).not.toContain(data);
  } finally {
    root.unmount(); host.remove(); sessionStorage.clear();
    vi.unstubAllGlobals(); login.mockRestore(); owns.mockRestore();
  }
});
