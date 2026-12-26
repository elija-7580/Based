// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Eingang über die Worker-Schnittstelle (Host + Client über einen Testkanal, node:sqlite): ein beendeter Lauf wird
// von selbst zur Benachrichtigung, sie kommt mit dem `agents`-Ereignis an und übersteht einen Neustart.
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inboxRows, MAIN_AGENT_ID, unreadCount, type NotificationData, type Rec, type RunData, type SuggestionData } from "@based/brain";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

let hosts: StoreHost[] = [];
const dirs: string[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(file: string) {
  const toHost = new Set<(e: { data: RequestMessage }) => void>();
  const toClient = new Set<(e: { data: Event }) => void>();
  const end: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const db = openNodeDatabase(file);
  const host = new StoreHost({
    post: (e) => { const c = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: c }))); },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let q = Promise.resolve();
  toHost.add((e) => { q = q.then(() => host.handle(e.data)); });
  return { host, client: new StoreClient(end) };
}

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
};

describe("Eingang über den Store-Worker", () => {
  it("beendeter Lauf → Benachrichtigung von selbst; gelesen, erledigt, Undo; nach Neustart noch da", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-inbox-"));
    dirs.push(dir);
    const file = join(dir, "w.sqlite");
    const a = setup(file);
    await a.client.init({});
    await a.client.agentSnapshot();
    expect(a.client.getState().agents?.notifications).toEqual([]);
    const run = await a.client.agents<Rec<RunData>>({ op: "assign", to: { agentID: MAIN_AGENT_ID }, task: "Draft the launch plan" });
    await a.client.agents({ op: "updateRun", id: run.id, patch: { status: "failed", result: "No model is set up." } });
    // ohne weiteren Aufruf: der Worker gleicht nach der Änderung am Lauf selbst ab
    await until(() => (a.client.getState().agents?.notifications?.length ?? 0) === 1);
    const list = () => a.client.getState().agents!.notifications!;
    expect(list()[0]!.data).toMatchObject({ kind: "runFailed", state: "unseen", title: "Main agent could not finish", subject: "Draft the launch plan", target: { type: "run", id: run.id } });
    expect(unreadCount(list())).toBe(1);
    // und der Vorschlag „noch einmal versuchen“ steht in For you
    const suggestions = () => a.client.getState().agents!.suggestions!;
    expect(suggestions().map((s) => [s.data.kind, s.data.title, s.data.status])).toEqual([["prompt", "Try again: Draft the launch plan", "open"]]);

    const ids = inboxRows(list())[0]!.ids;
    expect(await a.client.agents<string[]>({ op: "inboxSeen", ids })).toEqual(ids);
    await until(() => unreadCount(list()) === 0);
    expect(await a.client.agents<string[]>({ op: "inboxDone", ids })).toEqual(ids);
    await until(() => inboxRows(list()).length === 0);
    await a.client.agents({ op: "inboxUndo", ids });
    await until(() => inboxRows(list()).length === 1);
    expect(list()[0]!.data.state).toBe("seen");

    // Vorschlag starten: ein neuer wartender Lauf, der Vorschlag läuft
    const started = await a.client.agents<Rec<SuggestionData>>({ op: "suggestionRun", id: suggestions()[0]!.id });
    expect(started.data.status).toBe("running");
    await a.client.agents({ op: "suggestionSettle", id: started.id, as: "dismissed" });
    await until(() => suggestions().find((s) => s.id === started.id)?.data.status === "dismissed");
    a.host.stop();

    const b = setup(file);
    await b.client.init({});
    const snap = await b.client.agentSnapshot();
    expect(snap.notifications?.map((n: Rec<NotificationData>) => [n.data.kind, n.data.state])).toEqual([["runFailed", "seen"]]);
    // ein Abgleich mit Terminen legt die Erinnerung an und meldet, was neu ist
    const now = Date.now();
    const out = await b.client.agents<{ created: Rec<NotificationData>[] }>({ op: "inboxSync", extra: { events: [{ id: "e1", title: "Standup", startMs: now + 5 * 60_000, endMs: now + 35 * 60_000, allDay: false }] } });
    expect(out.created.map((n) => [n.data.kind, n.data.subject])).toEqual([["event", "Standup"]]);
    expect((await b.client.agents<{ created: unknown[] }>({ op: "inboxSync" })).created).toEqual([]);
  });
});
