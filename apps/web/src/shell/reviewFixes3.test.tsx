// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Durchsicht vom 26.12.2026, mittlere Befunde, dritter Teil: Navigation, Import, Kommentare, Dateien. Die Nummern
// stehen im Entwicklungslog.
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";
import { composing } from "./composing.js";
import { failure } from "./account.js";
import { History } from "./router.js";
import { holdTyping } from "./holdTyping.js";
import { lazyView } from "./lazyView.js";
import { offerUndo, lastStep } from "./pageUndo.js";
import { cycleRegion } from "./regions.js";
import { ViewBoundary } from "./ViewBoundary.js";
import { PageUndo } from "../components/PageUndo.js";
import { prepareInWorker } from "../worker/importClient.js";
import { HybridImportManager } from "../worker/notionHybridClient.js";

let view: ReturnType<typeof mountView> | undefined;
beforeEach(() => { localStorage.clear(); location.hash = ""; });
afterEach(() => { view?.close(); view = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren(); });

it("C15-1: ein Bereich, der nicht laden konnte, lädt beim nächsten Versuch neu", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let tries = 0;
  const View = lazyView(async () => { if (++tries === 1) throw new Error("offline"); return () => <p>Tasks</p>; });
  const open = (key: string) => <ViewBoundary key={key} area="Tasks"><Suspense fallback={null}><View /></Suspense></ViewBoundary>;
  view = mountView(open("a"));
  await vi.waitFor(() => expect(tries).toBe(1));
  await vi.waitFor(() => expect(view!.host.textContent).not.toBe(""));
  view.render(open("b"));
  await vi.waitFor(() => expect(view!.host.textContent).toBe("Tasks"));
});

describe("C15-2: „New task“ mit ungespeichertem Entwurf", () => {
  const route = { name: "tasks" } as const;
  const start = () => {
    const h = new History(window, { load: () => undefined, save: () => undefined });
    let answer: (go: boolean) => void = () => {};
    h.setLeaveGuard({ needs: () => true, ask: () => new Promise<boolean>((r) => { answer = r; }) } as never);
    return { h, answer: (go: boolean) => answer(go) };
  };
  it("legt erst an, wenn wirklich gewechselt wurde", async () => {
    const { h, answer } = start(), then = vi.fn();
    h.navigate(route, { then });
    expect(then).not.toHaveBeenCalled();
    answer(true);
    await vi.waitFor(() => expect(then).toHaveBeenCalledTimes(1));
    expect(h.route.name).toBe("tasks");
  });
  it("„Keep editing“ legt nichts an", async () => {
    const { h, answer } = start(), then = vi.fn();
    h.navigate(route, { then });
    answer(false);
    await new Promise((r) => setTimeout(r, 5));
    expect(then).not.toHaveBeenCalled();
    expect(h.route.name).not.toBe("tasks");
  });
});

it("C15-4: Getipptes wartet auf ein Feld, das erst nach drei Sekunden kommt", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const insert = vi.fn();
  document.execCommand = insert as never;
  holdTyping();
  for (const key of ["M", "i"]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(5_000);
  const input = document.body.appendChild(document.createElement("input"));
  input.focus();
  vi.advanceTimersByTime(10);
  expect(insert).toHaveBeenCalledWith("insertText", false, "Mi");
});

it("C15-5: gibt es die Person nicht mehr, heißt es nicht „Server aktualisieren“", async () => {
  const say = async (body: string) => (await failure(new Response(body, { status: 404 }), "x")).message;
  expect(await say(JSON.stringify({ error: "Not found" }))).toContain("no longer exists");
  expect(await say("nope")).toContain("Update the server");
});

it("C16-3: scheitert „Undo“ im Hinweis eines Bereichs, steht es da und der Schritt bleibt", async () => {
  view = mountView(<PageUndo client={{ subscribe: () => () => {} } as unknown as StoreClient} onOpenPage={() => {}} />);
  const undo = offerUndo(undefined, () => Promise.reject(new Error("read-only")), { label: "Moved" });
  await undo();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Couldn’t undo that."));
  expect(lastStep()?.label).toBe("Moved");
});

it("C16-4: F6 bleibt in der aktiven Hälfte", () => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as never);
  document.body.innerHTML = `<nav class="sidebar"><button class="nav-row">Home</button></nav>
    <div class="panel"><div class="topbar"><button id="l">l</button></div><button>L</button></div>
    <div class="panel" data-active><div class="topbar"><button id="r">r</button></div><button id="R">R</button></div>`;
  document.querySelector<HTMLElement>(".nav-row")!.focus();
  expect(cycleRegion(document, 1)).toBe("header");
  expect(document.activeElement?.id).toBe("r");
  expect(cycleRegion(document, 1)).toBe("page");
  expect(document.activeElement?.id).toBe("R");
});

it("C17-9: das Enter der Eingabehilfe zählt auch in WebKit nicht", () => {
  expect(composing({ keyCode: 229, nativeEvent: { isComposing: false } })).toBe(true);
  expect(composing({ keyCode: 13, nativeEvent: { isComposing: true } })).toBe(true);
  expect(composing({ keyCode: 13, nativeEvent: { isComposing: false } })).toBe(false);
});

describe("C18-5: das Programm des Imports lädt nicht", () => {
  const broken = () => {
    const on: Record<string, () => void> = {};
    return { fail: () => on.error!(), worker: { addEventListener: (t: string, f: () => void) => { on[t] = f; }, postMessage: () => {}, terminate: () => {} } };
  };
  it("Dateien: der Import endet mit einer Meldung", async () => {
    const w = broken(), job = prepareInWorker([], () => {}, () => w.worker as never);
    w.fail();
    await expect(job.result).rejects.toThrow("couldn’t run");
  });
  it("Notion: Fehler statt „Connecting…“, und ein neuer Start geht", () => {
    const w = broken(), m = new HybridImportManager(), client = { importRun: () => ({}) };
    const start = () => m.start({ client, transport: {}, token: "t", mode: "full", make: () => w.worker } as never);
    start();
    m.cancel();
    w.fail();
    expect(m.getStatus().k).toBe("error");
    start();
    expect(m.getStatus().k).toBe("running");
  });
});
