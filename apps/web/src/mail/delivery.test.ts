// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { deliveryChoice, deliveryDraft, deliveryPreset, deliveryTime } from "./delivery.js";

it("uses local dates across year boundaries and rejects normalized invalid dates", () => {
  const tomorrow = deliveryPreset("tomorrow", new Date(2026, 11, 31, 23, 44));
  expect(tomorrow).toEqual({ mode: "later", day: "2027-01-01", time: "09:00" });
  expect(deliveryTime(tomorrow)).toBe(new Date(2027, 0, 1, 9, 0).getTime());
  expect(deliveryPreset("hour", new Date(2026, 11, 31, 23, 44))).toMatchObject({ day: "2027-01-01", time: "00:44" });
  expect(deliveryTime({ ...tomorrow, day: "2027-02-29" })).toBeUndefined();
  expect(deliveryTime({ ...tomorrow, time: "24:00" })).toBeUndefined();
  expect(deliveryTime({ ...tomorrow, day: "2028-02-29" })).toBe(new Date(2028, 1, 29, 9, 0).getTime());
});

it("restores the signed text and binary files without attaching a second signature", async () => {
  const draft = deliveryDraft({
    accountId: "work", to: [{ address: "ann@example.org" }], bcc: [{ address: "me@example.org" }],
    subject: "Re: Hello", text: "Text\nSigned", html: "<b>Signed</b>", replyTo: "original",
    attachments: [{ filename: "binary", contentType: "application/octet-stream", base64: "AP+A" }],
  });
  expect(draft).toMatchObject({ mode: "new", restoredHTML: "<b>Signed</b>", signature: false, replyTo: "original", bcc: "me@example.org", showCc: true });
  expect(Array.from(new Uint8Array(await draft.files![0]!.arrayBuffer()))).toEqual([0, 255, 128]);
});

it("follows the sender account until a delivery was chosen, and never turns a chosen time into now", () => {
  const preset = deliveryPreset("tomorrow");
  expect(deliveryChoice(undefined, preset, true).mode).toBe("10");
  expect(deliveryChoice(undefined, preset, false).mode).toBe("now");
  expect(deliveryChoice(preset, preset, false).mode).toBe("later");
});
