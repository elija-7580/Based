// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, vi } from "vitest";
import { SYNCED_BUT_INCOMPLETE, syncedButWaiting } from "@based/sync";
import { connectionRefused, NO_BASED_SERVER, syncConcern, syncText, TOKEN_REFUSED } from "./syncText.js";

test("der Zustand steht einmal da und ohne Protokolltext", () => {
  expect(syncText({ state: "synced", detail: "Synced · live (protocol v3) · 4 changes" })).toBe("Synced");
  // Astra E19-020: „Synced“ allein erst, wenn wirklich alles angekommen ist
  expect(syncText({ state: "synced", detail: `Synced · live (protocol v3) · ${syncedButWaiting(1)}` })).toBe("Synced · 1 change isn’t on the server yet.");
  expect(syncText({ state: "synced", detail: `Synced · live (protocol v3) · 4 changes · ${syncedButWaiting(12)} · ${SYNCED_BUT_INCOMPLETE}` })).toBe("Synced · 12 changes aren’t on the server yet.");
  expect(syncText({ state: "synced", detail: `Synced · live (protocol v3) · ${SYNCED_BUT_INCOMPLETE}` })).toContain("can’t be read yet");
  expect(syncText({ state: "local" })).toBe("On this device");
  expect(syncText({ state: "error", detail: 'HTTP 401 on sync/v2/push: {"error":"unauthorized"}' })).toBe("Sync error · " + TOKEN_REFUSED);
  expect(syncText({ state: "error", detail: "HTTP 404 on sync/v2/push" })).toBe("Sync error · " + NO_BASED_SERVER);
  expect(syncText({ state: "error", detail: "HTTP 500 on sync/v2/push: boom" })).toBe("Sync error · The server reported a problem (HTTP 500).");
  expect(syncText({ state: "error", detail: 'HTTP 409 on sync/v2/info: {"error":"protocol mismatch"}' })).toBe("Sync error · This server needs a newer sync format. Your changes stay on this device.");
  expect(syncText({ state: "error", detail: "HTTP 409 on sync/v2/push" })).toBe("Sync error · The server reported a problem (HTTP 409).");
  expect(syncText({ state: "offline", detail: "Failed to fetch" })).toBe(syncText({ state: "offline", detail: "Load failed" }));
  // Sätze, die der Worker schon für Menschen schreibt, und „nur im Speicher“ bleiben stehen
  expect(syncText({ state: "error", detail: "The server can't save changes. Check its free disk space." })).toContain("free disk space");
  expect(syncText({ state: "offline", detail: "Failed to fetch · In memory only" })).toContain("In memory only");
});

test("am Fuß der Leiste steht nur, was nicht stimmt oder Arbeit kosten kann", () => {
  for (const state of ["local", "synced", "syncing", "starting"] as const) expect(syncConcern({ state }), state).toBeUndefined();
  expect(syncConcern({ state: "memory" })).toBe("Not saved");
  expect(syncConcern({ state: "offline" })).toBe("Offline");
  expect(syncConcern({ state: "error", detail: "HTTP 500 on sync/v2/push" })).toBe("Sync error");
  expect(syncConcern({ state: "synced", detail: `Synced · live (protocol v3) · ${syncedButWaiting(2)}` })).toBe("Sync incomplete");
  expect(syncConcern({ state: "local", storageWarnings: ["Chats are not saved."] })).toBe("Storage warning");
  expect(syncConcern({ state: "synced", clockSkew: 400 })).toBe("Check clock");
  // Beim Gast liegt nie etwas auf dem Gerät: das ist kein Fehler. Kein Netz schon.
  expect(syncConcern({ state: "memory" }, true)).toBeUndefined();
  expect(syncConcern({ state: "offline" }, true)).toBe("Offline");
  // Ohne Leitung wartet Geschriebenes nur in diesem Fenster. Während es unterwegs ist, bleibt es still.
  expect(syncConcern({ state: "memory", sync: "offline", unsent: true }, true)).toBe("Not sent yet");
  expect(syncConcern({ state: "memory", sync: "syncing", unsent: true }, true)).toBeUndefined();
  expect(syncConcern({ state: "memory", sync: "offline" }, true)).toBeUndefined();
});

test("nur eine klare Ablehnung verhindert das Verbinden, ein Server ohne Antwort nicht", async () => {
  const config = { url: "http://localhost:1", token: "t" };
  const answer = (r: Response | Error) => vi.fn(async () => { if (r instanceof Error) throw r; return r; }) as unknown as typeof fetch;
  expect(await connectionRefused(config, answer(new Response("{}", { status: 401 })))).toMatch(/token/);
  expect(await connectionRefused(config, answer(new Response("", { status: 404 })))).toContain(NO_BASED_SERVER);
  expect(await connectionRefused(config, answer(new Response("<html>", { headers: { "content-type": "text/html" } })))).toContain(NO_BASED_SERVER);
  expect(await connectionRefused(config, answer(Response.json({ seq: 0 })))).toBeUndefined();
  expect(await connectionRefused(config, answer(new Response("", { status: 503 })))).toBeUndefined();
  expect(await connectionRefused(config, answer(new TypeError("Failed to fetch")))).toBeUndefined();
});
