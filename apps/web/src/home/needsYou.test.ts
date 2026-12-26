// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { HomeItem } from "@based/brain/home";
import { bundleRequests } from "./NeedsYou.js";

const item = (key: string) => ({ key }) as HomeItem;
const app = (i: HomeItem) => (i.key.startsWith("a") ? "ChatGPT\ntrash_page" : i.key.startsWith("b") ? "Claude\ntrash_page" : undefined);
const short = (keys: string[]) => bundleRequests(keys.map(item), app).map((r) => `${r.item.key}:${r.count}`);

it("fasst ab drei gleichen Anfragen einer KI-App zusammen, an der Stelle der ersten", () => {
  expect(short(["x", "a1", "b1", "a2", "y", "a3", "b2"])).toEqual(["x:1", "a1:3", "b1:1", "y:1", "b2:1"]);
});
it("lässt alles andere einzeln", () => {
  expect(short(["x", "y", "z", "a1", "a2"])).toEqual(["x:1", "y:1", "z:1", "a1:1", "a2:1"]);
});
