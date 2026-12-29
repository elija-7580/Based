// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Notion-Import: ein Klick ist ein Lauf, „Cancel“ gilt auch vor der Verbindung, eine Prüfung gehört zu ihrem Token.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotionWorkspaceImport } from "@based/core";
import type { StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";

const t = vi.hoisted(() => ({ connect: [] as (() => void)[], runs: 0 }));
vi.mock("../shell/notionTransport.js", async (load) => ({ ...(await load<object>()),
  notionToken: { has: async () => true, get: async () => "saved", set: async () => undefined },
  notionTransport: () => new Promise((r) => { t.connect.push(() => r({})); }),
}));
vi.mock("../worker/notionApiClient.js", async (load) => ({ ...(await load<object>()),
  runNotionImport: () => { t.runs++; return { result: Promise.resolve({ payload: {}, report: "" }), cancel: () => undefined }; },
}));
const { NotionImport } = await import("./NotionImport.js");

let view: ReturnType<typeof mountView>, commits: number, done: number;
const settle = () => new Promise((r) => setTimeout(r, 20));
const submit = () => flushSync(() => { document.querySelector("form.notion-import")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  t.connect = []; t.runs = 0; commits = 0; done = 0;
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
