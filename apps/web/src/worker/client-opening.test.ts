// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Start zeichnet nicht für jede Nachricht des Workers alles neu: gezählt, nicht gestoppt.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StoreClient } from "./client.js";
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

function open() {
  const sent: RequestMessage[] = [];
  let listener: ((e: { data: Event }) => void) | undefined;
  const client = new StoreClient({
    postMessage: (m: RequestMessage) => void sent.push(m),
    addEventListener: (_t: "message", fn: (e: { data: Event }) => void) => void (listener = fn),
    removeEventListener: () => void (listener = undefined),
  } as Endpoint<Event, RequestMessage>);
  let notified = 0;
  client.subscribe(() => { notified += 1; });
  const event = (ev: unknown) => listener?.({ data: ev as Event });
  return { client, sent, event, reply: (id: number, result: unknown) => event({ type: "reply", id, ok: true, result }), count: () => notified };
}
const outline = { type: "outline", outline: { nodes: {}, trash: [] } };
const titles = { type: "titles", titles: { a: "A" }, full: true };
const status = (state = "local") => ({ type: "status", status: { state, persistent: true, canUndo: false, canRedo: false } });
const snapshot = (status = "queued") => ({ runs: [{ id: "r", data: { status } }], projects: [{ id: "p", name: "P" }], notifications: [] });

describe("StoreClient: Öffnen", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("Struktur, Titel, Status und init melden sich einmal zusammen", async () => {
    const { client, sent, event, reply, count } = open();
    const init = client.init();
    event(outline); event(titles); event(status()); event(status("syncing"));
    expect(client.getState().titles.get("a")).toBe("A"); // der Stand selbst wartet nicht
    expect(count()).toBe(0);
    reply(sent[0]!.id, { persistent: true });
    await init;
    expect(client.getState()).toMatchObject({ ready: true, status: { state: "syncing" } });
    expect(count()).toBe(1);
    vi.runAllTimers();
    expect(count()).toBe(1);
  });

  it("dauert init länger, erscheint der Stand trotzdem", () => {
    const { event, count } = open();
    event(outline); event(titles);
    vi.advanceTimersByTime(60);
    expect(count()).toBe(1);
  });

  it("ein Fehler beim Öffnen meldet sofort; nach ready meldet jede Änderung sofort", async () => {
    const failed = open();
    const init = failed.client.init().catch(() => undefined);
    failed.event({ type: "reply", id: failed.sent[0]!.id, ok: false, error: "x" });
    await init;
    expect(failed.count()).toBe(1);
    const { client, sent, event, reply, count } = open();
    const ok = client.init();
    reply(sent[0]!.id, {});
    await ok;
    event(outline); event(titles);
    expect(count()).toBe(3);
  });

  it("derselbe Stand auf Nachfrage noch einmal meldet nichts, und Unverändertes behält seine Objekte", async () => {
    const { client, sent, event, reply, count } = open();
    const init = client.init();
    reply(sent[0]!.id, {});
    await init;
    event(status()); event(status());
    expect(count()).toBe(2);
    const first = client.agentSnapshot();
    reply(sent.at(-1)!.id, snapshot());
    await first;
    const before = client.getState().agents!;
    expect(count()).toBe(3);
    const second = client.agentSnapshot();
    reply(sent.at(-1)!.id, snapshot());
    expect(await second).toBe(before);
    // Ein Ereignis meldet immer: Der Worker schickt es auch für etwas, das nicht im Stand steht (Antwort auf einen
    // Kommentar), und wer auf den Stand hört, fragt dann nach.
    event({ type: "agents", snapshot: snapshot() });
    expect(count()).toBe(4);
    expect(client.getState().agents).not.toBe(before);
    expect(client.getState().agents!.runs).toBe(before.runs);
    event({ type: "agents", snapshot: snapshot("running") });
    expect(count()).toBe(5);
    expect(client.getState().agents!.projects).toBe(before.projects);
    expect(client.getState().agents!.runs[0]!.data.status).toBe("running");
  });
});
