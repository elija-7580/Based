// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { bookingPage } from "../../../server/src/booking-page.js";

it("removes the invitation fragment, shows local times and offers a calendar download after confirmation", async () => {
  const html = bookingPage().html;
  const script = html.match(/<script[^>]*>([^]*?)<\/script>/)![1]!;
  document.body.innerHTML = html.match(/<body>([^]*?)<script/)![1]!;
  const secret = "a".repeat(43);
  history.replaceState(null, "", "/share/v1/booking#" + secret);
  const slot = { startMs: 1800000000000, endMs: 1800001800000 };
  const request = vi.fn(async (path: string, init: RequestInit) => {
    expect(init.credentials).toBe("omit");
    expect(path).not.toContain(secret);
    expect(JSON.parse(String(init.body)).secret).toBe(secret);
    const data = path.endsWith("slots") ? { title: "Design review", slots: [slot] } : { title: "Design review", ...slot };
    return { ok: true, json: async () => data };
  });
  const createObjectURL = vi.fn(() => "blob:test");
  runInNewContext(script, { document, location, history, crypto, fetch: request, Option, FormData, Blob, URL: { createObjectURL } });
  expect(location.hash).toBe("");
  await vi.waitFor(() => expect(document.querySelector("#title")?.textContent).toBe("Design review"));
  const radio = document.querySelector<HTMLInputElement>('[name="slot"]')!;
  expect(radio.value).toBe(String(slot.startMs));
  radio.checked = true;
  document.querySelector<HTMLInputElement>("#name")!.value = "Test user";
  document.querySelector<HTMLInputElement>("#email")!.value = "guest@example.com";
  document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(createObjectURL).toHaveBeenCalledOnce());
  expect(document.querySelector("#title")?.textContent).toBe("Booking confirmed");
  expect(request.mock.calls[1]?.[0]).toBe("/share/v1/booking/reserve");
  expect(document.querySelector<HTMLAnchorElement>("#download")?.hidden).toBe(false);
});
