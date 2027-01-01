// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import type { StoreClient } from "../worker/client.js";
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

it("wartet auf den Text, bis er da ist oder die Seite wirklich leer ist; danach bleibt sie beschreibbar", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const listeners = new Set<() => void>();
  let status: { arriving?: number } = { arriving: 0 }, waiting = true, asked = 0;
  const client = {
    subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
    getState: () => ({ status }),
    command: async () => { asked++; return waiting; },
  } as unknown as StoreClient;
  let arriving: boolean | undefined;
  const Probe = ({ id, empty }: { id: string; empty: boolean | undefined }) => { arriving = useTextArriving(client, id, empty); return null; };
  const root = createRoot(document.createElement("div"));
  const show = (id: string, empty: boolean | undefined) => act(async () => root.render(createElement(Probe, { id, empty })));
  await show("a", undefined);
  expect([arriving, asked]).toEqual([false, 0]);
  await show("a", true);
  expect(arriving).toBe(true);
  await show("a", false); // der Text ist da
  expect(arriving).toBe(false);
  await show("a", true); // und jemand löscht ihn
  expect(arriving).toBe(false);
  await show("b", true);
  expect(arriving).toBe(true);
  waiting = false; // der Server hat sie ganz geschickt, sie ist leer
  await act(async () => { status = { arriving: 1 }; for (const f of listeners) f(); });
  expect(arriving).toBe(false);
  status = {};
  asked = 0;
  await show("c", true);
  expect([arriving, asked]).toEqual([false, 0]);
  await act(async () => root.unmount());
});

/** Je Zeichnen die Antwort des Hooks; der Worker antwortet erst auf `answer`. */
function watching() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const listeners = new Set<() => void>(), seen: boolean[] = [];
  const pending: ((waiting: boolean) => void)[] = [];
  let status: { arriving?: number } = {};
  const client = {
    subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
    getState: () => ({ status }),
    command: () => new Promise<boolean>((done) => { pending.push(done); }),
  } as unknown as StoreClient;
  const Probe = ({ id }: { id: string }) => { seen.push(useTextArriving(client, id, true)); return null; };
  const root = createRoot(document.createElement("div"));
  return {
    seen,
    show: (id: string) => act(async () => root.render(createElement(Probe, { id }))),
    become: (next: typeof status) => act(async () => { status = next; for (const f of listeners) f(); }),
    answer: (waiting: boolean) => act(async () => { for (const done of pending.splice(0)) done(waiting); }),
    done: () => act(async () => root.unmount()),
  };
}

it("beginnt ein großer Abgleich, während eine leere Seite offen ist, bleibt sie ohne Unterbrechung stehen", async () => {
  const w = watching();
  await w.show("open");
  await w.become({ arriving: 0 });
  await w.answer(false);
  await w.become({ arriving: 1 });
  await w.become({});
  // Auch beim nächsten Mal
  await w.become({ arriving: 0 });
  await w.answer(false);
  expect(new Set(w.seen)).toEqual(new Set([false]));
  await w.done();
});

it("nach einem Neustart kommt der Stand etwas später: Dann wird die Seite doch noch zum Hinweis", async () => {
  const w = watching();
  await w.show("half");
  await w.become({ arriving: 0 });
  await w.answer(true);
  expect(w.seen.at(-1)).toBe(true);
  // Eine alte Antwort gilt nicht für den nächsten Abgleich
  await w.become({});
  const from = w.seen.length;
  await w.become({ arriving: 0 });
  await w.answer(false);
  expect(new Set(w.seen.slice(from))).toEqual(new Set([false]));
  await w.done();
});
