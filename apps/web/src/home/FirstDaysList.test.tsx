// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { firstDays } from "./firstDays.js";
import { FirstDays } from "./FirstDaysList.js";

const guest = vi.hoisted(() => ({ on: false }));
vi.mock("../shell/guest.js", async (load) => ({ ...await load<object>(), isGuest: () => guest.on }));

const shown = (status = "idle", ready = true): boolean => {
  const view = mount(<FirstDays client={{} as StoreClient} state={{ ready, status: { state: status } } as ShellState} ai={false} onOpenPage={vi.fn()} onNavigate={vi.fn()} />);
  try {
    return !!view.host.querySelector("[data-testid=first-days]");
  } finally { view.unmount(); }
};

beforeEach(() => { guest.on = false; firstDays.set(undefined); });
afterEach(() => { vi.unstubAllGlobals(); firstDays.set(undefined); });

it("steht nach dem Einstieg da, ohne dass der Build etwas einschaltet", () => {
  firstDays.start();
  expect(shown()).toBe(true);
});

it("fehlt ohne Merker: bestehende Workspaces und gekoppelte Geräte", () => {
  expect(shown()).toBe(false);
  expect(firstDays.get()).toBeUndefined();
});

it("fehlt für Gäste, bei nur lesbarem Workspace, vor dem Laden und ausgeschaltet", () => {
  firstDays.start();
  guest.on = true;
  expect(shown()).toBe(false);
  guest.on = false;
  expect(shown("readonly")).toBe(false);
  expect(shown("idle", false)).toBe(false);
  vi.stubGlobal("__basedFirstDays", false);
  expect(shown()).toBe(false);
});
