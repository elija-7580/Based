// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import "./browser-env.mjs";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { loadPrefs, savePrefs } from "../src/index.mjs";

const defaults = { theme: "light", sidebar: true };
beforeEach(() => localStorage.clear());

test("liefert die Vorgaben ohne gespeicherte Werte", () => {
  assert.deepEqual(loadPrefs(defaults), defaults);
});
test("behält gespeicherte Werte", () => {
  savePrefs({ theme: "dark" });
  assert.deepEqual(loadPrefs(defaults), { theme: "dark", sidebar: true });
});
test("übergeht beschädigte Werte", () => {
  localStorage.setItem("based.prefs", "{");
  assert.deepEqual(loadPrefs(defaults), defaults);
});
