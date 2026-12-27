// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deviceZone } from "@based/brain/calendar";

let server: { url: string; token: string } | undefined;
vi.mock("../mail/store.js", () => ({ serverAccess: async () => server }));

type Load = typeof import("./bookingTools.js");
let mod: Load;
beforeEach(async () => { vi.resetModules(); server = { url: "https://one.invalid/", token: "example" }; mod = await import("./bookingTools.js"); });
afterEach(() => { vi.unstubAllGlobals(); });

function serve(answer: (path: string) => Response | Promise<Response>) {
  const calls: { url: string; body?: { name: string; input: Record<string, unknown> } }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    return answer(new URL(url).pathname);
  }));
  return calls;
}

it("gives the chat the scheduling link tools and fills in this device's time zone", async () => {
  const calls = serve((path) => path.endsWith("/tool") ? Response.json({ text: "made", isError: false }) : Response.json({ configured: true, links: [], tools: true }));
  expect(mod.bookingTools()).toBeUndefined();
  await mod.loadBookingTools();
  await mod.loadBookingTools();
  expect(calls).toHaveLength(1);
  const host = mod.bookingTools()!;
  expect(host.specs.map((s) => s.name)).toEqual(["booking_link_list", "booking_link_create", "booking_link_delete"]);
  expect(host.isWrite("booking_link_create")).toBe(true);
  expect(await host.call("booking_link_create", { title: "Intro", from: "2027-01-11", to: "2027-01-11" })).toEqual({ text: "made", isError: false });
  expect(calls[1]).toMatchObject({ url: expect.stringMatching(/^https:\/\/one\.invalid\/calendar\/v1\/booking-links\/tool\?op=[\w-]{36}$/), body: { name: "booking_link_create", input: { title: "Intro", zone: deviceZone() } } });
  await host.call("booking_link_create", { title: "Intro", zone: "Asia/Tokyo" });
  expect(calls[2]!.body!.input.zone).toBe("Asia/Tokyo");
});

it("offers only the list without a public address, and nothing for an older server", async () => {
  serve(() => Response.json({ configured: false, links: [], tools: true }));
  await mod.loadBookingTools();
  expect(mod.bookingTools()!.specs.map((s) => s.name)).toEqual(["booking_link_list"]);
  server = { url: "https://older.invalid", token: "example" };
  serve(() => Response.json({ configured: true, links: [] }));
  await mod.loadBookingTools();
  expect(mod.bookingTools()).toBeUndefined();
});

it("drops the tools with the server and asks again after a failure", async () => {
  serve(() => Response.json({ configured: true, tools: true }));
  await mod.loadBookingTools();
  server = undefined;
  await mod.loadBookingTools();
  expect(mod.bookingTools()).toBeUndefined();
  server = { url: "https://two.invalid", token: "example" };
  serve(() => { throw new TypeError("offline"); });
  await mod.loadBookingTools();
  expect(mod.bookingTools()).toBeUndefined();
  serve(() => Response.json({ configured: true, tools: true }));
  await mod.loadBookingTools();
  expect(mod.bookingTools()).toBeDefined();
});

it("does not suggest creating a link again blindly when the answer got lost", async () => {
  serve(() => Response.json({ configured: true, tools: true }));
  await mod.loadBookingTools();
  serve(() => { throw new TypeError("offline"); });
  const lost = await mod.bookingTools()!.call("booking_link_create", { title: "Intro" });
  expect(lost.isError).toBe(true);
  expect(lost.text).toContain("booking_link_list");
});
