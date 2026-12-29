// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { homeList } from "@based/brain/home";
import { agendaList } from "./overview.js";
import { HomeList } from "./HomeList.js";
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

it("selects today by default on desktop, with an explicit path to all work and back", () => {
  const now = +new Date(2026, 11, 31, 10), tomorrow = +new Date(2027, 0, 1);
  const showWork = vi.fn(), select = vi.fn();
  const render = (allWork: boolean, day?: number) => <HomeAgenda desktop allWork={allWork} onAllWork={showWork}
    lastMeeting={false} client={{} as StoreClient} state={{ ready: false } as ShellState}
    onNavigate={vi.fn()} day={day} onDay={select} now={now}
    events={[{ id: "elapsed", title: "Already over", startMs: now - 20, endMs: now - 10, allDay: false }]}
    all={{ groups: [], items: [], waiting: 0 }} />;
  const view = mount(render(false));
  const dayButton = (i: number) => view.host.querySelectorAll<HTMLButtonElement>(".agenda-strip button")[i]!;
  try {
    expect(dayButton(0).parentElement?.hasAttribute("data-active")).toBe(true);
    expect(dayButton(0).getAttribute("aria-label")).toMatch(/, 0 scheduled$/);
    view.press("All work");
    expect(showWork).toHaveBeenCalledOnce();
    view.render(render(true));
    expect(view.host.querySelector(".agenda-strip [data-active]")).toBeNull();
    view.press("Today");
    expect(select).toHaveBeenCalledWith(undefined);
    dayButton(1).click();
    expect(select).toHaveBeenLastCalledWith(tomorrow);
    view.render(render(false, tomorrow));
    expect(dayButton(1).parentElement?.hasAttribute("data-active")).toBe(true);
    dayButton(1).click();
    expect(select).toHaveBeenLastCalledWith(undefined);
  } finally { view.unmount(); }
});

it("names separate schedule and due sections for the same date and keeps their original click targets", () => {
  const nowMs = +new Date(2026, 11, 31, 10);
  const items = homeList({ nowMs,
    events: [{ id: "call", title: "Pilot", startMs: nowMs, endMs: nowMs + 100, allDay: false }],
    due: [{ rowID: "draft", title: "Invite", databaseID: "db", databaseTitle: "Tasks", dueMs: nowMs, allDay: true }],
  });
  const list = agendaList(items, nowMs, nowMs);
  const select = vi.fn();
  const view = mount(<HomeList desktop list={list} nowMs={nowMs} selected={undefined} onSelect={select} onOpen={vi.fn()} />);
  try {
    const groups = [...view.host.querySelectorAll('[role="group"]')];
    const headings = groups.map(group => document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent);
    expect(headings).toEqual(["Schedule1", "Due today1"]);
    groups.forEach((group, i) => {
      group.querySelector<HTMLElement>('[role="option"]')!.click();
      expect(select).toHaveBeenLastCalledWith(list.items[i]!.key);
    });
  } finally { view.unmount(); }
});
