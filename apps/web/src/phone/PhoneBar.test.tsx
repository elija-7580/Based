// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { History, type Route } from "../shell/router.js";
import { PhoneBar } from "./PhoneBar.js";
import { QUICK_NOTE } from "./phoneEvents.js";
import { PHONE_CREATE } from "./phoneNew.js";
import { followKeyboard } from "./usePhoneLayout.js";

it("keeps the four quick jobs one tap away and offers writing only in writable workspaces", () => {
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const history = new History();
  const onNavigate = vi.fn(), create = vi.fn(), search = vi.fn(), note = vi.fn();
  window.addEventListener(QUICK_NOTE, note);
  const render = (writable: boolean, route: Route = { name: "home" }, ai = true) => flushSync(() => root.render(
    <PhoneBar history={history} route={route} titles={new Map()} notifications={undefined} writable={writable}
      ai={ai} advanced={false} onNavigate={onNavigate} onSearch={search} onHome={vi.fn()} create={writable ? [{ id: "page", title: "New page", icon: "page", run: create }] : undefined} />,
  ));
  const button = (id: string) => document.querySelector<HTMLElement>('[data-testid="phone-' + id + '"]');
  const tap = (id: string) => flushSync(() => button(id)!.click());
  try {
    render(false);
    expect(button("speak")).toBeNull();
    expect(button("ask")).toBeNull();
    expect(button("home")?.getAttribute("aria-current")).toBe("page");
    expect(button("more")).toBeNull();
    tap("search");
    expect(search).toHaveBeenCalledTimes(1);
    render(true);
    expect(button("ask")).not.toBeNull();
    tap("speak");
    expect((note.mock.calls[0]![0] as CustomEvent).detail).toBe("voice");
    tap("tasks");
    expect(onNavigate).toHaveBeenCalledWith({ name: "tasks" });
    // Jedes Plus am Telefon öffnet dasselbe kurze Menü.
    const plus = () => flushSync(() => { window.dispatchEvent(new CustomEvent(PHONE_CREATE)); });
    plus();
    const entries = [...document.querySelectorAll<HTMLElement>(".nf-menu [role=menuitem]")];
    expect(entries.map(e => e.textContent)).toEqual(["New page", "Quick noteGoes to Inbox"]);
    entries[0]!.click();
    expect(create).toHaveBeenCalledTimes(1);
    // Das Feld steht nur auf Home; anderswo bleibt die Konsole eine Zeile. Ohne KI gibt es nichts zu fragen.
    render(true, { name: "tasks" });
    expect(button("ask")).toBeNull();
    expect(button("speak")).not.toBeNull();
    render(true, { name: "home" }, false);
    expect(button("ask")).toBeNull();
  } finally {
    window.removeEventListener(QUICK_NOTE, note);
    root.unmount();
    host.remove();
  }
});

it("keeps the composer above the iOS keyboard and ignores pinch zoom", () => {
  const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, scale: 1, offsetTop: 0 });
  vi.stubGlobal("visualViewport", viewport);
  const input = document.createElement("textarea");
  document.body.append(input);
  const html = document.documentElement;
  vi.useFakeTimers();
  const release = followKeyboard(window);
  const resize = (scale: number, height: number) => {
    Object.assign(viewport, { height, scale });
    viewport.dispatchEvent(new Event("resize"));
    vi.advanceTimersToNextFrame();
  };
  try {
    input.focus();
    resize(2, 320);
    expect(html.hasAttribute("data-phone-typing")).toBe(false);
    resize(1, 420);
    expect(html.hasAttribute("data-phone-typing")).toBe(true);
    expect(html.style.getPropertyValue("--phone-height")).toBe("420px");
    viewport.offsetTop = 38;
    resize(1, 395);
    expect(html.style.getPropertyValue("--phone-viewport")).toBe("395px");
    expect(html.style.getPropertyValue("--phone-pan")).toBe("38px");
    expect(html.style.getPropertyValue("--phone-height")).toBe("433px");
    resize(1, window.innerHeight);
    expect(html.style.getPropertyValue("--phone-viewport")).toBe("");
    expect(html.style.getPropertyValue("--phone-pan")).toBe("");
    expect(html.hasAttribute("data-phone-typing")).toBe(false);
  } finally {
    release();
    input.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
  expect(html.hasAttribute("data-phone")).toBe(false);
});
