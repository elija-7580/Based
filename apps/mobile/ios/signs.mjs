// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeichen und Figuren von Based für SwiftUI (Elijá, 25.12.2026: „das design trotz swift ui mit schönen elementen doch
// beibehältst“ und „diese Maskottchen“). Gezeichnet wird nichts neu: Die Zeichen kommen aus apps/web/src/icons.tsx, die
// Namen aus systemSymbols.ts, die Figuren aus apps/web/src/screens/figures. Heraus kommen absolute Linien und Kurven, die
// App/Screens/Sign.swift und Figure.swift ohne eigenen SVG-Leser zeichnen.
//   node apps/mobile/ios/signs.mjs
// apps/web/src/mobile/nativeSigns.test.ts vergleicht die Dateien mit ihren Quellen.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (path) => new URL("../../../" + path, import.meta.url);
const read = (path) => readFileSync(at(path), "utf8");
const HEAD = "// SPDX-License-Identifier: AGPL-3.0-or-later\n// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich\n// Written by apps/mobile/ios/signs.mjs. Change the drawing at its source and run it again.\n";

/** Ein Bogen als Kurven dritten Grades (SVG 1.1, Anhang F.6). */
function arc(x1, y1, rx, ry, turn, large, sweep, x2, y2) {
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  const phi = turn * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi), dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const px = cos * dx + sin * dy, py = -sin * dx + cos * dy, grow = Math.max(1, Math.sqrt(px * px / (rx * rx) + py * py / (ry * ry)));
  rx = Math.abs(rx) * grow; ry = Math.abs(ry) * grow;
  const under = rx * rx * py * py + ry * ry * px * px, root = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - under) / under));
  const mx = root * rx * py / ry, my = -root * ry * px / rx, cx = cos * mx - sin * my + (x1 + x2) / 2, cy = sin * mx + cos * my + (y1 + y2) / 2;
  const from = Math.atan2((py - my) / ry, (px - mx) / rx), to = Math.atan2((-py - my) / ry, (-px - mx) / rx);
  let span = to - from;
  if (sweep && span < 0) span += 2 * Math.PI; else if (!sweep && span > 0) span -= 2 * Math.PI;
  const parts = Math.max(1, Math.ceil(Math.abs(span) / (Math.PI / 2) - 1e-9)), step = span / parts, k = 4 / 3 * Math.tan(step / 4);
  const place = (x, y) => [cos * rx * x - sin * ry * y + cx, sin * rx * x + cos * ry * y + cy];
  return Array.from({ length: parts }, (_, i) => {
    const a = from + i * step, b = a + step;
    return [...place(Math.cos(a) - k * Math.sin(a), Math.sin(a) + k * Math.cos(a)), ...place(Math.cos(b) + k * Math.sin(b), Math.sin(b) - k * Math.cos(b)), ...place(Math.cos(b), Math.sin(b))];
  });
}

/** Jeder Weg aus `M`, `L`, `C` und `Z` mit absoluten Zahlen. */
export function plain(d, ox = 0, oy = 0) {
  // Die beiden Schalter eines Bogens dürfen ohne Abstand an der nächsten Zahl kleben („0 00-.856“).
  const N = "([-+]?(?:\\d*\\.\\d+|\\d+)(?:e[-+]?\\d+)?)[\\s,]*", ARC = new RegExp(N + N + N + "([01])[\\s,]*([01])[\\s,]*" + N + N, "g");
  d = d.replace(/([aA])([^a-zA-Z]+)/g, (_, op, args) => op + args.replace(ARC, "$1 $2 $3 $4 $5 $6 $7 "));
  const parts = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/g), out = [];
  const say = (sign, ...n) => out.push(sign, ...n.map((v, i) => String(+(v - (i % 2 ? oy : ox)).toFixed(2))));
  let i = 0, op = "", x = 0, y = 0, sx = 0, sy = 0, last = "", hx = 0, hy = 0;
  const num = () => { const v = Number(parts[i++]); if (Number.isNaN(v)) throw new Error("Not a number in " + d); return v; };
  const curve = (...c) => { say("C", ...c); [hx, hy, x, y] = c.slice(2); };
  while (i < parts.length) {
    if (/[a-zA-Z]/.test(parts[i])) op = parts[i++]; else if (op === "M") op = "L"; else if (op === "m") op = "l";
    const rel = op === op.toLowerCase(), bx = rel ? x : 0, by = rel ? y : 0, kind = op.toUpperCase();
    if (kind === "M") { x = bx + num(); y = by + num(); sx = x; sy = y; say("M", x, y); }
    else if (kind === "L") { x = bx + num(); y = by + num(); say("L", x, y); }
    else if (kind === "H") { x = bx + num(); say("L", x, y); }
    else if (kind === "V") { y = by + num(); say("L", x, y); }
    else if (kind === "C") curve(bx + num(), by + num(), bx + num(), by + num(), bx + num(), by + num());
    else if (kind === "S") { const [cx, cy] = "CS".includes(last) ? [2 * x - hx, 2 * y - hy] : [x, y]; curve(cx, cy, bx + num(), by + num(), bx + num(), by + num()); }
    else if (kind === "Q" || kind === "T") {
      const [qx, qy] = kind === "Q" ? [bx + num(), by + num()] : "QT".includes(last) ? [2 * x - hx, 2 * y - hy] : [x, y], nx = bx + num(), ny = by + num();
      say("C", x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), nx + 2 / 3 * (qx - nx), ny + 2 / 3 * (qy - ny), nx, ny);
      [hx, hy, x, y] = [qx, qy, nx, ny];
    } else if (kind === "A") {
      const [rx, ry, turn, large, sweep] = [num(), num(), num(), num(), num()], nx = bx + num(), ny = by + num();
      for (const c of arc(x, y, rx, ry, turn, large, sweep, nx, ny)) say("C", ...c);
      x = nx; y = ny;
    } else if (kind === "Z") { out.push("Z"); x = sx; y = sy; } else throw new Error("Unknown step " + op);
    last = kind;
  }
  return out.join(" ");
}

// Namen, die nicht aus systemSymbols.ts kommen: dort steht zu einem Zeichen nur ein Name, die App nennt manches anders.
const MORE = { "tray": "inbox", "pencil": "edit", "doc.on.doc": "duplicate", "chevron.down": "chevron", "chevron.up": "up", "chevron.right": "right", "chevron.backward": "back", "chevron.forward": "forward",
  "arrow.clockwise": "sync", "list.bullet": "bullets", "clock": "history", "list.bullet.clipboard": "paste", "stop.fill": "stop", "square.and.arrow.down": "download" };
/** Das eine Zeichen, das am Desktop ein Wort ist: „View options“. */
const OPTIONS = "M4 7h16M7 12h10M10 17h4";
/** Suche in dieser einen Liste. Die Lupe allein steht unten und sucht überall (Astra, 25.12.2026). */
const FIND_HERE = "M4 6h16M4 12h5M4 18h5M15.5 10a4.25 4.25 0 1 0 0 8.5 4.25 4.25 0 0 0 0-8.5zM21 20l-2.5-2.5";
/** Eine Zeile darunter, eine Spalte rechts daneben: die Zelle, in der man steht, und ein Plus an der Seite. */
const ROW_BELOW = "M4 4h16v7H4zM12 15v6M9 18h6", COLUMN_RIGHT = "M4 4h7v16H4zM15 12h6M18 9v6";
/** Eine Seite dazu: das Blatt mit einem Plus an der freien Ecke. */
const PAGE_PLUS = "M12 20.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5h7l4 4V12M14 3.5V8h4M18 15v6M15 18h6";
/** Werkzeuge der Whiteboards: Ihre Zeichen stehen beim Editor (packages/editor/src/blocks/icons.tsx). */
const BOARD = { "cursorarrow": "Select", "hand.draw": "Hand", "pencil.tip": "Pen", "highlighter": "Highlighter", "eraser": "Eraser", "lasso": "Lasso", "character.textbox": "Text", "note": "Note", "square.on.circle": "Shape",
  "arrow.up.right": "Connector", "rectangle.dashed": "Frame", "arrow.uturn.left": "Undo", "arrow.uturn.right": "Redo" };
/** Gefüllt, wo man gerade ist: dieselbe Auswahl und derselbe Ausschnitt wie in der Leiste (phone/PhoneBar.tsx). */
const CUTS = { "house": "homeDoor", "checkmark.circle": "tasksCheck", "calendar": "calendarRule", "envelope": "mailFlap" };

export function signs() {
  const icons = Object.fromEntries([...read("apps/web/src/icons.tsx").matchAll(/^ {2}(\w+): "(M[^"]+)",/gm)].map(([, name, d]) => [name, d]));
  const names = Object.fromEntries([...read("apps/web/src/mobile/systemSymbols.ts").split("const VERB")[0].matchAll(/(\w+): "([a-z0-9.]+)"/g)].reverse().map(([, name, symbol]) => [symbol, name]));
  const all = { ...names, ...MORE };
  const drawn = Object.fromEntries([...read("packages/editor/src/blocks/icons.tsx").matchAll(/^ {2}(board\w+|moveDown): "(M[^"]+)",/gm)].map(([, name, d]) => [name, d]));
  const board = [...Object.entries(BOARD).map(([symbol, name]) => [symbol, drawn["board" + name]]), ["arrow.down", drawn.moveDown], ["doc.badge.plus", PAGE_PLUS]];
  const lines = [...board, ...Object.entries(all).filter(([, name]) => icons[name]).map(([symbol, name]) => [symbol, icons[name]]), ["line.3.horizontal.decrease", OPTIONS], ["text.magnifyingglass", FIND_HERE],
    ["table.row.below", ROW_BELOW], ["table.column.right", COLUMN_RIGHT]].sort(([a], [b]) => a < b ? -1 : 1);
  return HEAD + `
/// The signs of Based by the name iOS has for them: 24 by 24, drawn with a round line of 2 (apps/web/src/icons.tsx).
enum SignPaths {
    static let lines: [String: String] = [
${lines.map(([symbol, d]) => `        "${symbol}": "${plain(d)}"`).join(",\n")}
    ]
    /// What stays open inside a filled sign.
    static let cuts: [String: String] = [
${Object.entries(CUTS).map(([symbol, name]) => `        "${symbol}": "${plain(icons[name])}"`).join(",\n")}
    ]
}
`;
}

const FIGURES = ["build", "calendar", "call", "crew-wait", "move", "notes", "plug", "run", "safe", "tasks", "wait"];
export function figures() {
  const drawn = FIGURES.map((name) => {
    const svg = read(`apps/web/src/screens/figures/${name}.svg`), [ox, oy, w, h] = /viewBox="([^"]+)"/.exec(svg)[1].split(" ").map(Number);
    // Ohne eigene Angabe gilt der Strich der ganzen Zeichnung: Die kleinen Figuren haben einen kräftigeren.
    const line = /<svg[^>]*\sstroke-width="([^"]+)"/.exec(svg)[1];
    const inks = [...svg.matchAll(/<path([^>]*?)\/?>/g)].map(([, all]) => {
      const value = (key) => new RegExp(`(?:^|\\s)${key}="([^"]*)"`).exec(all)?.[1], hex = (v) => v && v !== "none" ? "0x" + v.slice(1).toUpperCase() : "nil";
      if (/transform|-opacity|dash/.test(all)) throw new Error(name + " uses something Figure.swift can't draw: " + all);
      return `            Ink("${plain(value("d"), ox, oy)}", fill: ${hex(value("fill"))}, line: ${hex(value("stroke"))}, width: ${value("stroke-width") ?? line}${value("opacity") ? `, faint: ${value("opacity")}` : ""})`;
    });
    return `        "${name === "crew-wait" ? "crew" : name}": Drawing(width: ${w}, height: ${h}, inks: [\n${inks.join(",\n")}\n        ])`;
  });
  return HEAD + `
/// The figures of the website and of the first start (apps/web/src/screens/figures), all in the same scale.
enum FigurePaths {
    struct Ink {
        let path: String; let fill: UInt32?; let line: UInt32?; let width: Double; let faint: Double
        init(_ path: String, fill: UInt32?, line: UInt32?, width: Double, faint: Double = 1) { self.path = path; self.fill = fill; self.line = line; self.width = width; self.faint = faint }
    }
    struct Drawing { let width: Double; let height: Double; let inks: [Ink] }
    static let all: [String: Drawing] = [
${drawn.join(",\n")}
    ]
}
`;
}

/** Handschrift und durchgestrichenes Wort des Einstiegs, dazu das Zeichen, das einmal hereinläuft (components/logoTimeline.ts). */
const PENS = ["this-device", "a-beta", "no-small-print", "strike"];
export function start() {
  const pens = PENS.map((name) => {
    const svg = read(`apps/web/src/screens/figures/${name}.svg`), [ox, oy, w, h] = /viewBox="([^"]+)"/.exec(svg)[1].split(" ").map(Number), ways = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)];
    if (ways.length !== 1) throw new Error(name + " is more than one stroke");
    return `        "${name}": Pen(width: ${w}, height: ${h}, line: ${/stroke-width="([^"]+)"/.exec(svg)[1]}, filled: ${/fill="#/.test(svg)}, path: "${plain(ways[0][1], ox, oy)}")`;
  });
  const logo = read("apps/web/src/components/logoTimeline.ts"), pick = (from, what) => what.exec(logo.slice(logo.indexOf(from)))[1];
  const leg = (name) => {
    const [x, y, turn, scale] = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\) scale\(([-\d.]+)\)/.exec(pick(name + ": {", /shoe: "([^"]+)"/)).slice(1).map(Number), hip = pick(name + ": {", /hip: \[([^\]]+)\]/).split(",").map(Number);
    return `Leg(path: "${plain(pick(name + ": {", /d: "([^"]+)"/))}", shoe: (x: ${x}, y: ${y}, turn: ${turn}, scale: ${scale}), hip: (x: ${hip[0]}, y: ${hip[1]}))`;
  };
  const walk = (key) => pick("export const WALK", new RegExp(`${key}: (-?[\\d.]+)`));
  return HEAD + `
/// The words written by hand in the first start, and the B that walks in once (apps/web/src/screens/figures, logoTimeline.ts).
enum StartPaths {
    struct Pen { let width: Double; let height: Double; let line: Double; let filled: Bool; let path: String }
    struct Leg { let path: String; let shoe: (x: Double, y: Double, turn: Double, scale: Double); let hip: (x: Double, y: Double) }
    static let ink: UInt32 = 0x${/stroke="#(\w{6})"/.exec(read("apps/web/src/screens/figures/strike.svg"))[1]}
    static let pens: [String: Pen] = [
${pens.join(",\n")}
    ]
    /// The B in a square of 100.
    static let body = "${plain(pick("export const MARK", /body: "([^"]+)"/))}"
    static let shoe = "${plain(pick("export const MARK", /\n {2}shoe: "([^"]+)"/))}"
    static let back = ${leg("back")}
    static let front = ${leg("front")}
    static let legWidth = ${pick("export const MARK", /legWidth: ([\d.]+)/)}, shoeEdge = ${pick("export const MARK", /shoeEdge: ([\d.]+)/)}
    /// Milliseconds, whole steps, the width of one, and how far the legs swing.
    static let walk = (duration: ${walk("duration")}.0, steps: ${walk("steps")}.0, stride: ${walk("stride")}.0, fade: ${walk("fade")}.0, back: ${walk("swingBack")}.0, front: ${walk("swingFront")}.0, lift: ${walk("lift")}.0)
}
`;
}

/** Logos der Anbieter, unverändert aus apps/web/src/connections/logoMarks.ts (dort Herkunft und Regeln). */
export function logos() {
  const source = read("apps/web/src/connections/logoMarks.ts"), marks = [...source.split("export const MARKS")[1].split("\n};")[0].matchAll(/^ {2}(\w+): \{ d: "([^"]+)"(?:, color: "#(\w{6})")?(, evenodd: true)? \},$/gm)];
  // Das „G“ liegt in einem Raster von 48, alle anderen in 24.
  const google = [...source.split("export const GOOGLE_G")[1].split("\n];")[0].matchAll(/color: "#(\w{6})", d: "([^"]+)"/g)]
    .map(([, color, d]) => `path: "${plain(d).replace(/-?[\d.]+/g, (n) => String(+(n / 2).toFixed(3)))}", color: 0x${color.toUpperCase()}`);
  const cloud = /export const CLOUD = "([^"]+)"/.exec(source)[1];
  return HEAD + `
/// The logos beside models and connections, 24 by 24, as surfaces. Without a colour they are black, on dark white.
enum LogoPaths {
    /// line: drawn as a line like the signs of Based. more: the other parts of a logo of several colours.
    struct Logo { let path: String; let color: UInt32?; var evenOdd = false; var line = false; var more: [Logo] = [] }
    static let all: [String: Logo] = [
${marks.map(([, name, d, color, evenodd]) => `        "${name}": Logo(path: "${plain(d)}", color: ${color ? "0x" + color.toUpperCase() : "nil"}${evenodd ? ", evenOdd: true" : ""})`).join(",\n")},
        "google": Logo(${google[0]}, more: [
            ${google.slice(1).map((x) => `Logo(${x})`).join(",\n            ")}
        ]),
        "cloud": Logo(path: "${plain(cloud)}", color: nil, line: true)
    ]
}
`;
}

export const FILES = { "apps/mobile/ios/App/Screens/LogoPaths.swift": logos, "apps/mobile/ios/App/Screens/StartPaths.swift": start, "apps/mobile/ios/App/Screens/SignPaths.swift": signs, "apps/mobile/ios/App/Screens/FigurePaths.swift": figures };
if (process.argv[1] === fileURLToPath(import.meta.url)) for (const [path, make] of Object.entries(FILES)) writeFileSync(at(path), make());
