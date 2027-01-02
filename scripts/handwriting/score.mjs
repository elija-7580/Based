// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wie nah liegt das Gelesene am Soll? Zeichenfehlerrate: Änderungen geteilt durch Länge des Solls.
/** Abstände, die nichts bedeuten, zählen nicht: am Zeilenende, mehrfach und innerhalb von Formeln. */
export const normalize = (text) =>
  text.normalize("NFC").replace(/\$([^$\n]+)\$/g, (_, f) => `$${f.replace(/[\s{}]/g, "")}$`).replace(/^[*•–] /gm, "- ").replace(/[^\S\n]+/g, " ").replace(/ +$/gm, "").trim();

export function distance(a, b) {
  const from = [...a], to = [...b];
  let row = to.map((_, i) => i + 1);
  from.forEach((c, i) => {
    let before = i, left = i + 1;
    row = to.map((d, k) => {
      const cost = Math.min(row[k] + 1, left + 1, before + (c === d ? 0 : 1));
      before = row[k];
      left = cost;
      return cost;
    });
  });
  return to.length ? row.at(-1) : from.length;
}

/** `invented`: Text, wo keiner steht, oder ein geratenes Wort statt „[?]“. Das wiegt schwerer als ein Tippfehler. */
export function score(expected, actual) {
  const want = normalize(expected), got = normalize(actual), edits = distance(want, got);
  return { edits, length: [...want].length, exact: edits === 0, invented: (want === "" && got !== "") || (want.includes("[?]") && !got.includes("[?]")) };
}

export function summarize(scores) {
  const sum = (of) => scores.reduce((n, s) => n + of(s), 0), length = sum((s) => s.length);
  return { samples: scores.length, exact: sum((s) => (s.exact ? 1 : 0)), invented: sum((s) => (s.invented ? 1 : 0)), errorRate: length ? sum((s) => s.edits) / length : 0 };
}
