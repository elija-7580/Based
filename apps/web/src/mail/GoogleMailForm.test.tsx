// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { GoogleMailForm } from "./GoogleMailForm.js";

const { refresh, server, wait } = vi.hoisted(() => ({
  refresh: vi.fn(), server: vi.fn(async () => ({ url: "https://test.invalid", token: "example" })),
  wait: vi.fn(async () => "code-example"),
}));
vi.mock("./store.js", () => ({ serverAccess: server, mailStore: () => ({ refresh }) }));
vi.mock("../desktop.js", async (original) => ({ ...(await original<typeof import("../desktop.js")>()), isTauri: () => false }));
vi.mock("../connections/oauth.js", () => ({ waitAtServer: wait, googleClientProblem: () => undefined }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const button = (name: string) => [...document.querySelectorAll("button")].find(el => el.textContent?.trim() === name)!;

function mount() {
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const request = vi.fn<typeof fetch>();
  const popup = { location: { replace: vi.fn() }, close: vi.fn(), opener: window };
  const done = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  const render = (calendar = false) => flushSync(() => root.render(<GoogleMailForm target="https://test.invalid" accountID="a1" email="mock@example.org" calendar={calendar} onDone={done} onBack={vi.fn()} />));
  return { request, done, popup, render, close: () => { root.unmount(); host.remove(); } };
}

it("uses a configured client without sending a secret from the browser and refreshes the mailbox", async () => {
  const { request, done, popup, render, close } = mount();
  const url = "https://accounts.google.com/o/oauth2/v2/auth?state=test";
  request.mockResolvedValueOnce(Response.json({ configured: true }))
    .mockResolvedValueOnce(Response.json({ state: "test", url }))
    .mockResolvedValueOnce(Response.json({ account: { email: "mock@example.org" } }));
  try {
    render();
    await vi.waitFor(() => expect(button("Sign in with Google").disabled).toBe(false));
    expect(document.querySelector('input[type="password"]')).toBeNull();
    flushSync(() => button("Sign in with Google").click());
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith("Connected mock@example.org."));
    expect(popup.location.replace).toHaveBeenCalledWith(url);
    expect(popup.opener).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
    expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toEqual({
      accountID: "a1", email: "mock@example.org", redirect: "https://test.invalid/oauth/callback",
    });
    expect(JSON.parse(String(request.mock.calls[2]?.[1]?.body))).toEqual({ state: "test", code: "code-example" });
  } finally { close(); }
});

it("explains missing server setup and shows credentials and the exact redirect only on request", async () => {
  const { request, render, close } = mount();
  request.mockResolvedValueOnce(Response.json({ configured: false }));
  try {
    render();
    await vi.waitFor(() => expect(button("Set up Google manually")).toBeTruthy());
    expect(document.body.textContent).toContain("Ask your administrator");
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(button("Sign in with Google")).toBeUndefined();
    flushSync(() => button("Set up Google manually").click());
    expect(document.querySelector('input[type="password"]')).not.toBeNull();
    expect(document.body.textContent).toContain("https://test.invalid/oauth/callback");
    expect(button("Sign in with Google").disabled).toBe(true);
    flushSync(() => button("Close manual setup").click());
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(request).toHaveBeenCalledOnce();
  } finally { close(); }
});

it("never submits the OAuth code to a different Based server after sign-in", async () => {
  const { request, render, done, close } = mount();
  request.mockResolvedValueOnce(Response.json({ configured: true }))
    .mockResolvedValueOnce(Response.json({ state: "test", url: "https://accounts.google.com" }));
  wait.mockImplementationOnce(async () => {
    server.mockResolvedValueOnce({ url: "https://other.invalid", token: "other" });
    return "must-not-be-sent";
  });
  try {
    render();
    await vi.waitFor(() => expect(button("Sign in with Google").disabled).toBe(false));
    flushSync(() => button("Sign in with Google").click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("server changed"));
    expect(request).toHaveBeenCalledTimes(2);
    expect(done).not.toHaveBeenCalled();
  } finally { close(); }
});

it("offers Contacts only after a server capability check and sends one explicit joint request", async () => {
  const { request, done, render, close } = mount();
  request.mockResolvedValueOnce(Response.json({ configured: true, contactsAvailable: true, includeContacts: false }))
    .mockResolvedValueOnce(Response.json({ state: "test", url: "https://accounts.google.com" }))
    .mockResolvedValueOnce(Response.json({ account: { email: "mock@example.org" } }));
  try {
    render();
    const checkbox = () => document.querySelector<HTMLElement>('input[type="checkbox"],[role="checkbox"]')!;
    await vi.waitFor(() => expect(checkbox()).toBeTruthy());
    expect(document.body.textContent).toContain("Include Google Contacts");
    expect(checkbox().matches(':checked,[aria-checked="true"]')).toBe(false);
    flushSync(() => checkbox().click());
    flushSync(() => button("Sign in with Google").click());
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(expect.stringContaining("Turn on contact sync")));
    expect(request).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toMatchObject({ includeContacts: true });
    expect(wait).toHaveBeenCalledOnce();
  } finally { close(); }
});

it("preserves shared consent on reconnect and lets the owner stop sharing", async () => {
  const { request, done, render, close } = mount();
  request.mockResolvedValueOnce(Response.json({ configured: true, contactsAvailable: true, includeContacts: true }))
    .mockResolvedValueOnce(Response.json({ state: "test", url: "https://accounts.google.com" }))
    .mockResolvedValueOnce(Response.json({ account: { email: "mock@example.org" } }));
  try {
    render();
    const checkbox = () => document.querySelector<HTMLElement>(':checked,[role="checkbox"][aria-checked="true"]');
    await vi.waitFor(() => expect(checkbox()).toBeTruthy());
    flushSync(() => checkbox()!.click());
    flushSync(() => button("Sign in with Google").click());
    await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toMatchObject({ includeContacts: false });
  } finally { close(); }
});

// Abnahme 22.12.2026: Google Calendar ist ein Haken an derselben Anmeldung (wie Kontakte), kein zweites Konto.
it("offers Google Calendar as part of the same sign-in where the server supports it", async () => {
  const { request, done, render, close } = mount();
  const check = () => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(el => el.closest("label")?.textContent?.includes("Include Google Calendar") || el.getAttribute("aria-label") === "Include Google Calendar");
  request.mockResolvedValueOnce(Response.json({ configured: true, calendarAvailable: true, includeCalendar: false }))
    .mockResolvedValueOnce(Response.json({ state: "test", url: "https://accounts.google.com/o/oauth2/v2/auth?state=test" }))
    .mockResolvedValueOnce(Response.json({ account: { email: "mock@example.org" } }));
  try {
    render(true);
    await vi.waitFor(() => expect(button("Sign in with Google").disabled).toBe(false));
    // Aus „Google Calendar“ geöffnet: vorgewählt, und der Satz sagt, dass das Postfach mitkommt.
    expect(document.body.textContent).toContain("Include Google Calendar");
    expect(check()?.checked ?? true).toBe(true);
    expect(document.querySelector('[data-testid="google-calendar-with-gmail"]')?.textContent).toContain("One sign-in connects the mailbox and its calendars");
    flushSync(() => button("Sign in with Google").click());
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith("Connected mock@example.org with Google Calendar."));
    expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toEqual({
      accountID: "a1", email: "mock@example.org", includeCalendar: true, redirect: "https://test.invalid/oauth/callback",
    });
  } finally { close(); }
});

it("does not connect Gmail alone when Google Calendar was asked for and the server cannot do it", async () => {
  const { request, render, close } = mount();
  request.mockResolvedValueOnce(Response.json({ configured: true }));
  try {
    render(true);
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("cannot connect Google Calendar yet"));
    expect(button("Sign in with Google").disabled).toBe(true);
    expect(request).toHaveBeenCalledOnce();
  } finally { close(); }
});
