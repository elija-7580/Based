// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Geräteliste und Kopplung (Abnahme L1/J5): die reinen Regeln hinter „Devices“ und dem Hinweis am Kopplungs-Link.
import { expect, test } from "vitest";
import { loopbackAddress } from "./AddDevice.js";
import { deviceLine, orderDevices } from "./TailnetGroup.js";

const ago = (at: number) => `${at} ago`;

test("die Zeile sagt, wie ein Gerät hereinkam und wann es zuletzt da war", () => {
  expect(deviceLine({ id: "a", name: "Mac", createdAt: 1, lastSeenAt: 5, signedIn: true }, true, ago)).toBe("This device · signed in");
  expect(deviceLine({ id: "b", name: "Phone", createdAt: 1, lastSeenAt: 5 }, true, ago)).toBe("This device · paired");
  expect(deviceLine({ id: "c", name: "Tablet", createdAt: 1, lastSeenAt: 5, signedIn: true }, false, ago)).toBe("Signed in · last seen 5 ago");
  expect(deviceLine({ id: "d", name: "Phone", createdAt: 1, lastSeenAt: 7 }, false, ago)).toBe("Paired · last seen 7 ago");
  expect(deviceLine({ id: "e", name: "Phone", createdAt: 3 }, false, ago)).toBe("Paired 3 ago · not seen yet");
});

test("dieses Gerät steht oben, danach die zuletzt gesehenen", () => {
  const list = [
    { id: "old", name: "Old", createdAt: 1, lastSeenAt: 2 },
    { id: "me", name: "Me", createdAt: 1, lastSeenAt: 3 },
    { id: "new", name: "New", createdAt: 9 },
    { id: "seen", name: "Seen", createdAt: 1, lastSeenAt: 20 },
  ];
  expect(orderDevices(list, "me").map((d) => d.id)).toEqual(["me", "seen", "new", "old"]);
  expect(orderDevices(list, undefined).map((d) => d.id)).toEqual(["seen", "new", "me", "old"]);
  expect(list.map((d) => d.id)).toEqual(["old", "me", "new", "seen"]);
});

test("ein Kopplungs-Link auf diesen Rechner wird als solcher erkannt", () => {
  expect(loopbackAddress("http://127.0.0.1:8787")).toBe(true);
  expect(loopbackAddress("http://localhost:4360")).toBe(true);
  expect(loopbackAddress("http://[::1]:8787")).toBe(true);
  expect(loopbackAddress("https://based.example.com")).toBe(false);
  expect(loopbackAddress("http://100.101.102.103:8787")).toBe(false);
  expect(loopbackAddress("not a url")).toBe(false);
});
