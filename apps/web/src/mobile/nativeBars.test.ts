// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followBars, readHead, readRecording, type BarState } from "./nativeBars.js";

it("nennt der Hülle den Knopf einer laufenden Aufnahme", () => {
  document.body.innerHTML = `<section class="based-recording" data-tone="live"><span class="based-recording-label">Recording</span><strong class="based-recording-time">0:03</strong><button type="button"><span>Stop</span></button></section>`;
  expect(readRecording()).toEqual({ label: "Recording", time: "0:03", action: "Stop", live: true });
});

const root = document.documentElement;
const shell = (inside: string, after = "") => { document.body.innerHTML = `<div class="shell" data-phone><div class="panel">${inside}</div></div>${after}`; };
const BACK = `<span class="history-buttons"><button aria-label="Back">Back</button></span>`;

describe("Leisten der Hülle", () => {
  let accept: boolean, sent: BarState[], bars: ReturnType<typeof followBars>;
  const port = { postMessage: async (m: unknown) => { const { state } = m as { state: BarState | null }; if (state) sent.push(state); if (!accept) throw new Error("Unreadable bars."); return true; } };
  const start = () => { bars = followBars(port, () => ({ tabs: [{ id: "home", label: "Home", symbol: "house" }], tab: "home", ask: "Ask Based…", speak: "Record an idea" }), { tab: () => undefined, ask: () => undefined, speak: () => undefined, create: () => [], places: () => [] }); };
  const next = async () => { bars.update(); await vi.advanceTimersByTimeAsync(50); return sent.at(-1)!; };
  beforeEach(() => {
    vi.useFakeTimers();
    accept = true; sent = [];
    // jsdom kennt keine Maße: Gezeichnet ist alles, und ein Hinweis liegt höher, sobald unten „Reply“ schwebt (phone/native.css).
    Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
    Element.prototype.getBoundingClientRect = () => ({ x: 20, y: root.dataset.nativeScreen?.startsWith("thread:") ? 640 : 700, width: 360, height: 48, bottom: 0 }) as DOMRect;
  });
  afterEach(() => { bars.stop(); vi.useRealTimers(); });

  it("misst einen Hinweis erst, wenn er an seinem neuen Platz liegt (P1-008)", async () => {
    shell(`<div data-native-page="list:mail"></div>`, `<output class="based-toast">Archived</output>`);
    start();
    expect(sent.at(-1)!.islands).toEqual([{ x: 20, y: 700, width: 360, height: 48 }]);
    document.querySelector<HTMLElement>("[data-native-page]")!.dataset.nativePage = "thread:t1";
    expect((await next()).islands).toEqual([{ x: 20, y: 640, width: 360, height: 48 }]);
  });

  it("die Suche nennt nicht das „Zurück“ der Seite darunter (P1-007)", async () => {
    shell(`${BACK}<div data-native-page="page:b"></div>`);
    start();
    expect(sent.at(-1)!.back).toBeTruthy();
    document.body.insertAdjacentHTML("beforeend", `<div data-native-page="search"></div>`);
    const search = await next();
    expect(search).toMatchObject({ screen: "search", tab: "search" });
    expect(search.back).toBeUndefined();
  });

  it("konnte die Hülle nie eine Leiste zeichnen, zeigt das Web seine eigene (P1-010)", async () => {
    shell(`<div data-native-page="home"></div>`);
    accept = false;
    start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent.length).toBe(6);
    expect(root.hasAttribute("data-native-bars")).toBe(false);
    accept = true;
    await next();
    await vi.advanceTimersByTimeAsync(50);
    expect(root.hasAttribute("data-native-bars")).toBe(true);
    expect(root.dataset.nativeScreen).toBe("home");
  });

  it("nach einer gezeichneten Leiste bleibt sie trotz einer unlesbaren Meldung (P1-010)", async () => {
    shell(`<div data-native-page="home"></div>`);
    start();
    await vi.advanceTimersByTimeAsync(50);
    accept = false;
    document.querySelector<HTMLElement>("[data-native-page]")!.dataset.nativePage = "inbox";
    await next();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(root.hasAttribute("data-native-bars")).toBe(true);
    accept = true;
    expect((await next()).screen).toBe("inbox");
  });
});

it("ein geschlossenes, noch eingebautes Popover deckt nichts ab (P1-014)", () => {
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  const covered = () => readHead(new Map(), false).covered;
  // jsdom kennt keine Popover: `:popover-open` steht hier für `data-shown`.
  const own = Document.prototype.querySelector;
  Document.prototype.querySelector = function (selector: string) { return own.call(this, selector.replaceAll(":popover-open", "[data-shown]")); };
  try {
    for (const html of [`<div class="dbui-popover" popover="manual"></div>`, `<dialog popover="manual"><div class="row-peek-body"></div></dialog>`]) {
      shell(`<div data-native-page="list:tasks"></div>`, html);
      expect(covered()).toBe(false);
      document.querySelector("[popover]")!.setAttribute("data-shown", "");
      expect(covered()).toBe(true);
    }
    // Ohne `popover` ist die Auswahl offen, solange es sie gibt.
    shell(`<div data-native-page="list:tasks"></div>`, `<div class="dbui-popover"></div>`);
    expect(covered()).toBe(true);
  } finally { Document.prototype.querySelector = own; }
});
