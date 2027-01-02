// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { beforeEach, describe, expect, it } from "vitest";
import { penWriting, readPen } from "./penWriting.js";

describe("Write with a pen", () => {
  beforeEach(() => penWriting.set(false));
  it("ist aus, solange niemand sie einschaltet; Unlesbares heißt aus", () => {
    expect([undefined, null, "", "{", "true", '{"on":"yes"}', '{"model":"m1"}'].map((raw) => readPen(raw).on)).toEqual(Array(7).fill(false));
    expect(readPen('{"on":true,"model":"m1"}')).toEqual({ on: true, model: "m1" });
  });
  it("erlaubt nur das bestätigte Modell und vergisst es beim Ausschalten", () => {
    penWriting.approve("m1");
    expect(penWriting.approved("m1")).toBe(false); // ausgeschaltet merkt sich nichts
    penWriting.set(true);
    penWriting.approve("m1");
    expect([penWriting.approved("m1"), penWriting.approved("m2")]).toEqual([true, false]);
    penWriting.set(false);
    penWriting.set(true);
    expect(penWriting.approved("m1")).toBe(false);
  });
});
