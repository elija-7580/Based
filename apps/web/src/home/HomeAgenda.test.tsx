// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { HomeAgenda } from "./HomeAgenda.js";

vi.mock("../shell/beta.js", () => ({ commandVisible: () => true }));

it.each(["de-AT", "en-GB"])("keeps the calendar reachable across a month boundary in %s", lang => {
  const before = document.documentElement.lang;
  document.documentElement.lang = lang;
  const now = +new Date(2026, 11, 31, 10), day = +new Date(2027, 0, 1);
  const go = vi.fn(), select = vi.fn();
  const view = mount(<HomeAgenda lastMeeting={false} client={{} as StoreClient} state={{ ready: false } as ShellState}
    onNavigate={go} day={day} onDay={select} now={now} events={[]} all={{ groups: [], items: [], waiting: 0 }}
    notice="Calendar sync incomplete" />);
  try {
    expect(view.text()).toContain(new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short" }).format(day));
    expect(view.text()).toContain("Calendar sync incomplete");
    const days = [...document.querySelectorAll(".agenda-strip li")];
    expect(days).toHaveLength(7);
    expect(days[0]?.hasAttribute("data-today")).toBe(true);
    expect(days[1]?.hasAttribute("data-active")).toBe(true);
    view.press("Calendar");
    expect(go).toHaveBeenCalledWith({ name: "calendar" });
    view.press("All days");
    expect(select).toHaveBeenCalledWith(undefined);
  } finally {
    view.unmount();
    document.documentElement.lang = before;
  }
});
