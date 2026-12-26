// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { readChoice } from "./analyticsView.js";

it("übernimmt nur Zeitraum und Größe, die es gibt", () => {
  expect(readChoice({ period: "90", metric: "time" })).toEqual({ period: "90", metric: "time" });
  expect(readChoice({ period: "12", metric: "cost" })).toEqual({ period: "14", metric: "cost" });
  expect(readChoice(null)).toEqual({ period: "14", metric: "runs" });
});
