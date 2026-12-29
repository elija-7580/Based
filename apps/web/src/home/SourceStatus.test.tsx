// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { connectIntent } from "../connections/intent.js";
import { mount } from "../shell/testDom.js";
import { calendarHealth, mailHealth, SourceStatus } from "./SourceStatus.js";

const now = +new Date(2026, 11, 29, 11, 0);
const ready = { availability: "ready", offline: false, serverStarting: false, accounts: [] } as const;
const synced = { state: "connected", syncedAt: now } as const;
const dav = { loaded: true, accounts: [], problems: [] };
const links = { loaded: true, loading: false, calendars: [] };
const source = { fetchedAt: now - 60_000 };
let mail: Parameters<typeof mailHealth>[0] & { localOff?: boolean } = ready;
const listeners = new Set<() => void>();
const store = {
  getState: () => mail,
  subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
};
const gates = vi.hoisted(() => ({ guest: false, beta: false, unreachable: false }));
vi.mock("../mail/store.js", () => ({ mailStore: () => store }));
vi.mock("../connections/shared.js", () => ({ sharedAccounts: () => ({ subscribe: store.subscribe, getState: () => gates }) }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => gates.guest }));
vi.mock("../shell/beta.js", () => ({ commandVisible: () => !gates.beta }));
afterEach(() => {
  mail = ready;
  gates.guest = gates.beta = gates.unreachable = false;
  connectIntent.take();
  expect(listeners.size).toBe(0);
});

it("uses the oldest complete timestamp and never assigns a subscription's time to CalDAV", () => {
  const earlier = { ...synced, syncedAt: now - 120_000 };
  expect(mailHealth({ ...ready, accounts: [synced, earlier] }, now).label).toBe("Mail synced 10:58");
  expect(mailHealth({ ...ready, accounts: [synced, { state: "connected" }] }, now).label).toBe("Mail connected");
  expect(mailHealth({ ...ready, accounts: [{ ...synced, syncedAt: now + 1 }] }, now).label).toBe("Mail connected");
  const cal = { ...links, calendars: [{ fetchedAt: now }, source] };
  expect(calendarHealth(cal, dav, now).label).toBe("Calendar synced 10:59");
  expect(calendarHealth(cal, { ...dav, accounts: [{}] }, now).label).toBe("Calendar connected");
  expect(calendarHealth({ ...links, calendars: [{ fetchedAt: +new Date(2025, 11, 29) }] }, dav, now))
    .toMatchObject({ state: "open", label: expect.stringContaining("2025") });
});

it("keeps unavailable, missing, loading and partially paused sources distinct", () => {
  expect(mailHealth(ready, now).label).toBe("No mail account");
  expect(mailHealth({ ...ready, unread: "private" }, now).label).toBe("Mail unavailable");
  expect(mailHealth({ ...ready, accounts: [synced, { state: "reconnect" }] }, now).state).toBe("failed");
  expect(mailHealth({ ...ready, accounts: [synced, { state: "paused" }] }, now).label).toBe("Some mail paused");
  expect(mailHealth({ ...ready, accounts: [{ state: "connecting" }] }, now).state).toBe("running");
  expect(calendarHealth(links, { ...dav, problems: [{ pending: true }] }, now).state).toBe("running");
  expect(calendarHealth({ ...links, calendars: [source, { paused: true }] }, dav, now).label).toBe("Some calendars paused");
  expect(calendarHealth({ ...links, unreadable: true }, dav, now).state).toBe("failed");
});

it("reflects live changes, hides raw errors and routes to the relevant connection without changing it", () => {
  const go = vi.fn();
  const props = { cal: links, accounts: dav, showCalendar: true, now, onNavigate: go };
  const view = mount(<SourceStatus {...props} />);
  try {
    view.press("No calendar connected. Open Connections");
    expect(connectIntent.take()).toBe("part:calendar");
    expect(go).toHaveBeenLastCalledWith({ name: "connections" });
    mail = { ...ready, accounts: [synced], offline: true, error: "private inbox" };
    flushSync(() => listeners.forEach(f => f()));
    view.press("Mail offline. Open Connections");
    expect(connectIntent.take()).toBe("part:mail");
    expect(go).toHaveBeenLastCalledWith({ name: "connections" });
    view.render(<SourceStatus {...props} showCalendar={false} />);
    expect(view.text()).not.toContain("calendar");
    view.render(<SourceStatus {...props} showCalendar={false} cal={{ ...links, calendars: [{ ...source, error: "private URL" }] }} />);
    expect(view.text()).toContain("Calendar sync incomplete");
    expect(view.host.innerHTML).not.toContain("private");
    mail = { ...ready, accounts: [synced] };
    flushSync(() => listeners.forEach(f => f()));
    expect(view.text()).toContain("Mail synced 11:00");
    expect(view.text()).not.toContain("offline");
  } finally { view.unmount(); }
});

it("takes a missing server to the actual setup and protects guest and beta sessions", () => {
  const go = vi.fn();
  const render = () => <SourceStatus cal={links} accounts={dav} now={now} showCalendar onNavigate={go} />;
  mail = { ...ready, availability: "no-server" };
  const view = mount(render());
  try {
    view.press("Mail needs a server. Open Sync & server");
    expect(go).toHaveBeenLastCalledWith({ name: "settings", page: "sync" });
    mail = { ...mail, localOff: true };
    view.render(render());
    view.press("Mail needs a server. Open Mail");
    expect(go).toHaveBeenLastCalledWith({ name: "mail" });
    expect(connectIntent.take()).toBeUndefined();
    gates.guest = true;
    view.render(render());
    expect(view.host.innerHTML).toBe("");
    gates.guest = false;
    gates.beta = true;
    view.render(render());
    expect(view.host.innerHTML).toBe("");
  } finally { view.unmount(); }
});

it("does not mistake unreachable shared calendars for a complete or empty list", () => {
  const go = vi.fn();
  gates.unreachable = true;
  const view = mount(<SourceStatus cal={{ ...links, calendars: [source] }} accounts={dav} now={now} showCalendar onNavigate={go} />);
  try {
    view.press("Can’t check server calendars. Open Connections");
    expect(connectIntent.take()).toBe("part:calendar");
    expect(view.text()).not.toContain("synced");
    gates.unreachable = false;
    flushSync(() => listeners.forEach(f => f()));
    expect(view.text()).toContain("Calendar synced 10:59");
  } finally { view.unmount(); }
});
