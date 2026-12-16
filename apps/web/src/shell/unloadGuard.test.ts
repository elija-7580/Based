// BSD-336: Nachfrage beim Neuladen/Schließen nur, solange eine Änderung unterwegs ist.
import { describe, expect, it } from "vitest";
import { StoreClient } from "../worker/client.js";
import type { Endpoint, Event, RequestMessage } from "../worker/protocol.js";
import { installUnloadGuard } from "./unloadGuard.js";

function fakeEndpoint() {
  const sent: RequestMessage[] = [];
  let listener: ((e: { data: Event }) => void) | undefined;
  const end = {
    postMessage: (m: RequestMessage) => void sent.push(m),
    addEventListener: (_t: "message", fn: (e: { data: Event }) => void) => void (listener = fn),
    removeEventListener: () => void (listener = undefined),
  } as Endpoint<Event, RequestMessage>;
  const reply = (id: number) => listener?.({ data: { type: "reply", id, ok: true, result: null } as Event });
  return { end, sent, reply };
}

function fakeWindow() {
  let fn: ((e: BeforeUnloadEvent) => void) | undefined;
  return {
    addEventListener: (_t: "beforeunload", f: (e: BeforeUnloadEvent) => void) => void (fn = f),
    removeEventListener: () => void (fn = undefined),
    /** true = das Fenster hätte nachgefragt. */
    unload(): boolean {
      let asked = false;
      const e = { preventDefault: () => void (asked = true), returnValue: undefined as unknown } as unknown as BeforeUnloadEvent;
      fn?.(e);
      return asked;
    },
  };
}

describe("Unload-Schutz (BSD-336)", () => {
  it("fragt nur, solange eine Änderung unterwegs ist; Lesen zählt nicht", () => {
    const { end, sent, reply } = fakeEndpoint();
    const client = new StoreClient(end);
    const win = fakeWindow();
    const off = installUnloadGuard(win, () => client.unsavedWrites);
    expect(win.unload()).toBe(false);
    void client.search("x").catch(() => undefined);
    void client.command({ op: "pageAncestors", id: "p" }).catch(() => undefined);
    expect(client.unsavedWrites).toBe(0);
    expect(win.unload()).toBe(false);
    void client.command({ op: "trash", ids: ["a"] });
    expect(client.unsavedWrites).toBe(1);
    expect(win.unload()).toBe(true);
    reply(sent[sent.length - 1]!.id);
    expect(client.unsavedWrites).toBe(0);
    expect(win.unload()).toBe(false);
    void client.command({ op: "trash", ids: ["b"] });
    off();
    expect(win.unload()).toBe(false);
  });

  it("protects unsaved meeting changes and links without blocking source lookups", () => {
    const { end, sent, reply } = fakeEndpoint();
    const client = new StoreClient(end);
    const win = fakeWindow();
    const off = installUnloadGuard(win, () => client.unsavedWrites);
    const id = "meeting";
    void client.calls({ op: "list" });
    void client.calls({ op: "get", id });
    void client.calls({ op: "contacts", id });
    void client.calls({ op: "search", query: "pilot" });
    void client.calls({ op: "followUpSource", id, taskID: "task" });
    expect(win.unload()).toBe(false);
    const reads = sent.length;
    void client.calls({ op: "eventNotes", eventID: "event", startMs: 1000, title: "Pilot" });
    void client.calls({ op: "attendees", id, expected: [], attendees: ["test@example.org"] });
    void client.calls({ op: "followUp", id, title: "Send offer", quote: "I will send it", segmentID: "line" });
    void client.calls({ op: "create" });
    void client.calls({ op: "rename", id, title: "Review" });
    void client.calls({ op: "delete", id });
    void client.linkObjects(id, "person");
    void client.unlinkObjects(id, "person");
    void client.unlinkWithUndo(id, "task");
    void client.undoUnlink("link-token");
    const writes = sent.slice(reads);
    expect(client.unsavedWrites).toBe(writes.length);
    for (const request of writes.reverse()) {
      expect(win.unload()).toBe(true);
      reply(request.id);
    }
    expect(win.unload()).toBe(false);
    for (const request of sent.slice(0, reads)) reply(request.id);
    off();
    client.dispose();
  });

  it("abgebrochene Verbindung zählt nicht mehr als unterwegs", () => {
    const { end } = fakeEndpoint();
    const client = new StoreClient(end);
    void client.command({ op: "trash", ids: ["a"] }).catch(() => undefined);
    client.dispose();
    expect(client.unsavedWrites).toBe(0);
  });
});
