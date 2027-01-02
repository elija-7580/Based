// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Notion-Import: ein Klick ist ein Lauf, „Cancel“ gilt auch vor der Verbindung, eine Prüfung gehört zu ihrem Token.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotionWorkspaceImport } from "@based/core";
import type { StoreClient } from "../worker/client.js";
import { ImportCancelledError } from "../worker/importClient.js";
import { mountView } from "../test/dom.js";

const t = vi.hoisted(() => ({ connect: [] as (() => void)[], runs: 0, preview: undefined as object | undefined, answers: [] as boolean[] }));
vi.mock("../shell/notionTransport.js", async (load) => ({ ...(await load<object>()),
  notionToken: { has: async () => true, get: async () => "saved", set: async () => undefined },
  notionTransport: () => new Promise((r) => { t.connect.push(() => r({})); }),
}));
vi.mock("../worker/notionApiClient.js", async (load) => ({ ...(await load<object>()),
  runNotionImport: (s: { onPreview?: (p: object) => void }) => {
    t.runs++;
    const done = { payload: {}, report: "" };
    if (!t.preview) return { result: Promise.resolve(done), confirm: () => undefined, cancel: () => undefined };
    let finish!: (v: object) => void, stop!: (e: Error) => void;
    const result = new Promise((ok, no) => { finish = ok; stop = no; });
    s.onPreview?.(t.preview);
    return { result, confirm: () => { t.answers.push(true); finish(done); }, cancel: () => { t.answers.push(false); stop(new ImportCancelledError()); } };
  },
}));
const { NotionImport } = await import("./NotionImport.js");
const { hybridImport } = await import("../worker/notionHybridClient.js");

let view: ReturnType<typeof mountView>, commits: number, done: number;
const settle = () => new Promise((r) => setTimeout(r, 20));
const submit = () => flushSync(() => { document.querySelector("form.notion-import")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  t.connect = []; t.runs = 0; t.preview = undefined; t.answers = []; commits = 0; done = 0;
  const client = { hybridPending: async () => [], importRun: () => ({ asset: async () => undefined, discard: async () => 0, commit: async () => { commits++; return {}; } }) } as unknown as StoreClient;
  view = mountView(<NotionImport client={client} onBack={() => undefined} onBusy={() => undefined} onClose={() => undefined} onDone={() => { done++; }} />);
  await settle();
});
afterEach(() => { view.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("zweimal schnell „Import“ startet einen Lauf und schreibt einmal", async () => {
  const form = document.querySelector("form.notion-import")!;
  for (let i = 0; i < 2; i++) form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await settle();
  t.connect.forEach((go) => go());
  await settle();
  expect([t.connect.length, t.runs, commits, done]).toEqual([1, 1, 1, 1]);
});

it("„Cancel“ bei „Connecting to Notion…“ führt zurück und schreibt nichts; ein neuer Versuch geht", async () => {
  submit();
  await settle();
  view.press("Cancel");
  expect(document.querySelector("form.notion-import")).not.toBeNull();
  t.connect[0]!();
  await settle();
  expect([t.runs, commits]).toEqual([0, 0]);
  submit();
  await settle();
  t.connect[1]!();
  await settle();
  expect([t.runs, commits]).toEqual([1, 1]);
});

it("eine späte Antwort zum vorigen Token gilt nicht für das neue, ob gut oder schlecht", async () => {
  const asked = new Map<string, { ok: (who: string) => void; no: (e: Error) => void }>();
  vi.spyOn(NotionWorkspaceImport, "verify").mockImplementation(((token: string) => new Promise<string>((ok, no) => asked.set(token, { ok, no }))) as never);
  const token = (value: string) => flushSync(() => {
    const el = document.querySelector<HTMLInputElement>('input[aria-label="Integration token"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const late of ["good", "bad"]) {
    const [a, b] = ["A" + late, "B" + late];
    for (const x of [a, b]) { token(x); view.press("Check"); await settle(); t.connect.at(-1)!(); await settle(); }
    asked.get(b)!.ok("Team " + b);
    await settle();
    if (late === "good") asked.get(a)!.ok("Team " + a); else asked.get(a)!.no(new Error("refused"));
    await settle();
    expect(document.querySelector("[data-testid=notion-verified]")?.textContent).toBe("Connected as Team " + b);
    expect(document.querySelector("[role=alert]")).toBeNull();
  }
});

it("#898: erst die Vorschau; „Cancel“ schreibt nichts, „Start import“ schreibt einmal", async () => {
  t.preview = { source: "everything", roots: ["Home"], rootCount: 1, pages: 2, rows: 0, databases: 0, atLeast: false, limits: [] };
  for (const [i, answer] of (["Cancel", "Start import"] as const).entries()) {
    submit();
    await settle();
    t.connect[i]!();
    await settle();
    expect(document.querySelector("[data-testid=notion-preview]")?.textContent).toContain("2 pages");
    expect(commits).toBe(0);
    view.press(answer);
    await settle();
  }
  expect([t.answers, commits, done]).toEqual([[false, true], 1, 1]);
});

/** Der Verwalter im gegebenen Stand, wie nach einem Lauf. */
const show = async (status: Partial<typeof hybridImport.status>) => {
  flushSync(() => (hybridImport as unknown as { set(s: object): void }).set({ structureReady: false, remaining: 0, waitingForZip: 0, ...status }));
  await settle();
};
const hybridError = () => document.querySelector("[data-testid=hybrid-error]");

it("Hybridimport scheitert vor der Bestätigung: Bericht ja, „Nothing is lost“ und „Continue“ nein", async () => {
  await show({ k: "error", error: "Notion rejected the integration token.", diagnostic: "report" });
  expect(hybridError()?.textContent).not.toMatch(/Nothing is lost|Continue/);
  expect(hybridError()?.querySelector("[data-testid=notion-copy-report]")).not.toBeNull();
  view.press("Hide");
  await settle();
  expect(hybridError()).toBeNull();
});

it("voller Speicher: Ein angehaltener Import sagt, dass er einen Neustart nicht übersteht", async () => {
  await show({ k: "paused", structureReady: true, remaining: 2, unsaved: true });
  expect(document.querySelector("[data-testid=hybrid-paused]")?.textContent).toMatch(/no room on this device/);
  await show({ k: "idle" });
});

it("abgebrochener Abgleich: eine Meldung, und „Update from Notion“ bleibt, auch bei einem früher hängen gebliebenen Stand", async () => {
  const state = vi.spyOn(hybridImport, "savedState").mockReturnValue({ version: 1, phase: "structure", watermark: "2026-12-01T00:00:00.000Z" } as never);
  await show({ k: "idle", updateStopped: true });
  const note = document.querySelector("[data-testid=hybrid-update]");
  expect(note?.textContent).toContain("Update stopped. Nothing was changed.");
  expect(note?.textContent).toContain("Update from Notion");
  state.mockRestore();
  await show({ k: "idle" });
});

it("Stand nicht zuzuordnen: der Dialog sagt, dass ein voller Import nötig ist", async () => {
  const ask = vi.spyOn(hybridImport, "needsFullImport").mockResolvedValue(true);
  await show({ k: "done" });
  await show({ k: "idle" });
  expect(document.querySelector("[data-testid=hybrid-again]")?.textContent).toMatch(/full import.*Update from Notion/);
  expect(document.querySelector("[data-testid=hybrid-update]")).toBeNull();
  ask.mockRestore();
});
