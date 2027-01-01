// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BUDGET_BUSY, fromMs } from "@based/brain";
import { describe, expect, it } from "vitest";
import { waitReason, type ServerSeen } from "./waitReason.js";

const now = Date.UTC(2026, 11, 22, 12, 0);
const ok: ServerSeen = { configured: true, checked: true, reachable: true, executes: true, ready: true };

describe("waitReason: warum ein eingereihter Lauf noch nicht läuft", () => {
  it("nur eingereihte Läufe bekommen einen Satz", () => {
    for (const status of ["running", "needsYou", "done", "failed", "cancelled"] as const)
      expect(waitReason({ status, result: "x" }, now, { server: { ...ok, reachable: false } })).toBeUndefined();
    expect(waitReason({ status: "queued" }, now, { server: ok })).toBeUndefined();
    expect(waitReason({ status: "queued" }, now)).toBeUndefined();
  });

  it("nächster Versuch: Uhrzeit und der Grund des letzten Versuchs", () => {
    const text = waitReason({ status: "queued", retryAt: fromMs(now) + 300, result: "HTTP 529: Overloaded (overloaded_error)\nmore" }, now, { server: ok });
    expect(text).toMatch(/^Tries again \d\d:\d\d on its own\. Last attempt: HTTP 529: Overloaded \(overloaded_error\)$/);
    expect(waitReason({ status: "queued", retryAt: fromMs(now) + 300 }, now)).toMatch(/^Tries again \d\d:\d\d on its own\.$/);
    // Die Pause ist vorbei: der Lauf wartet wie jeder andere.
    expect(waitReason({ status: "queued", retryAt: fromMs(now) - 5 }, now, { server: ok })).toBeUndefined();
  });

  it("Server nicht erreichbar oder ohne Modell", () => {
    expect(waitReason({ status: "queued" }, now, { server: { ...ok, reachable: false, executes: false, ready: false } })).toBe("Your server is not reachable right now. This starts as soon as it answers again.");
    expect(waitReason({ status: "queued" }, now, { server: { ...ok, ready: false } })).toMatch(/^No model is ready on your server\./);
    // Noch keine Antwort seit dem Start, oder gar kein Server: kein Verdacht.
    expect(waitReason({ status: "queued" }, now, { server: { ...ok, checked: false, reachable: false } })).toBeUndefined();
    expect(waitReason({ status: "queued" }, now, { server: { configured: false, checked: true, reachable: false, executes: false, ready: false } })).toBeUndefined();
    // Ein Server, der keine Läufe ausführt, hält nichts auf: die App führt aus.
    expect(waitReason({ status: "queued" }, now, { server: { ...ok, executes: false, ready: false } })).toBeUndefined();
  });

  it("Budget, Schritte davor, Meldung des Servers, volle Warteschlange", () => {
    expect(waitReason({ status: "queued", result: BUDGET_BUSY }, now, { server: ok })).toBe(BUDGET_BUSY);
    expect(waitReason({ status: "queued", dependsOn: ["a"] }, now, { server: { ...ok, reachable: false } })).toBeUndefined();
    expect(waitReason({ status: "queued", result: "Waiting for a plan sign-in on the server." }, now, { server: ok })).toBe("Waiting for a plan sign-in on the server.");
    expect(waitReason({ status: "queued" }, now, { server: ok, running: 2 })).toBe("Starts when a running task finishes.");
    expect(waitReason({ status: "queued" }, now, { server: ok, running: 1 })).toBeUndefined();
  });

  it("sagt, wenn dieses Gerät kein Modell dafür hat, außer der Server führt den Lauf aus", () => {
    const text = /^This device has no model for this\./;
    expect(waitReason({ status: "queued" }, now, { here: false })).toMatch(text);
    expect(waitReason({ status: "queued" }, now, { here: false, server: { ...ok, executes: false, ready: false } })).toMatch(text);
    expect(waitReason({ status: "queued" }, now, { here: false, server: ok })).toBeUndefined();
    expect(waitReason({ status: "queued" }, now, { here: true })).toBeUndefined();
  });

  it("ein Agent von außen: seine Frage und wo man antwortet; ohne Frage nur das Warten", () => {
    const d = { status: "needsYou", external: true, externalAgent: "Claude Code" } as const;
    expect(waitReason({ ...d, result: "Which button do you mean?" }, now)).toBe("Claude Code asks: Which button do you mean? Answer in the program where it runs.");
    expect(waitReason(d, now)).toBe("Claude Code waits for you. Answer in the program where it runs.");
    expect(waitReason({ ...d, coding: { session: "s", folder: "/x" } }, now)).toBe("Claude Code waits for you. Answer in its coding session on the task.");
    expect(waitReason({ ...d, coding: { session: "t", folder: "/x", host: "herdr" } }, now)).toBe("Claude Code waits for you. Answer in Herdr.");
    expect(waitReason({ status: "needsYou", result: "x" }, now)).toBeUndefined();
  });
});

it("explains a queue pause and the assigned device even if the default server is down", () => {
  const pinned = { status: "queued", deviceID: "Studio-Mac" } as const;
  const server = { ...ok, reachable: false };
  expect(waitReason(pinned, now, { server })).toContain("Studio-Mac");
  expect(waitReason({ ...pinned, paused: true }, now, { server })).toMatch(/^Paused/);
  expect(waitReason({ ...pinned, status: "cancelled" }, now, { server })).toBeUndefined();
});

it("shows the project coordinator decision without overriding a pause", () => {
  const placement = { devices: ["pc"], reason: "Waiting for a free execution slot." };
  const run = { status: "queued" as const, placement };
  expect(waitReason(run, now)).toBe(placement.reason);
  expect(waitReason({ ...run, paused: true }, now)).toContain("Paused");
  expect(waitReason({ ...run, deviceID: "pc", placement: { ...placement, reason: "Folder confirmed." } }, now))
    .toBe("Assigned to pc. Waiting for this device to start. At assignment: Folder confirmed.");
  expect(waitReason({ ...run, deviceID: "pc", placement: { ...placement, reason: "Folder confirmed.", waiting: "Waiting for the required tools." } }, now))
    .toBe("Assigned to pc. Waiting for the required tools.");
});

it("keeps the subscription window and next check visible on an assigned device", () => {
  const result = "Waiting for subscription capacity. ChatGPT reached the 5-hour and weekly limits. Next check at 2026-12-29 12:01:00 UTC.";
  const run = { status: "queued" as const, result, deviceID: "Studio", placement: { devices: ["Studio"], reason: "Folder confirmed." } };
  expect(waitReason(run, now)).toBe("Assigned to Studio. " + result);
  expect(waitReason({ ...run, paused: true }, now)).toMatch(/^Paused/);
  expect(waitReason({ ...run, status: "running" }, now)).toBeUndefined();
});
