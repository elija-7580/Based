// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { FilePieces } from "./filePieces.js";

const pieces = () => new FilePieces(10, (name) => name + " is too large");

it("setzt eine Datei aus ihren Stücken zusammen", async () => {
  const p = pieces();
  expect(p.take("a", "x.txt", "text/plain", 5, 0, "")).toEqual({});
  expect(p.take("a", "x.txt", "text/plain", 5, 0, btoa("one"))).toEqual({});
  const file = p.take("a", "x.txt", "text/plain", 5, 3, btoa("tw")) as File;
  expect([file.name, file.type, await file.text()]).toEqual(["x.txt", "text/plain", "onetw"]);
});

it("sagt vor dem Laden, was nicht geht, und nimmt kein Stück an der falschen Stelle", () => {
  const p = pieces();
  expect(p.take("a", "x", "", 11, 0, "")).toEqual({ say: "x is too large" });
  expect(p.take("a", "x", "", 0, 0, "")).toEqual({ say: "“x” is empty." });
  p.take("a", "x", "", 5, 0, "");
  expect(p.take("a", "x", "", 5, 2, btoa("b"))).toEqual({ say: "“x” couldn’t be added. Try again." });
  expect(p.take("b", "x", "", 5, 0, btoa("b"))).toEqual({ say: "“x” couldn’t be added. Try again." });
});
