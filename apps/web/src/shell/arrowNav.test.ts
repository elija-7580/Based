// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { focusRenderedRoute, installArrowNav, reachesEnd } from "./arrowNav.js";

test("removing a nested picker restores the opener, without stealing an explicit focus", async () => {
  const root = document.createElement("section");
  root.setAttribute("role", "dialog");
  const opener = document.createElement("button");
  const field = document.createElement("input");
  const other = document.createElement("input");
  document.body.append(root);
  root.append(opener, field, other);
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  const off = installArrowNav(window);
  try {
    opener.focus();
    field.focus();
    field.remove();
    await new Promise(requestAnimationFrame);
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
    other.focus();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(other);
  } finally { off(); rects.mockRestore(); root.remove(); }
});

test("a hash transition recovers focus lost after commit in the active pane, without overriding explicit focus", async () => {
  const main = document.createElement("main");
  const left = document.createElement("div");
  const right = document.createElement("div");
  const field = document.createElement("input");
  left.className = right.className = "panel";
  left.dataset.pane = "left";
  right.dataset.pane = "right";
  right.dataset.active = "";
  right.append(field);
  main.append(left, right);
  document.body.append(main);
  const off = installArrowNav(window);
  try {
    field.focus();
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    field.blur();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(right);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    field.focus();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(field);
  } finally { off(); main.remove(); }
});

test("lazy routes focus the heading when ready and preserve active search and modal focus", () => {
  const main = document.createElement("main");
  main.innerHTML = '<div class="panel" tabindex="-1"><div class="screen-loading"></div></div>';
  document.body.append(main);
  const panel = main.querySelector("div")!;
  try {
    focusRenderedRoute(document);
    expect(document.activeElement).toBe(panel);
    panel.innerHTML = '<h1 data-route-focus>Library</h1><input type="search">';
    focusRenderedRoute(document);
    expect(document.activeElement).toBe(panel.querySelector("h1"));
    const field = panel.querySelector("input")!;
    field.focus();
    focusRenderedRoute(document);
    expect(document.activeElement).toBe(field);
    field.blur();
    panel.insertAdjacentHTML("beforeend", '<dialog open></dialog>');
    focusRenderedRoute(document);
    expect(document.activeElement).toBe(document.body);
  } finally { main.remove(); }
});

test("a cold chat keeps focus through a nested loading boundary with a disabled composer", async () => {
  const main = document.createElement("main");
  main.innerHTML = '<div class="panel"><div class="screen-loading" role="status"></div></div>';
  document.body.append(main);
  const panel = main.querySelector<HTMLElement>(".panel")!;
  const off = installArrowNav(window);
  try {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await vi.waitFor(() => expect(document.activeElement).toBe(panel));
    panel.innerHTML = '<dialog aria-modal="true"></dialog><textarea disabled></textarea><button>Choose model</button>';
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(panel);
    expect(panel.tabIndex).toBe(-1);
    panel.blur();
    focusRenderedRoute(document);
    expect(document.activeElement).toBe(panel);
  } finally { off(); main.remove(); }
});

test("Escape restores a collapsed menu's controller while the hidden items are still mounted", async () => {
  const root = document.createElement("section");
  root.innerHTML = '<button aria-expanded="true" aria-controls="other">Other</button>' +
    '<button aria-expanded="true" aria-controls="split">Split view</button>' +
    '<div id="split" role="menu"><button role="menuitem">Tasks</button></div><input>';
  document.body.append(root);
  const trigger = root.querySelector<HTMLElement>('[aria-controls="split"]')!;
  const item = root.querySelector<HTMLElement>('[role="menuitem"]')!;
  const field = root.querySelector("input")!;
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  const off = installArrowNav(window);
  const dismiss = () => {
    trigger.setAttribute("aria-expanded", "true");
    item.focus();
    item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    trigger.setAttribute("aria-expanded", "false");
    item.blur();
  };
  try {
    dismiss();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(trigger);
    dismiss();
    field.focus();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(field);
    dismiss();
    trigger.setAttribute("disabled", "");
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(document.body);
  } finally { off(); rects.mockRestore(); root.remove(); }
});

test("Escape keeps the controller when the focus is lost only after the menu has faded out", async () => {
  const root = document.createElement("section");
  root.innerHTML = '<button aria-haspopup="menu" aria-expanded="true" aria-controls="split">Split view</button>' +
    '<div id="split" role="menu"><button role="menuitem">Tasks</button></div><input>';
  document.body.append(root);
  const trigger = root.querySelector<HTMLElement>('[aria-controls="split"]')!;
  const item = root.querySelector<HTMLElement>('[role="menuitem"]')!;
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  const off = installArrowNav(window);
  const frames = async (n: number) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); };
  try {
    // Der Fokus steht beim Zuklappen noch in der ausblendenden Zeile und geht erst später verloren
    item.focus();
    item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    trigger.setAttribute("aria-expanded", "false");
    await frames(3);
    item.blur();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    // Escape, bevor das Menü den Fokus hatte: es holt ihn verspätet und verschwindet damit
    trigger.setAttribute("aria-expanded", "true");
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    trigger.setAttribute("aria-expanded", "false");
    await frames(2);
    item.focus();
    await frames(2);
    item.blur();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  } finally { off(); rects.mockRestore(); root.remove(); }
});

test("Home and End wait for the outermost row of a virtual list", () => {
  const content = { top: -900, bottom: 700 };
  expect(reachesEnd("first", { top: 200, bottom: 232 }, content)).toBe(false);
  expect(reachesEnd("first", { top: -900, bottom: -868 }, content)).toBe(true);
  expect(reachesEnd("last", { top: 100, bottom: 132 }, content)).toBe(false);
  expect(reachesEnd("last", { top: 660, bottom: 692 }, content)).toBe(true);
});

test("E15-026: Ein verspäteter Sprung ans Ende holt den Fokus nicht aus der Suche", async () => {
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  HTMLElement.prototype.scrollIntoView ??= () => {};
  document.body.innerHTML = `<nav class="sidebar"><div role="tree">${["1", "2", "3"].map((id) => `<div role="treeitem" tabindex="-1" data-row="${id}"></div>`).join("")}</div></nav><input>`;
  const rows = [...document.querySelectorAll<HTMLElement>("[role=treeitem]")], search = document.querySelector("input")!;
  const end = () => { rows[0]!.focus(); rows[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); };
  const off = installArrowNav(window);
  try {
    end();
    search.focus();
    await new Promise((r) => setTimeout(r, 300));
    expect(document.activeElement).toBe(search);
    end();
    await vi.waitFor(() => expect(document.activeElement).toBe(rows[2]));
  } finally { off(); rects.mockRestore(); document.body.replaceChildren(); }
});

test("a full-page whiteboard takes the active panel's fallback focus without leaving the tab order", async () => {
  const main = document.createElement("main");
  const surface = '<div class="wb-root" role="application" tabindex="0"></div>';
  main.innerHTML = `<div class="panel" data-pane="left"><div class="page-board">${surface}</div></div>
    <div class="panel" data-pane="right" data-active><div class="page-board"><div class="wb-root" aria-busy="true"></div></div></div>`;
  document.body.append(main);
  const panel = main.querySelector<HTMLElement>("[data-active]")!;
  const page = panel.querySelector<HTMLElement>(".page-board")!;
  const off = installArrowNav(window);
  try {
    focusRenderedRoute(document);
    expect(document.activeElement).toBe(panel);
    page.innerHTML = surface;
    const board = page.firstElementChild as HTMLElement;
    await vi.waitFor(() => expect(document.activeElement).toBe(board));
    expect(board.tabIndex).toBe(0);
    panel.focus();
    focusRenderedRoute(document);
    expect(document.activeElement).toBe(board);
    expect(board.tabIndex).toBe(0);
  } finally { off(); main.remove(); }
});

test("a late whiteboard respects explicit focus, modals and embedded boards", async () => {
  const main = document.createElement("main");
  const surface = '<div class="wb-root" role="application" tabindex="0"></div>';
  main.innerHTML = `<div class="panel" tabindex="-1"><input type="search"><article>${surface}</article><div class="page-board"></div></div>`;
  document.body.append(main);
  const panel = main.querySelector<HTMLElement>(".panel")!;
  const page = panel.querySelector<HTMLElement>(".page-board")!;
  const field = panel.querySelector("input")!;
  const off = installArrowNav(window);
  try {
    focusRenderedRoute(document);
    expect(document.activeElement).toBe(panel);
    field.focus();
    page.innerHTML = surface;
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(field);
    panel.focus();
    panel.insertAdjacentHTML("beforeend", "<dialog open></dialog>");
    page.innerHTML = surface;
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(panel);
  } finally { off(); main.remove(); }
});
