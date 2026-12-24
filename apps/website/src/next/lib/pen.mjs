// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The blue pen. The website is a printed document, and whoever reads it corrects and signs it by hand. A mark is a path
// that is worked out while building (always the same for the same word) and drawn once when it comes into view.
// Pen text that repeats or corrects the printed text is hidden from screen readers; the printed text always stays.

/** Same word, same wobble. */
export function wobble(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (amount) => { h = Math.imul(h ^ (h >>> 13), 1274126177); return (((h >>> 0) % 1000) / 500 - 1) * amount; };
}
const n = (x) => String(Math.round(x * 10) / 10);
/** A smooth line through the points. */
export const curve = (p) => p.slice(1).reduce((d, [x, y], i) => {
  const [a, b] = [p[Math.max(0, i - 1)], p[i]], c = p[Math.min(p.length - 1, i + 2)];
  return `${d}C${n(b[0] + (x - a[0]) / 6)} ${n(b[1] + (y - a[1]) / 6)} ${n(x - (c[0] - b[0]) / 6)} ${n(y - (c[1] - b[1]) / 6)} ${n(x)} ${n(y)}`;
}, `M${n(p[0][0])} ${n(p[0][1])}`);

/** 20 units are one em, so a mark keeps its proportions next to words of any length. */
const width = (word) => Math.max(16, word.replace(/<[^>]+>/g, "").length * 12);
const svg = (kind, w, h, d) => `<svg class="pen pen-${kind}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="${d}"/></svg>`;

const DRAW = {
  // Two quick passes from left to right and back.
  strike(word) { const w = width(word), r = wobble(word); return svg("strike", w, 20, curve([[-2, 11 + r(1.5)], [w * 0.35, 9 + r(1)], [w * 0.7, 10.5 + r(1)], [w + 2, 8 + r(1.5)], [w * 0.62, 12 + r(1)], [w * 0.2, 14 + r(1)], [w * 0.55, 13.4 + r(1)], [w + 1, 12.5 + r(1.2)]])); },
  line(word) { const w = width(word), r = wobble(word); return svg("strike", w, 20, curve([[-2, 11.5 + r(1.4)], [w * 0.3, 10 + r(1)], [w * 0.68, 11 + r(1)], [w + 3, 9 + r(1.6)]])); },
  under(word) { const w = width(word), r = wobble(word); return svg("under", w, 10, curve([[0, 4 + r(0.8)], [w * 0.3, 2.6 + r(0.6)], [w * 0.65, 3.4 + r(0.6)], [w + 1, 1.8 + r(0.6)], [w * 0.7, 5.6 + r(0.6)], [w * 0.34, 7.4 + r(0.5)]])); },
  // A little more than once around, and the end misses the start.
  ring(word) { const w = width(word), r = wobble(word), pts = []; for (let i = 0; i <= 15; i++) { const a = -2.3 + (i / 14) * Math.PI * 2, k = 1 + i * 0.006; pts.push([w / 2 + Math.cos(a) * (w / 2 + 5) * k + r(0.8), 14 + Math.sin(a) * 13 * k + r(0.6)]); } return svg("ring", w, 28, curve(pts)); },
};
const mark = (kind) => (word) => `<span class="pk">${word}${DRAW[kind](word)}</span>`;
export const strike = mark("strike"), line = mark("line"), under = mark("under"), ring = mark("ring");
/** Crosses out a printed word and writes another one next to it. Screen readers and search engines read the printed word. */
export const fix = (old, now) => `<span class="fix">${mark("strike")(old)}<i class="hand" data-pen="${now}" aria-hidden="true"></i></span>`;
/** A remark in the margin. It is read like any other text. */
export const remark = (text, cls = "") => `<p class="hand note-h${cls ? ` ${cls}` : ""}">${text}</p>`;

/** The scribble for people who don't want to draw one: a big loop, a few waves and a line below. */
export const SCRIBBLE = curve([[14, 62], [30, 30], [48, 12], [50, 34], [38, 66], [30, 72], [44, 50], [66, 40], [74, 52], [66, 62], [78, 46], [92, 40], [94, 58], [106, 42], [118, 40], [118, 58], [132, 42], [146, 44], [150, 56], [172, 44], [206, 34], [160, 66], [96, 76], [150, 72], [224, 64]]);
