// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { flushSync } from "react-dom";
import { chooseHome, classicHome } from "../home/dailyHome.js";
import { currentLayout, LayoutOptionsPanel } from "./layoutOptions.js";
import { mount } from "./testDom.js";

beforeEach(() => localStorage.clear());

it("the switch for Daily Home shows what opens and remembers the choice in both directions", () => {
  chooseHome("classic");
  const view = mount(<LayoutOptionsPanel />);
  const daily = () => [...view.host.querySelectorAll<HTMLInputElement>("input[type=checkbox]")][0]!;
  try {
    expect(daily().checked).toBe(false);
    flushSync(() => daily().click());
    expect(daily().checked).toBe(true);
    expect(classicHome.get()).toBe(false);
    expect(currentLayout().daily).toBe(true);
    flushSync(() => daily().click());
    expect(daily().checked).toBe(false);
    expect(classicHome.get()).toBe(true);
    expect(view.text()).not.toContain("Decisions that need you");
  } finally { view.unmount(); }
});
