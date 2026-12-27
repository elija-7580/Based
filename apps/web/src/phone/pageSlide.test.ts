// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { History, Route } from "../shell/router.js";
import { installPageSlide, type PageSlide } from "./pageSlide.js";

/** jsdom bewegt nichts: Eine Bewegung endet, wenn der Test es sagt. */
let running: { finish(): void; cancel(): void; live: boolean }[] = [];
let entries: Route[], tell: () => void, slide: PageSlide;
const back = vi.fn();
const open = (id: string) => { entries.push({ name: "page", id }); tell(); };
const land = async () => { for (const m of running.splice(0)) if (m.live) m.finish(); await new Promise((done) => setTimeout(done)); };

beforeEach(() => {
  document.body.innerHTML = `<div class="shell" data-phone><div class="main"><div class="panel"></div></div></div>`;
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: 400 });
  Element.prototype.animate = function () {
    let finish = () => undefined as void, cancel = () => undefined as void;
    const finished = new Promise<void>((yes, no) => { finish = yes; cancel = () => no(new DOMException("", "AbortError")); });
    const move = { live: true, finish, cancel: () => { move.live = false; cancel(); }, finished, playState: "running" };
    finished.catch(() => undefined);
    running.push(move);
    return move as unknown as Animation;
  };
  entries = [{ name: "home" }, { name: "page", id: "b" }];
  back.mockReset();
  slide = installPageSlide({
    get place() { return { key: `t:${entries.length}:0`, depth: entries.length }; }, get route() { return entries.at(-1)!; }, canBack: true, back,
    subscribe: (then: () => void) => { tell = then; return () => { tell = () => undefined; }; },
  } as unknown as History);
});
afterEach(() => { slide.stop(); running = []; Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth"); Reflect.deleteProperty(Element.prototype, "animate"); });

const swipe = () => { expect(slide.grab()).toBe(true); slide.move(300); slide.release(true); };
const panel = () => document.querySelector<HTMLElement>(".panel:not([data-slide])")!;

it("führt nach dem Randzug zurück", async () => {
  swipe();
  expect(back).not.toHaveBeenCalled();
  await land();
  expect(back).toHaveBeenCalledTimes(1);
});

it("springt nicht von einer Seite weg, die sich unterwegs geöffnet hat (P1-015)", async () => {
  swipe();
  open("c");
  await land();
  expect(back).not.toHaveBeenCalled();
  expect(panel().style.transform).toBe("");
  // Der nächste Zug gilt wieder.
  swipe();
  await land();
  expect(back).toHaveBeenCalledTimes(1);
});

it("springt auch nicht weg, wenn die neue Seite die alte ersetzt hat", async () => {
  swipe();
  entries[1] = { name: "page", id: "c" };
  tell();
  await land();
  expect(back).not.toHaveBeenCalled();
});

it("öffnet sich eine Seite unter dem Finger, hält er sie nicht", async () => {
  slide.grab();
  slide.move(300);
  open("c");
  slide.release(true);
  await land();
  expect(back).not.toHaveBeenCalled();
});

it("endet mit dem Bereich", async () => {
  swipe();
  slide.stop();
  await land();
  expect(back).not.toHaveBeenCalled();
  expect(panel().hasAttribute("data-sliding")).toBe(false);
});
