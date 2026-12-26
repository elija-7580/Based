// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ChatInfo } from "@based/brain";
import { expect, it } from "vitest";
import { chatDays } from "./chatDays.js";

const now = new Date(2026, 11, 26, 0, 30).getTime();
const chat = (id: string, y: number, m: number, d: number, h: number) => ({ id, updatedAt: new Date(y, m, d, h).getTime() / 1000 - 978_307_200 }) as ChatInfo;

it("gruppiert nach Ortstagen, auch kurz nach Mitternacht, und behält die Reihenfolge", () => {
  const days = chatDays([chat("a", 2026, 11, 26, 0), chat("b", 2026, 11, 25, 23), chat("c", 2026, 11, 25, 1), chat("d", 2026, 11, 20, 12), chat("e", 2026, 10, 2, 12)], now);
  expect(days.map((d) => [d.label, d.chats.map((c) => c.id)])).toEqual([["Today", ["a"]], ["Yesterday", ["b", "c"]], ["Last 7 days", ["d"]], ["Earlier", ["e"]]]);
});
it("lässt leere Gruppen weg", () => expect(chatDays([], now)).toEqual([]));
