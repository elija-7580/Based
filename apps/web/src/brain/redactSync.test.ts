// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { REDACT_KINDS } from "@based/brain";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RedactSync, type RedactValue } from "./redactSync.js";
import { BrainSettingsStore } from "./settings.js";

const URL_ = "https://based.example";
let saved: (RedactValue & { updatedAt: number }) | undefined, posts: RedactValue[], status: number | undefined, storage: Map<string, string>;

/** Ein Server mit einer Einstellung; `status` lässt ihn anders antworten. */
beforeEach(() => {
  saved = undefined; posts = []; status = undefined; storage = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) });
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (status) return Response.json({}, { status });
    if (init.method === "POST") { const v = JSON.parse(String(init.body)) as RedactValue; posts.push(v); saved = { ...v, updatedAt: (saved?.updatedAt ?? 0) + 1 }; }
    return Response.json(saved ? { configured: true, ...saved } : { configured: false });
  });
});
afterEach(() => vi.unstubAllGlobals());

const device = () => {
  const settings = new BrainSettingsStore();
  const sync = new RedactSync(() => ({ url: URL_, token: "bdo_a" }), settings);
  const set = (patch: Partial<RedactValue>) => settings.update((s) => ({ ...s, redact: { ...s.redact, ...patch } }));
  return { sync, set, now: () => { const { enabled, kinds, names } = settings.getState().redact; return { enabled, kinds, names }; } };
};
const all = [...REDACT_KINDS];

it("ein Gerät ohne eigene Wahl schreibt nichts und übernimmt, was am Server steht", async () => {
  const d = device();
  await d.sync.sync();
  expect(posts).toEqual([]);
  expect(d.sync.getState()).toBe("synced");
  saved = { enabled: true, kinds: ["EMAIL"], names: ["Ann Lee"], updatedAt: 7 };
  await d.sync.sync();
  expect(d.now()).toEqual({ enabled: true, kinds: ["EMAIL"], names: ["Ann Lee"] });
  expect(posts).toEqual([]);
});

it("was hier schon eingeschaltet war, kommt an den Server, und Änderungen folgen in beide Richtungen", async () => {
  const d = device();
  d.set({ enabled: true, names: ["Ann Lee"] });
  await d.sync.sync();
  expect(saved).toMatchObject({ enabled: true, kinds: all, names: ["Ann Lee"] });
  d.set({ enabled: false });
  await d.sync.sync();
  expect(saved!.enabled).toBe(false);
  saved = { ...saved!, enabled: true, updatedAt: saved!.updatedAt + 1 };
  await d.sync.sync();
  expect(d.now().enabled).toBe(true);
});

it("beim ersten Treffen und bei Änderungen auf beiden Seiten gilt das Strengere", async () => {
  const d = device();
  d.set({ enabled: true, kinds: ["EMAIL"], names: ["Ann Lee"] });
  saved = { enabled: false, kinds: all, names: ["Bo Ray"], updatedAt: 3 };
  await d.sync.sync();
  expect(d.now()).toEqual({ enabled: true, kinds: ["EMAIL"], names: ["Ann Lee", "Bo Ray"] });
  expect(saved).toMatchObject(d.now());
  d.set({ enabled: false });
  saved = { ...saved!, names: [...saved!.names, "Cy Fox"], updatedAt: saved!.updatedAt + 1 };
  await d.sync.sync();
  expect(d.now()).toMatchObject({ enabled: true, names: ["Ann Lee", "Bo Ray", "Cy Fox"] });
  expect(saved!.enabled).toBe(true);
});

it("scheitert das Senden, bleibt die Wahl hier stehen und geht beim nächsten Mal hinaus", async () => {
  const d = device();
  saved = { enabled: false, kinds: all, names: [], updatedAt: 1 };
  await d.sync.sync();
  d.set({ enabled: true });
  status = 500;
  await d.sync.sync();
  expect(d.sync.getState()).toBe("failed");
  expect(d.now().enabled).toBe(true);
  status = undefined;
  await d.sync.sync();
  expect(saved.enabled).toBe(true);
  expect(d.sync.getState()).toBe("synced");
  d.sync.start(() => () => {})();
});

it("sagt, wenn der Server die Einstellung nicht kennt oder dieses Gerät nichts angeht", async () => {
  const d = device();
  status = 404;
  await d.sync.sync();
  expect(d.sync.getState()).toBe("old");
  status = 403;
  await d.sync.sync();
  expect(d.sync.getState()).toBe("none");
});
