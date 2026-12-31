// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { expect, test, vi } from "vitest";
import { History, routeFromHash, type Route } from "../shell/router.js";
import { objectAt } from "../shell/objects.js";
import { insertMention } from "../shell/composeMention.js";
import { mountView } from "../test/dom.js";
import type { ShellState } from "../worker/client.js";
import { MentionText } from "./MentionText.js";
import { routeIcon, TabBar } from "./TabBar.js";

function session(hash: string, home?: () => Route) {
  window.history.replaceState(null, "", hash);
  return new History({ location, history, addEventListener: () => {} }, { load: () => undefined, save: () => {} }, home);
}

function tabsFor(history: History) {
  const state = { titles: new Map([["garden", "Garden plan"]]) } as unknown as ShellState;
  const client = { subscribe: () => () => undefined, getState: () => state };
  const view = mountView(<TabBar history={history} client={client} />);
  const tabs = () => [...view.host.querySelectorAll<HTMLElement>('[role="tab"]')];
  return { ...view, tabs, active: () => tabs().find(el => el.getAttribute("aria-selected") === "true")! };
}

test("the tab names distinguish Projects, Agents and Inbox even when paired", () => {
  const history = session("#team-projects");
  const view = tabsFor(history);
  try {
    expect(view.tabs()).toHaveLength(0);
    flushSync(() => history.openTab({ name: "team" }));
    flushSync(() => history.openTab({ name: "notifications" }));
    flushSync(() => history.dock({ tab: history.tabs[0]!.id }, "right"));
    expect(view.tabs().map(el => el.getAttribute("aria-label"))).toEqual(["Projects", "Agents", "Inbox"]);
    expect(view.tabs().map(el => el.querySelector(".tab-title")?.textContent)).toEqual(["Projects", "Agents", "Inbox"]);
    expect(routeIcon({ name: "team", tab: "projects" })).toBe("folder");
    expect(view.active().dataset.pane).toBe("left");
    expect(view.tabs()[0]?.dataset.pane).toBe("right");
  } finally { view.close(); }
});

test("arrow keys move focus with the selected tab, wrapping in both directions and respecting the draft guard", async () => {
  const history = session("#home");
  history.openTab({ name: "tasks" });
  history.openTab({ name: "page", id: "garden" });
  const view = tabsFor(history);
  try {
    view.active().focus();
    for (const [key, hash] of [["ArrowRight", "#home"], ["ArrowLeft", "#page-garden"], ["ArrowLeft", "#tasks"]] as const) {
      view.key(document.activeElement!, { key });
      expect(location.hash).toBe(hash);
      expect(document.activeElement).toBe(view.active());
    }
    const ask = vi.fn(async () => false);
    history.setLeaveGuard({ needs: () => true, ask });
    view.key(view.active(), { key: "ArrowRight" });
    await Promise.resolve();
    expect(ask).toHaveBeenCalledOnce();
    expect(location.hash).toBe("#tasks");
    expect(document.activeElement).toBe(view.active());
  } finally { view.close(); }
});

test("with fifty tabs the selected tab is revealed without taking focus away from an editor", () => {
  const history = session("#home");
  for (let i = 1; i < 50; i++) history.openTab({ name: "page", id: "page-" + i });
  const view = tabsFor(history);
  const editor = document.createElement("textarea");
  document.body.append(editor);
  try {
    const first = view.tabs()[0]!;
    first.scrollIntoView = vi.fn();
    editor.focus();
    flushSync(() => history.cycle(1));
    expect(view.active()).toBe(first);
    expect(first.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    expect(document.activeElement).toBe(editor);
  } finally { editor.remove(); view.close(); }
});

test("mentions with the same name lead to their own page, project and folder, then return from chat", () => {
  const home = () => ({ name: "page", id: "garden" } as const);
  const history = session("#page-garden", home);
  const targets = [
    { type: "page", id: "a/1", block: "note%3" },
    { type: "project", id: "a/1" },
    { type: "folder", id: "a/1" },
    { type: "folder", id: "a/2" },
  ];
  const text = targets.map(ref => insertMention("", [0, 0], { ...ref, title: "Greenhouse" }).text).join(" ");
  const view = mountView(<MentionText text={text} />);
  try {
    const links = [...view.host.querySelectorAll("a")];
    expect(links).toHaveLength(targets.length);
    for (const [i, link] of links.entries()) {
      expect(objectAt(link)?.ref).toEqual(targets[i]);
      const target = routeFromHash(link.hash);
      history.navigate(target);
      history.navigate({ name: "chat", id: "main" });
      history.navigate({ name: "chat", projectID: "a/1" });
      history.leaveArea("chat");
      expect(history.route).toEqual(target);
      history.back();
      expect(history.route).toEqual(home());
      history.forward();
      expect(history.route).toEqual(target);
      history.back();
    }
    history.openTab();
    expect(history.route).toEqual(home());
  } finally { view.close(); }
});
