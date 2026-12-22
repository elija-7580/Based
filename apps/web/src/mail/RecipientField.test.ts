// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { matchesPerson, mergeSuggestions } from "./RecipientField.js";

describe("Empfänger-Vorschläge", () => {
  it("trifft Wortanfänge in Name und Adresse, nicht die Wortmitte", () => {
    const jonas = { name: "Jonas Weber", address: "jonas.weber@atelier.test" };
    expect(matchesPerson(jonas, "jo")).toBe(true);
    expect(matchesPerson(jonas, "web jon")).toBe(true);
    expect(matchesPerson(jonas, "atel")).toBe(true);
    expect(matchesPerson(jonas, "onas")).toBe(false);
    expect(matchesPerson(jonas, "jonas x")).toBe(false);
    expect(matchesPerson(jonas, " ")).toBe(false);
  });

  it("Personen vor früheren Empfängern, jede Adresse einmal, die getippte Adresse am Ende", () => {
    const people = [{ name: "Jonas Weber", address: "Jonas.Weber@atelier.test" }];
    const known = [{ address: "jonas.weber@atelier.test" }, { name: "Jo Sent", address: "jo@harbour.test" }];
    expect(mergeSuggestions(people, known, "jo")).toEqual([people[0], known[1]]);
    expect(mergeSuggestions([], known, "new@harbour.test").at(-1)).toEqual({ address: "new@harbour.test" });
    expect(mergeSuggestions([], [], "jo@harbour.test, x@y.test")).toEqual([]);
    expect(mergeSuggestions(people, known, "jo", 1)).toEqual([people[0]]);
  });
});
