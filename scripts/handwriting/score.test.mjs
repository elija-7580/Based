// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import assert from "node:assert/strict";
import test from "node:test";
import { SAMPLES, strokesOf } from "./samples.mjs";
import { distance, score, summarize } from "./score.mjs";

test("zählt Änderungen je Zeichen", () => {
  assert.equal(distance("kitten", "sitting"), 3);
  assert.equal(distance("", "abc"), 3);
  assert.equal(distance("abc", ""), 3);
});
test("Abstände in Formeln und andere Aufzählungszeichen sind keine Fehler", () => {
  assert.equal(score("$a^2+b^2=c^2$", "$a^{2} + b^2 = c^2$").exact, true);
  assert.equal(score("- Tee", "• Tee ").exact, true);
});
test("Geratenes statt „[?]“ und Text aus einer Zeichnung fallen auf", () => {
  assert.equal(score("Call [?] at 9", "Call Anna at 9").invented, true);
  assert.equal(score("", "star").invented, true);
  assert.equal(score("Call [?] at 9", "Call [?] at 9").invented, false);
});
test("fasst über alle Zeichen zusammen", () => {
  assert.deepEqual(summarize([score("abcd", "abcx"), score("abcdef", "abcdef")]), { samples: 2, exact: 1, invented: 0, errorRate: 0.1 });
});
test("jede Probe lässt sich zeichnen und bleibt bei gleicher Saat gleich", () => {
  for (const s of SAMPLES) {
    assert.ok(strokesOf(s.draw).length > 0, s.id);
    assert.deepEqual(strokesOf(s.draw, 1), strokesOf(s.draw, 1));
    assert.notDeepEqual(strokesOf(s.draw, 1), strokesOf(s.draw, 2));
  }
});
