// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { beforeEach, describe, expect, it } from "vitest";
import { contextOfRoute, dismissViewContext, resetViewContext, restoreViewContext, setRouteContext, setViewDetail, subscribeViewContext, viewContextPrompt, viewContextState } from "./viewContext.js";

const titles = new Map([["p1", "Roadmap"]]);

describe("viewContext", () => {
  beforeEach(() => resetViewContext());

  it("names the open page with its id", () => {
    const c = contextOfRoute({ name: "page", id: "p1" }, titles)!;
    expect(c.label).toBe("Page “Roadmap”");
    expect(c.prompt).toContain("id: p1");
    expect(contextOfRoute({ name: "page", id: "p2" }, titles)!.label).toBe("Page “Untitled”");
  });

  it("has no context on the chat page and in settings", () => {
    expect(contextOfRoute({ name: "chat" }, titles)).toBeUndefined();
    expect(contextOfRoute({ name: "settings" }, titles)).toBeUndefined();
  });

  it("adds the open area to the prompt", () => {
    expect(viewContextPrompt()).toBeUndefined();
    setRouteContext(contextOfRoute({ name: "calendar" }, titles));
    expect(viewContextPrompt()).toContain("calendar_events");
  });

  it("prefers the selection in an area and falls back when it is cleared", () => {
    setRouteContext(contextOfRoute({ name: "calendar" }, titles));
    setViewDetail("calendar", { key: "event:1", label: "Event “Standup”", prompt: "The user selected the event “Standup”." });
    expect(viewContextState().context?.label).toBe("Event “Standup”");
    setViewDetail("calendar", undefined);
    expect(viewContextState().context?.label).toBe("Calendar");
  });

  it("stays dismissed only until something else is open", () => {
    setRouteContext(contextOfRoute({ name: "page", id: "p1" }, titles));
    dismissViewContext();
    expect(viewContextState().dismissed).toBe(true);
    expect(viewContextPrompt()).toBeUndefined();
    setRouteContext(contextOfRoute({ name: "page", id: "p1" }, new Map([["p1", "Roadmap 2027"]])));
    expect(viewContextState().dismissed).toBe(true);
    setRouteContext(contextOfRoute({ name: "home" }, titles));
    expect(viewContextState().dismissed).toBe(false);
    setRouteContext(contextOfRoute({ name: "page", id: "p1" }, titles));
    expect(viewContextPrompt()).toContain("Roadmap");
  });

  it("can be restored and tells listeners only about real changes", () => {
    let n = 0;
    const off = subscribeViewContext(() => n++);
    setRouteContext(contextOfRoute({ name: "home" }, titles));
    setRouteContext(contextOfRoute({ name: "home" }, titles));
    expect(n).toBe(1);
    dismissViewContext();
    restoreViewContext();
    expect(n).toBe(3);
    expect(viewContextState().dismissed).toBe(false);
    off();
  });
});
