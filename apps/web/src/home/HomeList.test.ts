// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { HomeItem } from "@based/brain/home";
import { expect, it } from "vitest";
import { sameNamed } from "./HomeList.js";

const item = (title: string, context: string, kind: HomeItem["kind"] = "due"): HomeItem => ({ key: title + context + kind, kind, group: "today", title, context, atMs: 0, canDone: true });

it("nennt nur Aufgaben gleichen Namens aus verschiedenen Datenbanken", () => {
  expect([...sameNamed([item("Bake bread", "Tasks"), item("Bake bread", "Content plan"), item("Oil gate", "Tasks"), item("Oil gate", "Tasks"), item("Call", "Tasks"), item("Call", "Work", "event")])]).toEqual(["Bake bread"]);
});
