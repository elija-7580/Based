// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ink drawings: office papers with legs that run the errands. All of them are worked out here from a few shapes while
// building, so they share one line, one height and one ground. Ink and paper follow the colour scheme, the flat colour
// is the one of the department (site.css, `data-tone`), and blue stays what a person writes or decides.
// Every drawing stands on the lower edge of its box, so it can stand on whatever comes below it.
import { curve, wobble } from "./pen.mjs";

const G = 277;
const f = (x) => String(Math.round(x * 10) / 10);
const rad = (a) => (a * Math.PI) / 180;

function sheetOfPaper(seed) {
  const r = wobble(seed), out = [];
  const at = (cx, cy, a = 0) => { const s = Math.sin(rad(a)), c = Math.cos(rad(a)); return ([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]; };
  const box4 = [1e3, 1e3, 0, 0];
  /** How much room the drawing takes, from the points of its paths (close enough: ink is 3.4 wide). */
  const room = (d, w) => { let x = 0, y = 0; for (const [, c, n] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) { const v = (n.match(/-?[\d.]+/g) ?? []).map(Number), rel = c === c.toLowerCase(); if (/[hv]/i.test(c)) { if (/h/i.test(c)) x = v[0]; else y = v[0]; } else if (c === "a") { x += v[5]; y += v[6]; } else for (let i = 0; i + 1 < v.length; i += 2) { const px = rel ? x + v[i] : v[i], py = rel ? y + v[i + 1] : v[i + 1]; box4[0] = Math.min(box4[0], px - w / 2); box4[1] = Math.min(box4[1], py - w / 2); box4[2] = Math.max(box4[2], px + w / 2); box4[3] = Math.max(box4[3], py + w / 2); if (i + 3 >= v.length) { if (!rel) { x = px; y = py; } } } } };
  const put = (d, { fill = "none", stroke = "ink", w = 3.4, o } = {}) => { room(d, w); out.push(`<path d="${d}" class="${fill === "none" ? "" : `f-${fill} `}${stroke === "none" ? "" : `s-${stroke}`}"${stroke === "none" || w === 3.4 ? "" : ` stroke-width="${w}"`}${o ? ` opacity="${o}"` : ""}/>`); };
  /** Edges drawn by hand: every side bends a little. */
  const edge = (pts, close, j = 1.3) => { const p = close ? [...pts, pts[0]] : pts; return p.slice(1).reduce((d, [x, y], i) => `${d}Q${f((p[i][0] + x) / 2 + r(j))} ${f((p[i][1] + y) / 2 + r(j))} ${f(x)} ${f(y)}`, `M${f(p[0][0])} ${f(p[0][1])}`) + (close ? "Z" : ""); };
  const poly = (pts, o = {}) => put(edge(pts, true, o.j), { fill: "paper", ...o });
  const line = (pts, o = {}) => put(edge(pts, false, o.j), o);
  const bend = (pts, o = {}) => put(curve(pts), o);
  const oval = (x, y, rx, ry = rx, o = {}) => { const k = 0.552; put(`M${f(x - rx)} ${f(y)}C${f(x - rx)} ${f(y - ry * k)} ${f(x - rx * k)} ${f(y - ry)} ${f(x + r(0.4))} ${f(y - ry)}S${f(x + rx)} ${f(y - ry * k)} ${f(x + rx)} ${f(y)} ${f(x + rx * k)} ${f(y + ry)} ${f(x)} ${f(y + ry)} ${f(x - rx)} ${f(y + ry * k)} ${f(x - rx)} ${f(y)}Z`, { fill: "paper", ...o }); };
  const box = (x, y, w, h, o = {}) => { const t = at(x + w / 2, y + h / 2, o.a); poly([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(t), o); return t; };
  const limb = ([ax, ay], [kx, ky], [bx, by], w = 3.4) => put(`M${f(ax)} ${f(ay)}Q${f(kx)} ${f(ky)} ${f(bx)} ${f(by)}`, { w });
  const shoe = ([x, y], dir = 1, a = 0) => { const t = at(x, y, a * dir), q = (px, py) => t([px * dir, py]).map(f).join(" "); put(`M${q(-5, -4)}L${q(5, -5)}C${q(8, -1)} ${q(18, -1)} ${q(19, 5)}Q${q(19, 7)} ${q(16, 7)}L${q(-5, 7)}Z`, { fill: "ink", w: 2 }); };
  const hand = ([x, y]) => oval(x, y, 6.4, 6, {});

  /** Someone made of paper. `kind`: what sort of paper. Legs and arms are [knee, foot, direction, angle] and [elbow, hand]. */
  function clerk({ x, y = 214, w = 88, h = 112, a = 0, kind = "sheet", fill = "paper", look = [0, 0], mouth = "smile", brow, legs, arms = [], back = [], marks = true, sit }) {
    const t = at(x, y - h / 2, a), hw = w / 2, hh = h / 2, c = 20;
    const hipL = t([-hw * 0.4, hh]), hipR = t([hw * 0.4, hh]);
    const L = legs ?? [[[hipL[0] - 2, 246], [hipL[0] - 1, G - 7], -1, 0], [[hipR[0] + 2, 246], [hipR[0] + 1, G - 7], 1, 0]];
    const arm = ([side, via, to, held]) => { limb(t([side * (hw - 2), -hh * 0.02]), via, to); if (held) held(); hand(to); };
    back.forEach(arm);
    if (!sit) L.forEach(([k, foot, dir, ang], i) => { limb(i ? hipR : hipL, k, foot, 3.8); shoe(foot, dir, ang); });
    if (kind === "envelope") { poly([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(t), { fill }); line([[-hw, -hh], [0, hh * 0.12], [hw, -hh]].map(t)); }
    else if (kind === "folder") { poly([[-hw, -hh + 12], [-hw + 4, -hh], [-hw + 34, -hh], [-hw + 42, -hh + 12], [hw, -hh + 12], [hw, hh], [-hw, hh]].map(t), { fill: "deep" }); poly([[-hw + 9, -hh + 6], [hw - 9, -hh + 3], [hw - 9, 0], [-hw + 9, 0]].map(t), {}); poly([[-hw - 4, -hh + 26], [hw + 4, -hh + 26], [hw, hh], [-hw, hh]].map(t), { fill: "tint" }); }
    else if (kind === "calendar") { poly([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(t), { fill }); poly([[-hw, -hh], [hw, -hh], [hw, -hh + 24], [-hw, -hh + 24]].map(t), { fill: "deep" }); [-0.5, 0.5].forEach((k) => line([[hw * k, -hh - 8], [hw * k, -hh + 9]].map(t), { w: 5 })); }
    else if (kind === "clipboard") { poly([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(t), { fill: "deep" }); poly([[-hw + 8, -hh + 10], [hw - 8, -hh + 10], [hw - 8, hh - 8], [-hw + 8, hh - 8]].map(t), {}); poly([[-18, -hh - 7], [18, -hh - 7], [22, -hh + 12], [-22, -hh + 12]].map(t), { fill: "tint" }); }
    else if (kind === "phone") { const q = (px, py) => t([px, py]).map(f).join(" "), R = 15; put(`M${q(-hw + R, -hh)}L${q(hw - R, -hh)}Q${q(hw, -hh)} ${q(hw, -hh + R)}L${q(hw, hh - R)}Q${q(hw, hh)} ${q(hw - R, hh)}L${q(-hw + R, hh)}Q${q(-hw, hh)} ${q(-hw, hh - R)}L${q(-hw, -hh + R)}Q${q(-hw, -hh)} ${q(-hw + R, -hh)}Z`, { fill }); line([[-10, -hh + 11], [10, -hh + 11]].map(t), { w: 5 }); }
    else if (kind === "card") poly([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(t), { fill });
    else if (kind === "pad") { poly([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(t), { fill }); for (let i = 0; i < 6; i++) { const px = -hw + 9 + (i * (w - 18)) / 5; line([[px, -hh - 7], [px, -hh + 7]].map(t), { w: 3 }); } }
    else { poly([[-hw, -hh], [hw - c, -hh], [hw, -hh + c], [hw, hh], [-hw, hh]].map(t), { fill }); poly([[hw - c, -hh], [hw - c + 1, -hh + c - 1], [hw, -hh + c]].map(t), { fill: "deep", j: 0.5 }); }
    const ey = kind === "envelope" ? hh * 0.36 : kind === "folder" ? hh * 0.12 : kind === "calendar" ? -hh * 0.16 : -hh * 0.36, [lx, ly] = look;
    [-1, 1].forEach((s) => { const [px, py] = t([s * 10 + lx, ey + ly]); oval(px, py, 2.7, 4.1, { fill: "ink", stroke: "none" }); });
    if (brow) [-1, 1].forEach((s) => line([[s * 15 + lx, ey + ly - 10 - (brow > 0 ? 0 : 3)], [s * 6 + lx, ey + ly - 10 - (brow > 0 ? 4 : 0)]].map(t), { w: 2.6 }));
    const my = ey + ly + 13;
    if (mouth === "smile") bend([[-6 + lx, my - 1], [lx, my + 3], [6 + lx, my - 1.5]].map(t), { w: 2.6 });
    if (mouth === "flat") line([[-6 + lx, my], [6 + lx, my]].map(t), { w: 2.6 });
    if (mouth === "o") { const [px, py] = t([lx, my + 2]); oval(px, py, 3.4, 4.2, { fill: "ink", stroke: "none" }); }
    if (mouth === "grit") bend([[-8 + lx, my + 2], [-4 + lx, my - 1], [lx, my + 2], [4 + lx, my - 1], [8 + lx, my + 2]].map(t), { w: 2.4 });
    if (marks && ["sheet", "pad"].includes(kind)) [0.2, 0.44, 0.68].forEach((k, i) => line([[-hw + 15, hh * k], [i === 2 ? 6 : hw - 15, hh * k]].map(t), { w: 2.4, o: 0.3 }));
    if (sit) L.forEach(([k, foot, dir, ang], i) => { limb(i ? hipR : hipL, k, foot, 3.8); shoe(foot, dir, ang); });
    arms.forEach(arm);
    return t;
  }
  const envelope = (x, y, w = 56, a = 0, o = {}) => { const h = w * 0.64, t = box(x - w / 2, y - h / 2, w, h, { a, ...o }); line([[-w / 2, -h / 2], [0, h * 0.1], [w / 2, -h / 2]].map(t), { w: 2.8 }); };
  const pen = (x, y, len, a) => { const t = at(x, y, a), h = 5.5; poly([[0, 0], [14, -h], [len, -h], [len, h], [14, h]].map(t), { fill: "pen" }); line([[len - 16, -h], [len - 16, h]].map(t), { w: 2.6 }); };
  const crate = (x, y, w, h, a = 0, fill = "deep") => { const t = box(x, y, w, h, { fill, a }); line([[-w / 2, -h / 2 + 11], [w / 2, -h / 2 + 11]].map(t), { w: 2.6 }); return t; };
  const speed = (x, y, n = 3) => { for (let i = 0; i < n; i++) line([[x - 4 * i - (i % 2 ? 14 : 0), y + i * 22], [x + 26 - 4 * i, y + i * 22]], { w: 2.8 }); };
  const drop = (x, y) => put(`M${f(x)} ${f(y)}q-6 9 0 12q6 -3 0 -12Z`, { fill: "paper", w: 2.4 });
  return { out, room: box4, r, at, put, poly, line, bend, oval, box, limb, shoe, hand, clerk, envelope, pen, crate, speed, drop };
}

/* A step for the run: the same legs, once stretched and once crossed. */
const stride = (x, k = 0) => k ? [[[x - 4, 240], [x - 22, G - 22], 1, 40], [[x + 34, 230], [x + 12, G - 7], 1, 0]] : [[[x - 26, 246], [x - 60, G - 34], 1, 62], [[x + 40, 226], [x + 46, G - 9], 1, -12]];

const ART = {
  run(d) { d.speed(52, 92); d.clerk({ x: 172, y: 206, a: 9, look: [7, 0], legs: stride(168), back: [[-1, [98, 176], [92, 142]]], arms: [[1, [246, 176], [262, 132], () => d.envelope(286, 122, 74, -9)]] }); },
  stack(d) {
    const t = [[118, 196, 108, 32, 0], [126, 165, 92, 30, 1], [112, 128, 116, 36, -2], [134, 97, 72, 30, 3], [122, 62, 92, 34, -4]];
    d.clerk({ x: 108, y: 212, a: -5, look: [-6, 0], mouth: "grit", brow: 1, legs: [[[78, 246], [70, G - 7], -1, 0], [[136, 244], [130, G - 7], 1, 0]], back: [[1, [160, 238], [210, 236]]] });
    t.forEach(([x, y, w, h, a], i) => { const q = d.box(x + 28, y, w, h, { a, fill: i % 2 ? "paper" : "deep" }); if (i % 2) d.line([[-w / 2, -h / 2], [0, 2], [w / 2, -h / 2]].map(q), { w: 2.6 }); else d.line([[-w / 2 + 10, 0], [w / 2 - 22, 0]].map(q), { w: 2.6 }); });
    d.limb([70, 164], [84, 236], [142, 236]); d.hand([144, 234]); d.drop(44, 92); d.drop(30, 118);
    d.oval(250, 38, 17, 17, {}); d.line([[250, 38], [250, 28]], { w: 2.8 }); d.line([[250, 38], [258, 41]], { w: 2.8 });
  },
  pen(d) { d.clerk({ x: 132, look: [5, 0], back: [[-1, [62, 196], [86, 214]]], arms: [[1, [214, 196], [226, 146], () => { const t = d.box(212, 84, 96, 120, { a: 6, fill: "deep" }); d.poly([[-40, -46], [40, -46], [40, 52], [-40, 52]].map(t), {}); d.poly([[-14, -66], [14, -66], [17, -50], [-17, -50]].map(t), { fill: "tint" }); [-26, -10, 6].forEach((y, i) => d.line([[-28, y], [i === 2 ? 6 : 28, y]].map(t), { w: 2.4, o: 0.3 })); d.line([[-28, 36], [30, 36]].map(t), { w: 2.8 }); d.line([[-27, 24], [-19, 32]].map(t), { w: 2.8 }); d.line([[-19, 24], [-27, 32]].map(t), { w: 2.8 }); }]] }); d.pen(268, 116, 74, -52); },
  night(d) {
    d.box(222, 22, 96, 92, { fill: "night" }); d.line([[270, 22], [270, 114]], { stroke: "snow", w: 3 }); d.put("M296 44a15 15 0 1 0 12 24a17 17 0 0 1 -12 -24Z", { fill: "snow", stroke: "none" }); d.oval(242, 52, 1.8, 1.8, { fill: "snow", stroke: "none" }); d.oval(252, 88, 1.8, 1.8, { fill: "snow", stroke: "none" });
    d.clerk({ x: 128, y: 196, look: [7, 3], legs: [[[110, 240], [112, G - 7], -1, 0], [[146, 240], [148, G - 7], 1, 0]], back: [[1, [184, 176], [204, 178]]] });
    d.poly([[52, 196], [318, 196], [318, 210], [52, 210]], { fill: "deep" }); [[70, 210], [300, 210]].forEach(([x, y]) => d.line([[x, y], [x, G]], {}));
    d.poly([[214, 142], [276, 142], [284, 194], [206, 194]], {}); d.line([[196, 195], [292, 195]], { w: 5 }); d.oval(245, 168, 5, 5, { fill: "pen", stroke: "none" });
    d.limb([86, 142], [58, 160], [84, 180]); d.bend([[64, 170], [54, 172], [54, 184], [65, 186]], { w: 3 }); d.poly([[64, 164], [92, 164], [89, 194], [67, 194]], { fill: "tint" }); d.hand([88, 180]); d.bend([[72, 156], [68, 148], [75, 140], [71, 132]], { w: 2.6 }); d.bend([[84, 156], [80, 148], [87, 140], [83, 132]], { w: 2.6 });
  },
  server(d) {
    d.poly([[150, 124], [278, 124], [278, G], [150, G]], {}); [142, 178, 214].forEach((y) => { d.poly([[162, y], [266, y], [266, y + 26], [162, y + 26]], { fill: "tint" }); d.line([[172, y + 13], [214, y + 13]], { w: 2.8 }); [236, 248].forEach((x) => d.oval(x, y + 13, 2.6, 2.6, { fill: "ink", stroke: "none" })); });
    d.oval(256, 155, 3.4, 3.4, { fill: "pen", stroke: "none" });
    d.clerk({ x: 214, y: 122, w: 80, h: 100, look: [-5, 1], sit: true, legs: [[[176, 126], [176, 166], -1, 6], [[214, 132], [210, 170], -1, -8]], back: [[1, [282, 92], [264, 118]]], arms: [[-1, [146, 82], [120, 62], () => { d.oval(116, 78, 13, 13, { fill: "none" }); d.line([[112, 90], [104, 128]], { w: 4.4 }); d.line([[106, 118], [95, 116]], { w: 4.4 }); d.line([[104, 128], [92, 126]], { w: 4.4 }); }]] });
  },
  move(d) {
    d.clerk({ x: 92, y: 210, a: 10, look: [7, 0], legs: [[[52, 248], [34, G - 12], 1, 34], [[116, 240], [112, G - 7], 1, 0]], back: [[1, [150, 176], [166, 150]]] });
    d.line([[166, 96], [186, 254], [262, 254]], { w: 4.4 }); d.oval(192, 264, 13, 13, { fill: "deep" }); d.oval(192, 264, 3, 3, { fill: "ink", stroke: "none" });
    d.crate(184, 196, 108, 54, 0); d.crate(196, 146, 84, 48, -2, "paper"); d.crate(204, 104, 62, 40, 4, "tint"); d.line([[206, 236], [232, 236]], { w: 2.8 });
    d.line([[166, 96], [148, 92]], { w: 4.4 }); d.limb([50, 164], [62, 206], [128, 178]); d.line([[128, 178], [172, 162]], { w: 3.4 }); d.hand([172, 162]); d.drop(26, 96);
  },
  mail(d) { d.speed(30, 118, 3); d.clerk({ x: 176, y: 204, w: 148, h: 98, a: 7, kind: "envelope", look: [9, 0], legs: stride(170), back: [[-1, [78, 178], [76, 142]]], arms: [[1, [278, 178], [292, 138]]] }); const t = d.at(228, 134, 7); d.poly([[-13, -15], [13, -15], [13, 15], [-13, 15]].map(t), { fill: "deep", w: 2.8 }); },
  calendar(d) {
    d.clerk({ x: 156, w: 112, h: 116, kind: "calendar", look: [6, 0], back: [[-1, [68, 184], [80, 208]]], arms: [[1, [240, 176], [262, 134]]] });
    [0, 1, 2, 3].forEach((i) => [0, 1].forEach((j) => { const x = 116 + i * 24, y = 176 + j * 20; if (i === 2 && !j) d.oval(x + 5, y + 5, 7, 7, { fill: "pen", stroke: "none" }); else d.oval(x + 5, y + 5, 2.8, 2.8, { fill: "ink", stroke: "none", o: 0.3 }); }));
    d.oval(276, 100, 31, 31, {}); d.line([[276, 100], [276, 82]], { w: 3 }); d.line([[276, 100], [290, 106]], { w: 3 }); d.oval(254, 70, 11, 9, { fill: "deep" }); d.oval(298, 70, 11, 9, { fill: "deep" }); d.bend([[318, 78], [326, 88], [326, 100]], { w: 2.8 }); d.bend([[330, 68], [342, 84], [342, 104]], { w: 2.8 });
  },
  tasks(d) {
    const t = d.clerk({ x: 170, w: 104, h: 136, kind: "clipboard", look: [-2, -2], back: [[-1, [82, 176], [92, 208]]], arms: [[1, [272, 214], [230, 176]]] });
    [6, 26, 46].forEach((y, i) => { const [x, yy] = t([-28, y]); d.oval(x, yy, 6, 6, { w: 2.6, fill: i < 2 ? "ink" : "paper" }); if (i < 2) d.line([[x - 3, yy], [x - 0.6, yy + 2.6], [x + 3.4, yy - 2.6]], { stroke: "paper", w: 2 }); d.line([[-14, y], [i === 1 ? 14 : 24, y]].map(t), { w: 2.4, o: 0.3 }); });
    d.pen(212, 184, 72, -24); d.hand([238, 172]);
  },
  notes(d) {
    d.poly([[112, 250], [262, 250], [262, G], [112, G]], { fill: "deep" }); d.poly([[126, 224], [250, 224], [250, 250], [126, 250]], {}); d.poly([[118, 200], [244, 200], [244, 224], [118, 224]], { fill: "tint" }); d.line([[134, 263], [190, 263]], { w: 2.6 }); d.line([[140, 212], [176, 212]], { w: 2.6 });
    d.clerk({ x: 186, y: 200, w: 86, h: 104, kind: "pad", look: [-6, 5], sit: true, marks: false, legs: [[[120, 196], [104, 246], -1, 0], [[164, 226], [96, 218], -1, -26]], back: [[1, [258, 168], [226, 178]]], arms: [] });
    d.limb([146, 146], [122, 142], [108, 160]);
    d.poly([[104, 146], [134, 156], [134, 194], [104, 184]], { fill: "deep" }); d.poly([[134, 156], [164, 146], [164, 184], [134, 194]], { fill: "deep" }); d.line([[112, 158], [126, 163]], { w: 2.4 }); d.line([[142, 163], [156, 158]], { w: 2.4 }); d.hand([106, 172]); d.hand([164, 170]);
  },
  databases(d) {
    d.clerk({ x: 196, y: 130, w: 82, h: 92, look: [6, 0], sit: true, legs: [], marks: false, back: [[1, [264, 84], [272, 56], () => { d.box(244, 18, 66, 42, { a: 7, fill: "paper" }); d.line([[256, 34], [292, 38]], { w: 2.4 }); d.oval(262, 46, 3, 3, { fill: "pen", stroke: "none" }); }]], arms: [[-1, [126, 88], [142, 122]]] });
    d.poly([[112, 122], [280, 122], [292, 136], [100, 136]], { fill: "deep" }); d.poly([[92, 136], [300, 136], [300, 176], [92, 176]], {});
    d.poly([[112, 176], [280, 176], [280, 224], [112, 224]], { fill: "tint" }); d.poly([[112, 224], [280, 224], [280, G], [112, G]], { fill: "tint" });
    [156, 200, 250].forEach((y) => { d.poly([[176, y - 10], [216, y - 10], [216, y + 4], [176, y + 4]], { w: 2.6 }); d.line([[188, y + 11], [204, y + 11]], { w: 4 }); });
  },
  drive(d) { d.clerk({ x: 172, w: 132, h: 110, kind: "folder", look: [0, 0], back: [], arms: [[-1, [84, 198], [116, 206]], [1, [264, 166], [272, 118], () => d.clerkSmall(284, 92, 14)]] }); },
  people(d) {
    d.clerk({ x: 92, look: [7, 0], back: [[1, [160, 190], [180, 162]]], arms: [[-1, [28, 186], [40, 206]]] });
    d.clerk({ x: 270, y: 206, w: 116, h: 82, kind: "card", fill: "tint", look: [-22, 6], marks: false, mouth: "smile", legs: [[[250, 244], [250, G - 7], -1, 0], [[290, 244], [292, G - 7], 1, 0]], back: [[1, [350, 190], [336, 214]]], arms: [[-1, [200, 186], [184, 162]]] });
    d.oval(302, 156, 11, 11, { fill: "deep", w: 2.8 }); d.bend([[282, 184], [290, 172], [302, 169], [314, 172], [320, 184]], { w: 2.8 });
  },
  call(d) {
    const h = [226, 118];
    d.clerk({ x: 150, look: [-5, 0], mouth: "o", back: [[-1, [74, 186], [98, 200]]], arms: [[1, [246, 172], h, () => { d.put("M206 92C196 84 200 72 212 72C238 74 252 104 246 142C244 154 230 156 226 146C230 128 224 104 206 92Z", { fill: "deep" }); d.bend([[240, 152], [252, 164], [240, 172], [256, 182], [244, 192], [262, 202], [254, 214], [276, 218], [290, 232]], { w: 3 }); }]] });
    d.poly([[270, 236], [328, 236], [338, G], [260, G]], { fill: "deep" }); d.oval(299, 257, 11, 10, {}); d.line([[266, 234], [332, 234]], { w: 6 });
    d.put("M42 40Q42 24 58 24H112Q128 24 128 40V56Q128 72 112 72H84L70 86V72H58Q42 72 42 56Z", { fill: "paper" }); [66, 85, 104].forEach((x) => d.oval(x, 48, 3, 3, { fill: "ink", stroke: "none" }));
  },
  phone(d) {
    const t = d.clerk({ x: 168, w: 86, h: 150, kind: "phone", look: [0, 0], back: [[-1, [82, 176], [88, 206]]], arms: [[1, [252, 176], [264, 106]]] });
    d.poly([[-30, 14], [30, 14], [30, 34], [-30, 34]].map(t), { fill: "tint", w: 2.6 }); d.poly([[-30, 42], [30, 42], [30, 62], [-30, 62]].map(t), { fill: "tint", w: 2.6 }); d.oval(...t([20, 24]), 4, 4, { fill: "pen", stroke: "none" });
    d.poly([[249, 124], [272, 128], [264, 168], [242, 163]], { fill: "deep" }); d.box(240, 131, 34, 30, { a: 11 }); d.line([[257, 146], [257, 138]], { w: 2.8 }); d.line([[257, 146], [264, 148]], { w: 2.8 }); d.bend([[284, 92], [296, 80], [294, 62]], { w: 2.8 }); d.bend([[294, 108], [314, 92], [313, 62]], { w: 2.8 });
  },
  plug(d) {
    d.clerk({ x: 96, a: 4, look: [7, 0], back: [[-1, [34, 176], [44, 206]]], arms: [[1, [156, 186], [172, 142], () => { d.bend([[164, 144], [140, 214], [64, 240], [22, 262], [4, 268]], { w: 4.2 }); d.poly([[164, 126], [196, 122], [200, 152], [168, 158]], { fill: "deep" }); d.line([[198, 130], [216, 128]], { w: 4.4 }); d.line([[200, 145], [218, 143]], { w: 4.4 }); }]] });
    d.clerk({ x: 288, a: -4, w: 92, look: [-7, 0], fill: "tint", marks: false, back: [], arms: [[-1, [240, 198], [246, 172]], [1, [350, 180], [342, 208]]] });
    d.oval(272, 188, 21, 21, {}); d.oval(265, 188, 2.6, 2.6, { fill: "ink", stroke: "none" }); d.oval(279, 188, 2.6, 2.6, { fill: "ink", stroke: "none" });
  },
  scale(d) {
    d.line([[180, 74], [180, 262]], { w: 5 }); d.poly([[140, 262], [220, 262], [228, G], [132, G]], { fill: "deep" }); d.oval(180, 68, 8, 8, { fill: "pen" });
    d.line([[70, 92], [290, 60]], { w: 5 }); [[70, 92], [290, 60]].forEach(([x, y], i) => { d.line([[x, y], [x - 46, y + 112]], { w: 2.6 }); d.line([[x, y], [x + 46, y + 112]], { w: 2.6 }); d.clerk({ x, y: y + 112, w: 56, h: 70, look: [i ? -4 : 4, 0], sit: true, marks: false, fill: i ? "tint" : "paper", mouth: i ? "flat" : "smile", legs: [] }); d.put(`M${x - 52} ${y + 112}Q${x} ${y + 142} ${x + 52} ${y + 112}Z`, { fill: "deep" }); });
  },
  look(d) {
    d.clerk({ x: 116, look: [8, 4], mouth: "o", back: [[-1, [40, 190], [66, 212]]], arms: [[1, [196, 214], [214, 176], () => { d.line([[214, 178], [232, 148]], { w: 8 }); d.oval(254, 112, 40, 40, { fill: "tint" }); d.line([[238, 102], [270, 102]], { w: 3.4 }); d.line([[238, 116], [262, 116]], { w: 3.4 }); d.bend([[226, 96], [234, 84], [246, 79]], { w: 2.8 }); }]] });
  },
  pockets(d) {
    const t = d.clerk({ x: 176, w: 100, h: 126, look: [0, 0], mouth: "smile", marks: false, back: [], arms: [] });
    d.line([[-32, 8], [32, 8]].map(t), { w: 2.4, o: 0.3 }); d.line([[-32, 24], [32, 24]].map(t), { w: 2.4, o: 0.3 });
    [[-1, 96], [1, 256]].forEach(([s, x]) => { d.poly([t([s * 48, 34]), [x - s * 6, 190], [x + s * 6, 214], t([s * 48, 52])], { fill: "deep" }); d.limb(t([s * 49, -4]), [x - s * 18 + s * 46, 170], [x + s * 6, 202]); d.hand([x + s * 6, 202]); });
    d.bend([[266, 112], [276, 102], [288, 106], [292, 96]], { w: 2.8 }); d.oval(294, 88, 6, 4, { w: 2.4 }); d.line([[290, 84], [284, 76]], { w: 2.4 }); d.line([[298, 84], [300, 74]], { w: 2.4 });
  },
  safe(d) {
    d.poly([[118, 86], [276, 86], [276, 262], [118, 262]], { fill: "tint" }); d.poly([[132, 100], [262, 100], [262, 248], [132, 248]], { fill: "night" }); [[132, 262], [262, 262]].forEach(([x, y]) => d.line([[x, y], [x, G]], { w: 9 }));
    d.clerk({ x: 200, y: 248, w: 80, h: 104, look: [6, 0], sit: true, legs: [], marks: true, arms: [[-1, [136, 214], [126, 184]]] });
    d.poly([[276, 86], [336, 104], [336, 272], [276, 262]], { fill: "deep" }); d.oval(308, 178, 17, 19, {}); d.line([[308, 164], [308, 192]], { w: 3 }); d.line([[296, 178], [320, 178]], { w: 3 }); d.oval(308, 178, 4, 4, { fill: "pen", stroke: "none" });
  },
  keys(d) {
    [[36, 196, "tint"], [142, 182, "paper"], [248, 206, "tint"]].forEach(([x, y, c], i) => { d.poly([[x - 6, G], [x, y + 8], [x + 82, y + 8], [x + 88, G]], { fill: "deep" }); d.poly([[x + 4, y], [x + 78, y], [x + 84, y + 48], [x - 2, y + 48]], { fill: c }); if (i === 0) d.line([[x + 32, y + 16], [x + 24, y + 26], [x + 32, y + 36]], { w: 3 }); if (i === 2) d.line([[x + 48, y + 16], [x + 56, y + 26], [x + 48, y + 36]], { w: 3 }); if (i === 1) { d.line([[x + 32, y + 12], [x + 32, y + 36]], { w: 3 }); d.line([[x + 50, y + 12], [x + 34, y + 25], [x + 51, y + 36]], { w: 3 }); } });
    d.clerk({ x: 188, y: 132, w: 74, h: 92, a: 8, look: [6, 0], mouth: "smile", legs: [[[152, 146], [138, 126], 1, 50], [[212, 160], [196, 176], 1, 6]], back: [[-1, [124, 82], [114, 60]]], arms: [[1, [254, 90], [264, 62]]] });
  },
  tube(d) {
    d.poly([[14, 46], [70, 46], [70, 120], [180, 120], [180, 176], [14, 176]], { fill: "tint" }); d.poly([[174, 110], [196, 110], [196, 186], [174, 186]], { fill: "deep" }); [[14, 78], [14, 92]].forEach(([x, y]) => d.line([[x, y], [70, y]], { w: 2.8 }));
    d.clerk({ x: 268, y: 182, w: 116, h: 70, a: 3, kind: "envelope", look: [16, 0], mouth: "o", legs: [], sit: true, back: [[1, [336, 176], [348, 200]]], arms: [[1, [340, 142], [346, 110]]] });
    d.line([[212, 96], [230, 90]], { w: 2.8 }); d.line([[212, 200], [232, 208]], { w: 2.8 }); d.line([[222, 218], [244, 230]], { w: 2.8 }); d.line([[34, 176], [34, G]], { w: 5 }); d.line([[52, 176], [52, G]], { w: 5 });
  },
  build(d) {
    d.poly([[214, 120], [334, 114], [336, 176], [216, 182]], {}); d.line([[270, 182], [270, G]], { w: 6 }); d.line([[280, 180], [280, G]], { w: 6 }); for (let i = 0; i < 5; i++) d.poly([[218 + i * 24, 180 - i], [232 + i * 24, 179 - i], [246 + i * 22, 117 - i * 0.6], [232 + i * 22, 118 - i * 0.6]], { fill: "deep", w: 2.4 });
    const t = d.clerk({ x: 118, look: [7, 0], back: [[-1, [44, 188], [58, 210]]], arms: [[1, [192, 196], [186, 148], () => { d.line([[186, 150], [202, 100]], { w: 5.4 }); d.poly([[184, 88], [222, 98], [217, 114], [180, 104]], { fill: "ink" }); }]] });
    d.put(`M${t([-50, -52]).map(f).join(" ")}C${t([-40, -92]).map(f).join(" ")} ${t([40, -92]).map(f).join(" ")} ${t([50, -52]).map(f).join(" ")}Z`, { fill: "deep" }); d.line([[-60, -51], [60, -51]].map(t), { w: 5 });
  },
  megaphone(d) {
    d.crate(66, 236, 128, 41); d.clerk({ x: 128, y: 182, h: 104, look: [7, -2], mouth: "o", legs: [[[108, 208], [112, 229], -1, 0], [[148, 208], [146, 229], 1, 0]], back: [[-1, [58, 160], [62, 128]]], arms: [[1, [186, 156], [200, 122], () => { d.poly([[196, 104], [206, 102], [262, 66], [270, 150], [210, 126], [200, 126]], { fill: "tint" }); d.line([[206, 103], [210, 126]], { w: 2.8 }); }]] });
    d.line([[284, 84], [306, 72]], { w: 3 }); d.line([[288, 108], [316, 108]], { w: 3 }); d.line([[284, 132], [306, 144]], { w: 3 });
  },
  crumple(d) {
    d.poly([[118, 160], [138, 118], [182, 100], [226, 112], [252, 150], [240, 200], [198, 226], [148, 214], [120, 188]], { j: 5 }); [[[138, 118], [166, 142], [120, 188]], [[182, 100], [190, 128], [226, 112]], [[252, 150], [218, 176], [240, 200]], [[166, 208], [196, 196], [198, 226]]].forEach((p) => d.line(p, { w: 2.6 }));
    [176, 200].forEach((x) => { d.line([[x - 5, 150], [x + 5, 160]], { w: 3 }); d.line([[x + 5, 150], [x - 5, 160]], { w: 3 }); }); d.bend([[180, 180], [188, 174], [197, 180]], { w: 2.8 });
    d.limb([164, 218], [160, 244], [158, G - 7], 3.8); d.shoe([158, G - 7], -1); d.limb([206, 220], [212, 246], [212, G - 7], 3.8); d.shoe([212, G - 7], 1); d.limb([120, 176], [84, 190], [88, 216]); d.hand([88, 216]); d.limb([246, 180], [284, 192], [280, 218]); d.hand([280, 218]);
    d.poly([[276, 244], [300, 232], [322, 246], [316, G], [284, G]], { fill: "deep", j: 4 }); d.line([[290, 252], [308, 262]], { w: 2.4 });
  },
  ask(d) { d.clerk({ x: 164, look: [4, -4], mouth: "flat", brow: -1, back: [[-1, [84, 188], [96, 210]]], arms: [[1, [264, 136], [212, 98]]] }); d.bend([[262, 62], [268, 38], [292, 34], [306, 50], [298, 70], [284, 80], [283, 96]], { w: 7, stroke: "pen" }); d.oval(283, 114, 5, 5, { fill: "pen", stroke: "none" }); },
  wait(d) { d.clerk({ x: 170, look: [0, 0], arms: [[-1, [92, 176], [112, 196]], [1, [258, 176], [262, 128]]] }); d.pen(250, 146, 78, -66); d.hand([262, 128]); },
};

/** All drawings have the same scale: `--w` is the width in drawing units, the stylesheet says how big a unit is. */
const svg = (d, [x0, y0, x1] = [Math.floor(d.room[0] - 2), Math.floor(d.room[1] - 2), Math.ceil(d.room[2] + 2)]) => `<svg class="ink" style="--w:${x1 - x0}" viewBox="${x0} ${y0} ${x1 - x0} ${G + 3 - y0}" aria-hidden="true">${d.out.join("")}</svg>`;

/** Three of them in one row, for the edge of the first page: once waiting, once on the way (two steps). */
function crew(kind) {
  const d = sheetOfPaper(`crew-${kind}`), go = kind !== "wait", k = kind === "b" ? 1 : 0;
  const at = [[84, "sheet"], [250, "envelope"], [416, "calendar"]];
  at.forEach(([x, body], i) => {
    const size = body === "envelope" ? { w: 124, h: 82, y: 206 } : body === "calendar" ? { w: 92, h: 98, y: 208 } : { w: 82, h: 104, y: 208 };
    d.clerk({ x, ...size, a: go ? 9 : [-2, 0, 3][i], kind: body, look: [go ? 8 : [7, 7, 5][i], 0], mouth: go ? "smile" : ["smile", "flat", "smile"][i], legs: go ? stride(x, (i + k) % 2) : undefined, back: go ? [[-1, [x - 66, 178], [x - 70, 146]]] : [], arms: go ? [[1, [x + 72, 176], [x + 78, 138]]] : [[-1, [x - size.w / 2 - 22, 190], [x - size.w / 2 - 2, 208]], [1, [x + size.w / 2 + 22, 190], [x + size.w / 2 + 2, 208]]] });
  });
  return svg(d, [6, 88, 504]);
}

/** One drawing. Decoration only: whatever it shows is also said in words next to it. */
export function art(name) {
  if (name.startsWith("crew-")) return crew(name.slice(5));
  const d = sheetOfPaper(name);
  d.clerkSmall = (x, y, a) => { const t = d.at(x, y, a); d.poly([[-22, -28], [12, -28], [22, -18], [22, 28], [-22, 28]].map(t), {}); d.line([[-10, -4], [10, -4]].map(t), { w: 2.4, o: 0.3 }); d.line([[-10, 8], [10, 8]].map(t), { w: 2.4, o: 0.3 }); };
  ART[name](d);
  return svg(d);
}
export const NAMES = Object.keys(ART);
