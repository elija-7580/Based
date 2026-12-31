// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { useProjectDelivery } from "../chat/projectDelivery.js";
import { DOCUMENT_MARK, sendMainTurn } from "../chat/sendMainTurn.js";
import { serverRuntime } from "../chat/serverRuntime.js";
import { syncConfig } from "../shell/storage.js";
import { mount } from "../shell/testDom.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import type { StoreClient } from "../worker/client.js";
import type { SpeechInput } from "./dictation.js";
import { homeDraftKey, RequestComposer } from "./RequestComposer.js";

// jsdom has no browser PDF worker. Load the Node build of the same PDF reader.
vi.mock("../drive/pdfjs.js", () => ({ pdfjs: () => import("pdfjs-dist/legacy/build/pdf.mjs") }));

function brief(number = 17) {
  const stream = `BT /F1 14 Tf 50 120 Td (Studio brief ${number}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((value, i) => {
    const start = pdf.length;
    pdf += (i + 1) + " 0 obj\n" + value + "\nendobj\n";
    return String(start).padStart(10, "0") + " 00000 n \n";
  });
  const xref = pdf.length;
  pdf += "xref\n0 6\n0000000000 65535 f \n" + offsets.join("") + "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Object.assign(new File([pdf], "brief.pdf", { type: "application/pdf" }), { arrayBuffer: async () => new TextEncoder().encode(pdf).buffer });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it.each([false, true])("keeps dictated documents in Main and project pictures with their original lead after a lost receipt (extra PDF: %s)", async withPDF => {
  const persistence = new MemoryPersistence();
  const open = () => new AgentHost(new WorkspaceStore({ node: "fixture", persistence }));
  let host = open();
  const projects = [host.agents.createProject("Studio", { createLead: true }), host.agents.createProject("Studio", { createLead: true })] as const;
  const [other, selected] = projects;
  const agentID = selected.data.lead!.agentID;
  host.agents.updateAgent(agentID, { model: "openai/fixture" });
  // Dispose the actual worker-side agent host after accepting a message, before answering the client.
  const client = {
    getState: () => ({ agents: host.agents.snapshot(), ready: true, status: { state: "local" } }),
    agents: async (action: AgentAction) => {
      const result = await host.handle(action);
      if (action.op === "messageProject") {
        host.dispose();
        host = open();
        throw new Error("Worker restarted");
      }
      return result;
    },
  } as unknown as StoreClient;
  const speech: SpeechInput[] = [];
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("SpeechRecognition", class {
    constructor() { speech.push(this as unknown as SpeechInput); }
    start() {}
    stop() {}
    abort() {}
  });
  vi.spyOn(syncConfig, "get").mockReturnValue({ url: "https://workspace.test", token: "fixture" });
  vi.spyOn(serverRuntime(), "owns").mockReturnValue(true);
  // Only the picture endpoint is simulated. A retry must ask for status, never post again.
  const upload = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") throw new Error("Lost response");
    return Response.json({ id: url.split("/").at(-1), status: "done" });
  });
  vi.stubGlobal("fetch", upload);
  function Field({ id = "" }: { id?: string }) {
    const snap = host.agents.snapshot();
    const delivery = useProjectDelivery(client, id, snap);
    return <RequestComposer client={client} snap={snap} projectID={id} draftKey={homeDraftKey(id, undefined, false, true)}
      showDetails={false} {...(id ? delivery.composer : {})}
      onSubmit={async text => { if (id) await delivery.send(text); else await sendMainTurn(client, text); }} />;
  }
  const view = mount(<Field key="home" />);
  const field = () => view.host.querySelector("textarea")!;
  const type = (text: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const attach = (label: string, selector: string, file: File) => {
    view.press(label);
    const input = view.host.querySelector<HTMLInputElement>(selector)!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    flushSync(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  const finish = (text: string) => flushSync(() => {
    speech.at(-1)!.onresult!({ results: [{ isFinal: true, 0: { transcript: text } }] });
    speech.at(-1)!.onend!();
  });
  try {
    type("Read");
    attach("Attach", 'input[accept*=".pdf"]', brief());
    await vi.waitFor(() => expect(view.text()).toContain("brief.pdf"), { timeout: 5000 });
    view.press("Dictate");
    view.press("Start dictation");
    flushSync(() => speech.at(-1)!.onstart!());
    view.press("Finish dictation");
    view.render(<Field key="panel" />);
    finish("the brief");
    expect(field().value).toBe("Read the brief");
    expect(view.text()).toContain("brief.pdf");
    expect(host.agents.runs()).toHaveLength(0);

    view.render(<Field key="panel" id={selected.id} />);
    expect(field().value).toBe("");
    expect(view.text()).not.toContain("brief.pdf");
    expect(view.button("Attach")).toBeTruthy();
    expect(view.host.querySelector('input[accept*=".pdf"][accept*="image/png"]')).toBeTruthy();
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    attach("Attach", 'input[accept*="image/png"]', new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], "cover.png", { type: "image/png" }));
    await vi.waitFor(() => expect(view.host.querySelector("img")).toBeTruthy());
    type("Check");
    view.press("Dictate");
    flushSync(() => speech.at(-1)!.onstart!());
    if (withPDF) {
      attach("Attach", 'input[accept*=".pdf"]', brief(42));
      await vi.waitFor(() => expect(view.text()).toContain("brief.pdf"));
      view.render(<Field key="project" id={selected.id} />);
      expect(view.host.querySelector("img")).toBeTruthy();
      expect(view.text()).toContain("brief.pdf");
    }
    view.press("Finish dictation");
    finish("this cover");
    expect(field().value).toBe("Check this cover");
    expect(upload).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(view.button("Send")!.disabled).toBe(false));
    view.press("Send");
    await vi.waitFor(() => expect(view.text()).toContain("Check the conversation"));
    const body = JSON.parse(String(upload.mock.calls[0]![1].body));
    expect(body).toMatchObject({ agentID, projectID: selected.id, keepDecisions: !withPDF, images: [{ data: png }] });

    if (withPDF) {
      const [caption, pdf, ...extra] = body.text.split(DOCUMENT_MARK);
      expect(caption).toBe("Check this cover");
      expect(JSON.parse(pdf)).toMatchObject({ name: "brief.pdf", text: expect.stringContaining("Studio brief 42") });
      expect(extra).toHaveLength(0);
    } else {
      expect(body.text).toBe("Check this cover");
    }

    view.render(<Field id={other.id} />);
    expect(view.text()).not.toContain("brief.pdf");
    expect(field().value).toBe("");
    expect(view.host.querySelector("img")).toBeNull();
    type("Separate review");
    await vi.waitFor(() => expect(view.button("Send")!.disabled).toBe(false));
    view.press("Send");
    await vi.waitFor(() => expect(field().value).toBe(""));
    expect(host.agents.runs()).toMatchObject([{ data: {
      projectID: other.id, agentID: other.data.lead!.agentID, instructions: "Separate review",
    } }]);

    view.render(<Field id={selected.id} />);
    expect(field().value).toBe("Check this cover");
    if (withPDF) expect(view.text()).toContain("brief.pdf");
    expect(view.host.querySelector("img")).toBeTruthy();
    await vi.waitFor(() => expect(view.button("Send")!.disabled).toBe(false));
    view.press("Send");
    await vi.waitFor(() => expect(view.host.querySelector("img")).toBeNull());
    expect(view.text()).not.toContain("brief.pdf");
    expect(upload.mock.calls.map(([url, init]) => [url, init.method ?? "GET"])).toEqual([
      ["https://workspace.test/agents/v1/picture-turns", "POST"],
      ["https://workspace.test/agents/v1/picture-turns/" + body.id, "GET"],
    ]);
    view.render(<Field key="main" />);
    expect(field().value).toBe("Read the brief");
    expect(view.text()).toContain("brief.pdf");
    await vi.waitFor(() => expect(view.button("Send")!.disabled).toBe(false));
    view.press("Send");
    await vi.waitFor(() => expect(field().value).toBe(""));
    expect(host.agents.runs()).toHaveLength(2);
    const main = host.agents.runs().find(r => r.data.kind === "chat")!.data;
    expect(main.foreign).toBe(true);
    expect(main.instructions).toContain("Read the brief");
    expect(main.instructions).toContain("Studio brief 17");
    expect(main.instructions).not.toContain("Check this cover");
    expect(main.instructions).not.toContain("Studio brief 42");
    expect(main.projectID).toBeUndefined();
  } finally { view.unmount(); host.dispose(); }
});
