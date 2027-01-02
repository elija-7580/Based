// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Neuladen mit echtem StoreHost und StoreClient, jede Nachricht des Workers als eigener Task: Die Bestätigung einer
// Änderung darf nicht vor dem Stand ankommen, der sagt, dass sie nur in diesem Fenster liegt.
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, test, vi } from "vitest";
import { ROUTINE_PRESETS } from "../team/routines.js";
import { StoreClient } from "../worker/client.js";
import "../worker/features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import { StoreHost } from "../worker/host.js";
import type { Endpoint, Event, RequestMessage } from "../worker/protocol.js";
import { prompts } from "./prompts.js";
import { installSafeReload, safeReload } from "./safeReload.js";
import { onlyInWindow, storageAlertKind } from "./storageLoss.js";

const hosts: StoreHost[] = [];
afterEach(() => {
  hosts.splice(0).forEach((h) => h.stop());
  while (prompts.current()) prompts.settle(prompts.current()!.id, false);
});

async function setup(persistent: boolean) {
  const toHost = new Set<(e: { data: RequestMessage }) => void>(), toClient = new Set<(e: { data: Event }) => void>();
  const order: string[] = [];
  const db = openNodeDatabase(":memory:");
  const host = new StoreHost({
    post: (e) => {
      const copy = structuredClone(e);
      setTimeout(() => {
        order.push(copy.type === "status" ? `status:${copy.status.canUndo}` : copy.type);
        toClient.forEach((f) => f({ data: copy }));
      });
    },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent, ...(persistent ? {} : { note: "In memory only: the disk is full" }) }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let queue = Promise.resolve();
  toHost.add((e) => { queue = queue.then(() => host.handle(e.data)); });
  const end: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const client = new StoreClient(end);
  await client.init({});
  const status = () => client.getState().status;
  installSafeReload({
    confirm: async () => true,
    flush: () => client.settled(),
    onlyHere: () => onlyInWindow(storageAlertKind(status(), {}, false), status()),
    unsaved: () => client.unsavedWrites > 0,
  });
  await vi.waitFor(() => expect(status().state).not.toBe("starting"));
  await new Promise((r) => setTimeout(r, 20));
  order.length = 0;
  return { client, order, status };
}

test("the disk is full: the first change asks before the reload, even right after it was typed", async () => {
  const t = await setup(false);
  expect(t.status()).toMatchObject({ persistent: false, canUndo: false });
  void t.client.command({ op: "createPage", title: "Dentist at 10" });
  let reloaded = false;
  const done = safeReload({ reload: () => { reloaded = true; t.order.push("RELOAD"); } });
  await vi.waitFor(() => expect(reloaded || !!prompts.current(), t.order.join(" → ")).toBe(true));
  expect(t.order).not.toContain("RELOAD");
  expect(prompts.current()!.text).toContain("only in this window");
  expect(t.order.indexOf("status:true")).toBeLessThan(t.order.indexOf("reply"));
  prompts.settle(prompts.current()!.id, false);
  await done;
  expect(reloaded).toBe(false);
});

test("saved on this device: the same change reloads without a question", async () => {
  const t = await setup(true);
  void t.client.command({ op: "createPage", title: "Dentist at 10" });
  const reload = vi.fn();
  await safeReload({ reload });
  expect(reload).toHaveBeenCalledOnce();
  expect(prompts.current()).toBeUndefined();
});

test("the disk is full: what has no undo step, such as an import or a chat, asks before the reload too", async () => {
  const t = await setup(false);
  expect(t.status().changedHere).toBeUndefined();
  await t.client.command({ op: "seed", count: 1 });
  expect(t.status()).toMatchObject({ persistent: false, canUndo: false, changedHere: true });
  const reload = vi.fn();
  const done = safeReload({ reload });
  await vi.waitFor(() => expect(reload.mock.calls.length > 0 || !!prompts.current()).toBe(true));
  expect(reload).not.toHaveBeenCalled();
  expect(prompts.current()!.text).toContain("only in this window");
  prompts.settle(prompts.current()!.id, false);
  await done;
  expect(reload).not.toHaveBeenCalled();
});

test("the disk is full, but nothing was changed: what Based itself puts into a new workspace asks nothing", async () => {
  const t = await setup(false);
  const reload = vi.fn();
  await safeReload({ reload });
  expect(t.status().changedHere).toBeUndefined();
  expect(reload).toHaveBeenCalledOnce();
  expect(prompts.current()).toBeUndefined();
});

// CI-Lauf 53312095369: Der Abgleich des Eingangs schreibt gleich nach dem Start. Das ist nicht die Arbeit des Nutzers.
test("the disk is full: what the inbox adds by itself after the start asks nothing, a change after it does", async () => {
  const t = await setup(false);
  const routineIdeas = ROUTINE_PRESETS.map(({ id, name, when, prompt, description }) => ({ id, name, when, prompt, description }));
  await t.client.agents({ op: "inboxSync", extra: { routineIdeas } });
  expect((await t.client.agents<{ suggestions: unknown[] }>({ op: "snapshot" })).suggestions).not.toEqual([]);
  const reload = vi.fn();
  void safeReload({ reload });
  await vi.waitFor(() => expect(reload.mock.calls.length > 0 || !!prompts.current()).toBe(true));
  expect(prompts.current()).toBeUndefined();
  expect(reload).toHaveBeenCalledOnce();

  await t.client.command({ op: "seed", count: 1 });
  expect(t.status().changedHere).toBe(true);
});
