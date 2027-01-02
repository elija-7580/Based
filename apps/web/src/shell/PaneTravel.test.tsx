// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Seitenwechsel einer Fläche am Desktop (#850): Richtung, Anfang oben, Rollstelle und reduzierte Bewegung.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaneTravel } from "./PaneTravel.js";
import { History, type Route, type TabsStorage } from "./router.js";

const isolatedTabs: TabsStorage = { load: () => undefined, save: () => undefined };
const page = (id: string): Route => ({ name: "page", id });

function historyAt(hash: string): History {
  const win = {
    location: { hash },
    history: {
      state: null as unknown,
      pushState(s: unknown, _t: string, url: string) { this.state = s; win.location.hash = url; },
      replaceState(s: unknown, _t: string, url: string) { this.state = s; win.location.hash = url; },
    },
    addEventListener: () => undefined,
  };
  return new History(win as unknown as Pick<Window, "location" | "history" | "addEventListener">, isolatedTabs);
}

describe("Richtung eines Tabs", () => {
  it("weiter, zurück, stehen geblieben und ein Tab, den es nicht mehr gibt", () => {
    const h = historyAt("#home"), id = h.activeID, home = h.route;
    h.navigate(page("a"));
    const a = h.route;
    expect(h.travel(id, home)).toBe(1);
    h.back();
    expect(h.travel(id, a)).toBe(-1);
    expect(h.travel(id, h.route)).toBe(0);
    h.forward();
    expect(h.travel(id, home)).toBe(1);
    expect(h.travel("closed", a)).toBe(0);
  });

  it("Home aus einer Seite heraus ist eine Rückkehr, auch wenn es ein Klick war", () => {
    const h = historyAt("#home");
    h.navigate(page("a"));
    const a = h.route;
    h.navigate({ name: "home" });
    expect(h.travel(h.activeID, a)).toBe(-1);
  });

  it("ersetzter Eintrag: von der Sache zur Liste geht es zurück", () => {
    const h = historyAt("#home");
    h.navigate({ name: "customer", id: "c" }, { replace: true });
    const customer = h.route;
    h.navigate({ name: "customers" }, { up: true });
    expect(h.canBack).toBe(false);
    expect(h.travel(h.activeID, customer)).toBe(-1);
  });

  it("bleibt am vollen Verlauf richtig, wenn vorn Einträge wegfallen", () => {
    const h = historyAt("#home");
    for (let i = 0; i < 60; i += 1) {
      const from = h.route;
      h.navigate(page(`p${i}`));
      expect(h.travel(h.activeID, from)).toBe(1);
    }
  });
});

describe("Seitenwechsel", () => {
  const SCROLLED = 900;
  let history: History, host: HTMLElement, root: Root, top: number, longest: number;
  let frames: FrameRequestCallback[], moves: { view: Element; from: unknown; motion: { onfinish: (() => void) | null; cancel: () => void } }[];

  function Screen() {
    const route = useSyncExternalStore(history.subscribe, () => history.route);
    return (
      <div className="panes"><div className="panel" data-pane-tab={history.activeID}>
        <div className="topbar" />
        {/* Eine Auswahl innerhalb einer Ansicht (hier Mail) behält ihren Platz im Baum. */}
        <article key={route.name === "page" ? route.id : route.name} className="page" />
        <PaneTravel id={history.activeID} route={route} history={history} />
      </div></div>
    );
  }
  const go = (step: () => void) => act(async () => { step(); });
  const view = () => host.querySelector<HTMLElement>("article")!;

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    frames = [];
    moves = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    // jsdom kennt keine Web Animations.
    HTMLElement.prototype.animate = function animate(this: HTMLElement, keyframes: unknown) {
      const motion = { onfinish: null, cancel: () => undefined };
      moves.push({ view: this, from: (keyframes as { left: string }[])[0]!.left, motion });
      return motion as unknown as Animation;
    };
    history = historyAt("#home");
    host = document.body.appendChild(document.createElement("main"));
    root = createRoot(host);
    await act(async () => root.render(<Screen />));
    top = 0;
    longest = SCROLLED;
    Object.defineProperty(host.querySelector(".panel")!, "scrollTop", { get: () => top, set: (v: number) => { top = Math.min(v, longest); } });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    vi.unstubAllGlobals();
  });

  it("das erste Laden bewegt nichts", () => { expect(moves).toEqual([]); });

  it("Öffnen kommt von rechts und beginnt oben, Zurück kommt von links an die alte Stelle", async () => {
    await go(() => history.navigate(page("a")));
    top = SCROLLED;
    await go(() => history.navigate(page("b")));
    expect(top).toBe(0);
    expect(moves.at(-1)).toMatchObject({ view: view(), from: "var(--space-2)" });
    expect(view().dataset.travel).toBe("forward");

    await go(() => history.back());
    expect(top).toBe(SCROLLED);
    expect(moves.at(-1)).toMatchObject({ view: view(), from: "calc(-1 * var(--space-2))" });
    expect(view().dataset.travel).toBe("back");
    // Die Kopfzeile bleibt stehen, und nach der Bewegung bleibt an der Ansicht nichts zurück.
    expect(moves.every((move) => move.view.matches("article"))).toBe(true);
    moves.at(-1)!.motion.onfinish!();
    expect(view().dataset.travel).toBeUndefined();
    expect(view().style.position).toBe("");
  });

  it("reduzierte Bewegung: nichts rückt herein, die Rollstelle kommt trotzdem zurück", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    await go(() => history.navigate(page("a")));
    top = SCROLLED;
    await go(() => history.navigate(page("b")));
    expect(top).toBe(0);
    await go(() => history.back());
    expect(top).toBe(SCROLLED);
    expect(moves).toEqual([]);
  });

  it("wechselt nur die Auswahl in einer Ansicht, bleibt sie ohne Bewegung an ihrer Stelle", async () => {
    await go(() => history.navigate({ name: "mail" }));
    moves = [];
    top = 300;
    await go(() => history.navigate({ name: "mail", thread: "t" }));
    expect(top).toBe(300);
    expect(moves).toEqual([]);
  });

  it("wer weitergeht, bevor die Seite wieder lang genug ist, verliert ihre Stelle nicht", async () => {
    await go(() => history.navigate(page("a")));
    top = SCROLLED;
    await go(() => history.navigate(page("b")));
    longest = 100; // der Inhalt ist noch nicht da
    await go(() => history.back());
    expect(top).toBe(100);
    await go(() => history.forward());
    longest = SCROLLED;
    await go(() => history.back());
    expect(top).toBe(SCROLLED);
  });
});
