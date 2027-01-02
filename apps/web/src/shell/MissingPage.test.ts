// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { WireRecord } from "@based/core";
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { PageReplica } from "../worker/pageReplica.js";
import { arrivingText, missingPage, useTextArriving } from "./MissingPage.js";

it("„deleted“ heißt eine fehlende Seite nur, wenn dieses Gerät die Löschung kennt", () => {
  for (const sync of ["local", "syncing", "synced", "offline"] as const) expect(missingPage(sync, true)?.title).toBe("This page was deleted");
  expect(missingPage("synced", undefined)).toBeUndefined();
  for (const sync of ["starting", "syncing"] as const) expect(missingPage(sync, false)).toBeUndefined();
  for (const sync of ["offline", "error"] as const) expect(missingPage(sync, false)?.title).toBe("This page isn’t on this device yet");
  expect(missingPage("synced", false)?.title).toBe("This page isn’t in this workspace yet");
  expect(missingPage("local", false)?.title).toBe("This page isn’t in this workspace");
});

it("eine Seite, deren Text noch unterwegs ist, wird geöffnet oder ist noch nicht hier, aber nie gelöscht", () => {
  for (const sync of ["starting", "syncing", "synced"] as const) expect(arrivingText(sync)).toBeUndefined();
  for (const sync of ["offline", "error", "readonly", "memory"] as const) expect(arrivingText(sync)?.title).toBe("This page isn’t on this device yet");
});

/** Eine Replik, wie der Worker sie füllt; `seen` merkt sich je Zeichnen die Antwort des Hooks. */
function watching(records: WireRecord[], waiting?: true) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Der Worker antwortet nie: Davon darf die Anzeige nicht abhängen.
  const replica = new PageReplica({ request: () => new Promise(() => undefined) } as unknown as StoreClient, { pageID: "p", node: "here", records, ...(waiting ? { waiting } : {}) });
  const seen: boolean[] = [];
  const empty = () => replica.store.blocks.has("p") && replica.store.children("b:p").length === 0;
  const Probe = () => {
    useSyncExternalStore((fn) => replica.store.observe(() => fn()), () => replica.store.revision);
    seen.push(useTextArriving(replica, empty()));
    return null;
  };
  const root = createRoot(document.createElement("div"));
  return {
    replica, seen,
    start: () => act(async () => root.render(createElement(Probe))),
    get: (upserts: WireRecord[], now?: boolean) => act(async () => replica.receive(upserts, [], undefined, now)),
    change: (fn: () => void) => act(async () => fn()),
    done: () => act(async () => root.unmount()),
  };
}
const rec = (id: string, type: string, parent: string, millis = 1) => ({ kind: "block", data: { id, type, parent, sk: "a0", text: id, createdAt: 0, updatedAt: 0, stamp: { millis, counter: 0, node: "server" } } }) as unknown as WireRecord;

it("eine wartende Seite sagt es vom ersten Zeichnen an, bis ihr Text oder die Nachricht kommt, dass sie leer ist", async () => {
  for (const [upserts, name] of [[[rec("t", "text", "b:p")], "Text"], [[], "leer"]] as const) {
    const w = watching([rec("p", "page", "w")], true);
    await w.start();
    expect(new Set(w.seen), name).toEqual(new Set([true]));
    await w.get([...upserts], false);
    expect(w.seen.at(-1), name).toBe(false);
    await w.done();
  }
});

it("kommt die Seite erst, während sie offen ist, erscheint sie nicht erst als leerer Editor", async () => {
  const w = watching([]);
  await w.start();
  const from = w.seen.length;
  await w.get([rec("p", "page", "w")], true);
  expect(new Set(w.seen.slice(from))).toEqual(new Set([true]));
  await w.done();
});

it("eine Seite, in der schon jemand schreiben konnte, wird nie wartend, auch nicht nach einem Wechsel des Workers", async () => {
  const w = watching([rec("p", "page", "w")]);
  await w.start();
  await w.get([], true);
  await w.get([rec("p", "page", "w", 2)], true);
  await w.change(() => w.replica.reset({ records: [rec("p", "page", "w", 2)], waiting: true }));
  await w.get([rec("t", "text", "b:p")]);
  await w.change(() => w.replica.store.transact("Delete", (tx) => { tx.remove("block:t"); }));
  expect(new Set(w.seen)).toEqual(new Set([false]));
  await w.done();
});
