// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { connectIntent } from "../connections/intent.js";
import { mount } from "../shell/testDom.js";
import { CalendarStatus, calendarTrouble, MailStatus, mailTrouble } from "./SourceStatus.js";

const now = +new Date(2026, 11, 29, 11, 0);
const ready = { availability: "ready", offline: false, serverStarting: false, accounts: [] } as const;
const synced = { state: "connected", syncedAt: now } as const;
const dav = { loaded: true, accounts: [], problems: [] };
const links = { loaded: true, loading: false, calendars: [] };
const source = { fetchedAt: now - 60_000 };
let mail: Parameters<typeof mailTrouble>[0] = ready;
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

it("says nothing about a mailbox that works, is missing, paused or still connecting", () => {
  for (const accounts of [[], [synced], [{ state: "connected" }], [{ state: "paused" }], [{ state: "connecting" }]] as const)
    expect(mailTrouble({ ...ready, accounts }, now)).toBeUndefined();
  expect(mailTrouble({ ...ready, availability: "no-server" }, now)).toBeUndefined();
  expect(mailTrouble({ ...ready, serverStarting: true }, now)).toBeUndefined();
});

it("names each mail fault with its way out", () => {
  expect(mailTrouble({ ...ready, unread: "private" }, now)?.label).toBe("Mail unavailable");
  expect(mailTrouble({ ...ready, availability: "server-too-old" }, now)?.label).toBe("Mail needs a server update");
  expect(mailTrouble({ ...ready, accounts: [synced, { state: "reconnect" }] }, now)).toEqual({ label: "Mail disconnected", action: "Reconnect" });
  // The account that is behind counts, not the newest one.
  expect(mailTrouble({ ...ready, accounts: [synced, { ...synced, syncedAt: +new Date(2025, 11, 29) }] }, now)?.label).toBe("Mail last synced Dec 29, 2025");
});

it("tells apart a free day, loading, no calendar, paused and failed (#707)", () => {
  expect(calendarTrouble({ ...links, calendars: [source] }, dav, now)).toBeUndefined();
  expect(calendarTrouble({ ...links, loading: true, loaded: false }, dav, now)).toMatchObject({ label: "Loading calendars…", quiet: true });
  expect(calendarTrouble(links, dav, now)).toEqual({ label: "No calendar connected", action: "Connect calendar", quiet: true });
  expect(calendarTrouble({ ...links, calendars: [{ ...source, paused: true }] }, dav, now)).toMatchObject({ label: "Calendars paused", quiet: true });
  expect(calendarTrouble({ ...links, calendars: [{ ...source, error: "private URL" }] }, dav, now)).toEqual({ label: "Calendar sync incomplete", action: "Check connection" });
  expect(calendarTrouble({ ...links, calendars: [{ fetchedAt: +new Date(2025, 11, 29) }] }, dav, now)?.label).toContain("2025");
  expect(calendarTrouble({ ...links, calendars: [source] }, dav, now, true)?.label).toBe("Can’t check server calendars");
});

it("reflects live changes, hides raw errors and routes to the relevant connection", () => {
  const go = vi.fn();
  mail = { ...ready, accounts: [synced] };
  const view = mount(<MailStatus now={now} onNavigate={go} />);
  try {
    expect(view.host.innerHTML).toBe("");
    mail = { ...mail, offline: true, error: "private inbox" };
    flushSync(() => listeners.forEach(f => f()));
    expect(view.host.innerHTML).not.toContain("private");
    view.press("Mail offline. Check connection");
    expect(connectIntent.take()).toBe("part:mail");
    expect(go).toHaveBeenLastCalledWith({ name: "connections" });
    gates.guest = true;
    view.render(<MailStatus now={now} onNavigate={go} />);
    expect(view.host.innerHTML).toBe("");
    // Im Beta-Build ohne diese Bereiche: kein Hinweis auf Mail und kein Knopf, der nirgends hinführt.
    gates.guest = false;
    gates.beta = true;
    view.render(<MailStatus now={now} onNavigate={go} />);
    expect(view.host.innerHTML).toBe("");
    view.render(<CalendarStatus cal={links} accounts={dav} now={now} onNavigate={go} empty />);
    expect(view.text()).toContain("No calendar connected");
    expect(view.host.querySelector("button")).toBeNull();
  } finally { view.unmount(); }
});

it("shows a calendar fault always and the quiet reasons only on an empty day", () => {
  const go = vi.fn();
  const show = (cal: Parameters<typeof calendarTrouble>[0], empty: boolean) => <CalendarStatus cal={cal} accounts={dav} now={now} onNavigate={go} empty={empty} />;
  const view = mount(show(links, false));
  try {
    expect(view.host.innerHTML).toBe("");
    view.render(show(links, true));
    view.press("No calendar connected. Connect calendar");
    expect(connectIntent.take()).toBe("part:calendar");
    view.render(show({ ...links, calendars: [source] }, true));
    expect(view.text()).toBe("Nothing scheduled");
    gates.unreachable = true;
    flushSync(() => listeners.forEach(f => f()));
    view.render(show({ ...links, calendars: [source] }, false));
    expect(view.text()).toContain("Can’t check server calendars");
  } finally { view.unmount(); }
});
