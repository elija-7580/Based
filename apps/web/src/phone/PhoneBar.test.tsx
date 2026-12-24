// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { History } from "../shell/router.js";
import { PhoneBar } from "./PhoneBar.js";
import { followKeyboard } from "./usePhoneLayout.js";

it("opens projects and meetings, and offers capture only in writable workspaces", () => {
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const history = new History();
  const onNavigate = vi.fn(), create = vi.fn(), search = vi.fn();
  const render = (writable: boolean, homePage?: string) => flushSync(() => root.render(
    <PhoneBar history={history} route={{ name: "home" }} homePage={homePage} titles={new Map()} notifications={undefined}
      ai advanced={false} onNavigate={onNavigate} onSearch={search} onHome={vi.fn()} create={writable ? [{ id: "page", title: "New page", icon: "page", run: create }] : undefined} />,
  ));
  const button = (id: string) => document.querySelector<HTMLElement>('[data-testid="phone-' + id + '"]');
  const tap = (id: string) => flushSync(() => button(id)!.click());
  try {
    render(false);
    expect(button("create")).toBeNull();
    expect(button("home")?.getAttribute("aria-current")).toBe("page");
    expect(button("search")).toBeNull();
    tap("more");
    tap("menu-search");
    expect(search).toHaveBeenCalledTimes(1);
    expect(button("menu")).toBeNull();
    render(true);
    tap("create");
    const entries = [...document.querySelectorAll<HTMLElement>(".nf-menu [role=menuitem]")];
    expect(entries.map(e => e.textContent)).toEqual(["New page"]);
    tap("create");
    expect(document.querySelector(".nf-menu")).toBeNull();
    tap("create");
    document.querySelector<HTMLElement>(".nf-menu [role=menuitem]")!.click();
    expect(create).toHaveBeenCalledTimes(1);
    tap("more");
    tap("projects");
    expect(onNavigate).toHaveBeenCalledWith({ name: "team", tab: "projects" });
    expect(button("projects")).toBeNull();
    tap("more");
    tap("calls");
    expect(onNavigate).toHaveBeenCalledWith({ name: "meetings" });
    render(true, "my-page");
    expect(button("home")?.hasAttribute("aria-current")).toBe(false);
    tap("more");
    expect(button("overview")?.getAttribute("aria-current")).toBe("page");
    tap("overview");
    expect(onNavigate).toHaveBeenCalledWith({ name: "home" });
  } finally {
    root.unmount();
    host.remove();
    Object.assign(proto, { showModal, close });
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
