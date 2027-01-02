// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { weekStartForLocale } from "@based/core";
import { phoneGestures } from "../phone/phonePrefs.js";
import { weekStartPref } from "../shell/storage.js";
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

  it("solange offen ist, wer eine Auswahl über dem Schirm zeichnet, zählt kein Tipp (Astra R1-003)", async () => {
    shell(`<div data-native-page="list:tasks"></div>`);
    start();
    expect(sent.at(-1)!.settles).toBeUndefined();
    document.body.insertAdjacentHTML("beforeend", `<div class="dbui-popover"></div>`);
    expect(await next()).toMatchObject({ covered: false, settles: true });
    await vi.advanceTimersByTimeAsync(300);
    expect(sent.at(-1)!.covered).toBe(true);
    expect(sent.at(-1)!.settles).toBeUndefined();
  });

  it("lädt der nächste Schirm, liegt das Web schon vor dem nächsten Bild durchsichtig da", async () => {
    shell(`<div data-native-page="list:tasks"></div>`);
    start();
    document.querySelector(".panel")!.innerHTML = `<div class="screen-loading" role="status"></div>`;
    // Nur der Beobachter des DOM ist dran, noch kein Bild.
    await Promise.resolve();
    expect(root.hasAttribute("data-native-waits")).toBe(true);
    await vi.advanceTimersByTimeAsync(50);
    expect(root.hasAttribute("data-native-waits")).toBe(true);
    // Lädt es zu lange, sagt es das Web selbst.
    await vi.advanceTimersByTimeAsync(700);
    expect(root.hasAttribute("data-native-waits")).toBe(false);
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

  it("ein neuer Name und ein neuer Rückweg kommen ohne Tipp an (P1-020)", async () => {
    shell(`<div data-native-page="chat:x"></div><span data-native-title="Old"></span><span><button>Leave</button></span>`);
    start();
    expect(sent.at(-1)).toMatchObject({ title: "Old" });
    document.querySelector<HTMLElement>("[data-native-title]")!.dataset.nativeTitle = "New";
    await vi.advanceTimersByTimeAsync(50);
    expect(sent.at(-1)).toMatchObject({ title: "New" });
    document.querySelector("button")!.parentElement!.setAttribute("data-native-back", "");
    await vi.advanceTimersByTimeAsync(50);
    expect(sent.at(-1)!.back).toBeTruthy();
  });

  it("„Swipe gestures: Off“ gilt auch für die Hülle (P1-026)", async () => {
    shell(`<div data-native-page="home"></div>`);
    start();
    expect(sent.at(-1)!.swipes).toBeUndefined();
    try {
      phoneGestures.set("off");
      await vi.advanceTimersByTimeAsync(50);
      expect(sent.at(-1)!.swipes).toBe(false);
    } finally { phoneGestures.set("on"); }
    await vi.advanceTimersByTimeAsync(50);
    expect(sent.at(-1)!.swipes).toBeUndefined();
  });

  // #682: Der Kalender begann am Samstag, die Datumsauswahl daneben am Montag.
  it("nennt der Hülle den Wochenbeginn des Kalenders, auch wenn er sich ändert", async () => {
    shell(`<div data-native-page="home"></div>`);
    start();
    expect(sent.at(-1)!.weekStart).toBe(weekStartForLocale());
    try {
      weekStartPref.set(6);
      await vi.advanceTimersByTimeAsync(50);
      expect(sent.at(-1)!.weekStart).toBe(6);
    } finally { weekStartPref.set(undefined); }
    await vi.advanceTimersByTimeAsync(50);
    expect(sent.at(-1)!.weekStart).toBe(weekStartForLocale());
  });

  it("nach dem Ende bringt eine späte Absage keine alte Leiste zurück (P1-034)", async () => {
    shell(`<div data-native-page="home"></div>`);
    accept = false;
    start();
    const before = sent.length;
    bars.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent.length).toBe(before);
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

it("nennt und misst den Titel, den man sieht (P1-021)", () => {
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  Element.prototype.getBoundingClientRect = function (this: Element) { return { bottom: this.matches(".area-title") ? 0 : 200 } as DOMRect; };
  // Projekt: Der Pfad im Kopf hat seinen Platz, ist aber versteckt. Es zählt die Überschrift im Inhalt.
  shell(`<div class="topbar"><nav style="visibility: hidden"><b class="crumb-current"><h1 class="area-title">Projects</h1></b></nav></div><span class="project-page-title"><h1>Studio</h1></span>`);
  expect(readHead(new Map(), false)).toMatchObject({ title: "Studio", showsTitle: false });
  // Nur der Pfad nennt den Ort, und er steht groß da: oben nicht noch einmal.
  shell(`<div class="topbar"><b class="crumb-current">Details</b></div>`);
  expect(readHead(new Map(), false)).toMatchObject({ title: "Details", showsTitle: false });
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
