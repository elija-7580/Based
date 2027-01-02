// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeichen und Figuren von Based für SwiftUI (Elijá, 25.12.2026: „das design trotz swift ui mit schönen elementen doch
// beibehältst“ und „diese Maskottchen“). Gezeichnet wird nichts neu: Die Zeichen kommen aus apps/web/src/icons.tsx, die
// Namen aus systemSymbols.ts, die Figuren aus apps/web/src/screens/figures. Heraus kommen absolute Linien und Kurven, die
// App/Screens/Sign.swift und Figure.swift ohne eigenen SVG-Leser zeichnen.
//   node apps/mobile/ios/signs.mjs
// Die Android-App (apps/android) bekommt dieselben Wege als Kotlin.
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

/** Was Based nicht gezeichnet hat, kommt am iPhone von iOS. Android hat diese Zeichen nicht: Hier stehen sie in derselben
 *  Linie, 24 mal 24. Wo ein Zeichen von Based dasselbe sagt, steht nur sein Name. */
const RING = "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", PAGE = "M6 3h8l4 4v14H6z", BOX = "M4 5h16v14H4z";
const ANDROID = {
  "arrow.down": "M12 5v14M6 13l6 6 6-6", "arrow.up.forward": "M7 17L17 7M9 7h8v8", "arrow.up.right.square": "M13 4h7v7M20 4l-9 9M18 14v6H4V6h6", "arrow.up.arrow.down": "M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4",
  "arrow.up.and.down.text.horizontal": "M6 4v16M3 7l3-3 3 3M3 17l3 3 3-3M13 7h8M13 12h8M13 17h8", "arrow.triangle.branch": "=branch", "at": "M16 8v5a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-4 7.5M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  "bell": "=bell", "bookmark": "M7 4h10v16l-5-4-5 4z", "button.programmable": RING, "calendar.day.timeline.left": "=calendar", "chart.bar": "M5 20v-8M12 20V4M19 20v-12", "chart.bar.xaxis": "M4 20h16M7 16v-5M12 16V5M17 16V9",
  "checkmark.circle.fill": "=tasks", "checkmark.square": "M4 4h16v16H4zM8 12l3 3 5-6", "chevron.down.circle": RING + "M8 11l4 4 4-4", "chevron.right.circle": RING + "M10.5 8l4 4-4 4", "chevron.up.chevron.down": "M8 9l4-4 4 4M8 15l4 4 4-4",
  "chevron.left.forwardslash.chevron.right": "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14", "circle": RING, "circle.dashed": "M9 3.5a9 9 0 0 1 6 0M20 8a9 9 0 0 1 0 8M15 20.5a9 9 0 0 1-6 0M4 16a9 9 0 0 1 0-8", "circle.lefthalf.filled": RING + "M12 3v18M8 5v14",
  "command": "M9 9h6v6H9zM9 9H6.5A2.5 2.5 0 1 1 9 6.5zM15 9V6.500A2.5 2.5 0 1 1 17.5 9zM15 15h2.500A2.5 2.5 0 1 1 15 17.500zM9 15v2.500A2.5 2.5 0 1 1 6.5 15z", "creditcard": "M3 6h18v12H3zM3 10h18", "doc.badge.plus": PAGE + "M12 11v6M9 14h6",
  "doc.richtext": PAGE + "M9 12h6M9 16h6", "doc.zipper": PAGE + "M11 6v2M11 11v2M11 16v2", "envelope.badge": "=mail", "envelope.open": "M4 10l8-6 8 6v10H4zM4 10l8 6 8-6", "exclamationmark.bubble": "M4 4h16v12H11l-4 4v-4H4zM12 7v3.500M12 13h.01",
  "exclamationmark.triangle": "M12 4l9 16H3zM12 10v4M12 17h.01", "eye": "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.500a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", "eye.slash": "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM4 20L20 4",
  "face.smiling": RING + "M8.5 14.500a4.5 4.5 0 0 0 7 0M9 9.500h.01M15 9.500h.01", "flag.slash": "M6 21V4h12l-3 4 3 4H6M3 21L21 3", "hand.raised": "M8 12V6a1.5 1.5 0 0 1 3 0v5V4.500a1.5 1.5 0 0 1 3 0V11V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6c-3 0-4.5-2-6.5-5.500a1.5 1.5 0 0 1 2.5-1.500z",
  "list.clipboard": "=paste", "list.number": "=listNumbers", "mappin.and.ellipse": "M12 21s7-6.5 7-11a7 7 0 1 0-14 0c0 4.5 7 11 7 11zM12 7.500a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", "newspaper": BOX + "M8 9h8M8 12h8M8 15h5", "note.text": BOX + "M8 9h8M8 13h5",
  "number.square": BOX + "M10 8v8M14 8v8M8 10.500h8M8 13.500h8", "person.2.wave.2": "=agent", "person.badge.plus": "M10 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM3 20c0-4 3-5.5 7-5.5 1.5 0 3 .3 4 .8M18 13v6M15 16h6", "person.crop.circle": RING + "M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6.5 18.500c1-2.5 3-3.5 5.5-3.500s4.5 1 5.5 3.5",
  "photo.on.rectangle": "=image", "pin.slash": "M9 4h6l-1 6 3 3H7l3-3zM12 13v7M4 20L20 4", "plus.magnifyingglass": "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.5-4.500M10.5 8v5M8 10.500h5", "rectangle.3.group": "M3 5h8v14H3zM14 5h7v5h-7zM14 14h7v5h-7z",
  "rectangle.grid.1x2": "M4 4h16v6H4zM4 14h16v6H4z", "rectangle.split.3x1": BOX + "M9.3 5v14M14.7 5v14", "rectangle.topthird.inset.filled": BOX + "M4 9h16", "repeat": "M4 11V8.500h13M14 5l3.5 3.500L14 12M20 13v2.500H7M10 19l-3.5-3.500L10 12", "safari": RING + "M15.5 8.500l-2 5-5 2 2-5z",
  "scribble.variable": "M4 16c3-9 6-12 7-9s-5 9-2 10 6-9 8-7-3 7 0 7c1.5 0 2.5-1 3-2", "signature": "M3 15c3-7 6-11 7-9s-5 9-3 10 5-6 7-6-1 5 1 5 3-1 5-2M3 20h18", "slider.horizontal.3": OPTIONS, "speaker.wave.2": "=speaker", "square.grid.2x2": "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  "square.stack": "M5 9h14v11H5zM7 5.500h10M9 2.500h6", "star.slash": "=star", "stop.circle": RING + "M9 9h6v6H9z", "tablecells.badge.ellipsis": "=database", "text.alignleft": "M4 6h16M4 11h10M4 16h16M4 21h8", "text.badge.checkmark": "M4 6h16M4 12h8M4 18h6M13 17l3 3 5-6", "text.badge.minus": "M4 6h16M4 12h10M4 18h6M14 18h7",
  "text.badge.plus": "M4 6h16M4 12h8M4 18h6M17 14v7M13.5 17.500h7", "text.cursor": "M9 4h6M12 4v16M9 20h6", "text.quote": "=quote", "textformat.size.larger": "=textSize", "textformat.size.smaller": "=textSize", "video": "M3 7h12v10H3zM15 11l6-3.500v9L15 13z",
  "wand.and.stars": "M5 19L15 9M17 3v4M15 5h4M19 12v3M17.5 13.500h3M8 4v3M6.5 5.500h3", "xmark.circle": RING + "M9 9l6 6M15 9l-6 6", "xmark.circle.fill": RING + "M9 9l6 6M15 9l-6 6",
  "arrow.right": "M5 12h14M13 6l6 6-6 6", "arrow.up.left.and.arrow.down.right": "M4 10V4h6M4 4l7 7M20 14v6h-6M20 20l-7-7", "hourglass": "M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9",
  "map": "M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14", "minus": "M5 12h14", "scope": "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 2v6M12 16v6M2 12h6M16 12h6",
  "textformat": "M5 7V4h14v3M12 4v16M9 20h6", "checklist": "M3.5 7l2 2 3.500-4M3.5 17l2 2 3.500-4M12 7h9M12 17h9", "bold": "=bold", "italic": "=italic",
  "underline": "=underline", "strikethrough": "=strike",
  "increase.indent": "=indent", "decrease.indent": "=outdent", "arrow.uturn.forward": "M20 12a8 8 0 1 1-2.3-5.6M20 4.5v4h-4",
  "keyboard.chevron.compact.down": "M3 4h18v11H3zM7 8h.01M12 8h.01M17 8h.01M8 11.500h8M9.500 18.500l2.500 2.500 2.500-2.500", "sparkles": "M11 4l1.800 5.200L18 11l-5.200 1.800L11 18l-1.800-5.200L4 11l5.200-1.800zM19 16v5M16.500 18.500h5",
  // Was zwischen dem Text einer Seite steht: Dateien, Ton, Film, eingebettete Seiten.
  "doc": PAGE, "film": BOX + "M8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4", "globe": RING + "M3 12h18M12 3c2.500 2.500 3.500 5.500 3.500 9s-1 6.500-3.500 9c-2.500-2.500-3.500-5.500-3.500-9s1-6.500 3.500-9z",
  "pause": "M8.500 6v12M15.500 6v12", "play": "M8 5.500l10.500 6.500L8 18.500z", "play.rectangle": BOX + "M10.500 9.500l4 2.500-4 2.500z", "square.dashed": "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 11v2M20 11v2M11 4h2M11 20h2",
  "waveform": "M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4",
  "camera": "M3.5 8h4l1.500-2.500h6L16.500 8h4v11h-17zM12 10a3.250 3.250 0 1 0 0 6.500 3.250 3.250 0 0 0 0-6.500z",
  "number": "M9 4L7 20M17 4l-2 16M4.500 9h16M3.500 15h16", "tag": "M4 4h8l8.500 8.500-8 8L4 12zM8 8h.01", "function": "M15 5.500c-.5-1-1.200-1.500-2.200-1.500C9.500 4 10 9 9.500 13s-1 7-4 7M6.500 10h7M15 13l5 6M20 13l-5 6",
  "paperplane": "M21 3L10 14M21 3l-7 18-4-7-7-4z", "crop": "M7 2v15h15M2 7h15v15",
};

function drawn() {
  const icons = Object.fromEntries([...read("apps/web/src/icons.tsx").matchAll(/^ {2}(\w+): "(M[^"]+)",/gm)].map(([, name, d]) => [name, d]));
  const names = Object.fromEntries([...read("apps/web/src/mobile/systemSymbols.ts").split("const VERB")[0].matchAll(/(\w+): "([a-z0-9.]+)"/g)].reverse().map(([, name, symbol]) => [symbol, name]));
  const all = { ...names, ...MORE };
  const editor = Object.fromEntries([...read("packages/editor/src/blocks/icons.tsx").matchAll(/^ {2}(board\w+|moveDown): "(M[^"]+)",/gm)].map(([, name, d]) => [name, d]));
  const board = [...Object.entries(BOARD).map(([symbol, name]) => [symbol, editor["board" + name]]), ["arrow.down", editor.moveDown], ["doc.badge.plus", PAGE_PLUS]];
  const lines = [...board, ...Object.entries(all).filter(([, name]) => icons[name]).map(([symbol, name]) => [symbol, icons[name]]), ["line.3.horizontal.decrease", OPTIONS], ["text.magnifyingglass", FIND_HERE],
    ["table.row.below", ROW_BELOW], ["table.column.right", COLUMN_RIGHT]].sort(([a], [b]) => a < b ? -1 : 1);
  return { icons, lines };
}
export function signs() {
  const { icons, lines } = drawn();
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

/** Kotlin darf je Zeichenkette kein `$` enthalten; Wege haben keines. */
export function signsKotlin() {
  const { icons, lines } = drawn(), own = new Set(lines.map(([symbol]) => symbol));
  const more = Object.entries(ANDROID).filter(([symbol]) => !own.has(symbol)).map(([symbol, d]) => [symbol, d.startsWith("=") ? icons[d.slice(1)] : d]);
  for (const [symbol, d] of more) if (!d) throw new Error("No drawing for " + symbol);
  const all = [...lines, ...more].sort(([a], [b]) => a < b ? -1 : 1);
  return HEAD + `package com.friedrichulrich.based.ui

/** The signs of Based by the name the workspace gives them: 24 by 24, drawn with a round line of 2. */
internal object SignPaths {
    val lines: Map<String, String> = mapOf(
${all.map(([symbol, d]) => `        "${symbol}" to "${plain(d)}"`).join(",\n")}
    )
    /** What stays open inside a filled sign. */
    val cuts: Map<String, String> = mapOf(
${Object.entries(CUTS).map(([symbol, name]) => `        "${symbol}" to "${plain(icons[name])}"`).join(",\n")}
    )
}
`;
}

const FIGURES = ["build", "calendar", "call", "crew-wait", "move", "notes", "plug", "run", "safe", "tasks", "wait"];
function drawings() {
  return FIGURES.map((name) => {
    const svg = read(`apps/web/src/screens/figures/${name}.svg`), [ox, oy, w, h] = /viewBox="([^"]+)"/.exec(svg)[1].split(" ").map(Number);
    // Ohne eigene Angabe gilt der Strich der ganzen Zeichnung: Die kleinen Figuren haben einen kräftigeren.
    const stroke = /<svg[^>]*\sstroke-width="([^"]+)"/.exec(svg)[1];
    const inks = [...svg.matchAll(/<path([^>]*?)\/?>/g)].map(([, all]) => {
      const value = (key) => new RegExp(`(?:^|\\s)${key}="([^"]*)"`).exec(all)?.[1], hex = (v) => v && v !== "none" ? "0x" + v.slice(1).toUpperCase() : undefined;
      if (/transform|-opacity|dash/.test(all)) throw new Error(name + " uses something Figure.swift can't draw: " + all);
      return { path: plain(value("d"), ox, oy), fill: hex(value("fill")), line: hex(value("stroke")), width: value("stroke-width") ?? stroke, faint: value("opacity") };
    });
    return { name: name === "crew-wait" ? "crew" : name, w, h, inks };
  });
}

export function figures() {
  const drawn = drawings().map(({ name, w, h, inks }) => `        "${name}": Drawing(width: ${w}, height: ${h}, inks: [\n${inks.map((ink) =>
    `            Ink("${ink.path}", fill: ${ink.fill ?? "nil"}, line: ${ink.line ?? "nil"}, width: ${ink.width}${ink.faint ? `, faint: ${ink.faint}` : ""})`).join(",\n")}\n        ])`);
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

export function figuresKotlin() {
  const number = (v) => String(Number(v)) + (Number.isInteger(Number(v)) ? ".0" : "");
  return HEAD + `package com.friedrichulrich.based.ui

/** The figures of the website and of the first start (apps/web/src/screens/figures), all in the same scale. */
internal object FigurePaths {
    class Ink(val path: String, val fill: Long?, val line: Long?, val width: Double, val faint: Double = 1.0)
    class Drawing(val width: Double, val height: Double, val inks: List<Ink>)
    val all: Map<String, Drawing> = mapOf(
${drawings().map(({ name, w, h, inks }) => `        "${name}" to Drawing(${number(w)}, ${number(h)}, listOf(\n${inks.map((ink) =>
    `            Ink("${ink.path}", ${ink.fill ?? "null"}, ${ink.line ?? "null"}, ${number(ink.width)}${ink.faint ? `, ${number(ink.faint)}` : ""})`).join(",\n")}\n        ))`).join(",\n")}
    )
}
`;
}

/** Handschrift und durchgestrichenes Wort des Einstiegs, dazu das Zeichen, das einmal hereinläuft (components/logoTimeline.ts). */
const PENS = ["this-device", "a-beta", "no-small-print", "strike"];
/** What the first start draws: the words of the pen, and the B with its legs and its walk. */
function startDrawings() {
  const pens = PENS.map((name) => {
    const svg = read(`apps/web/src/screens/figures/${name}.svg`), [ox, oy, w, h] = /viewBox="([^"]+)"/.exec(svg)[1].split(" ").map(Number), ways = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)];
    if (ways.length !== 1) throw new Error(name + " is more than one stroke");
    return { name, width: w, height: h, line: /stroke-width="([^"]+)"/.exec(svg)[1], filled: /fill="#/.test(svg), path: plain(ways[0][1], ox, oy) };
  });
  const logo = read("apps/web/src/components/logoTimeline.ts"), pick = (from, what) => what.exec(logo.slice(logo.indexOf(from)))[1];
  const leg = (name) => {
    const shoe = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\) scale\(([-\d.]+)\)/.exec(pick(name + ": {", /shoe: "([^"]+)"/)).slice(1).map(Number), hip = pick(name + ": {", /hip: \[([^\]]+)\]/).split(",").map(Number);
    return { path: plain(pick(name + ": {", /d: "([^"]+)"/)), shoe, hip };
  };
  const walk = (key) => pick("export const WALK", new RegExp(`${key}: (-?[\\d.]+)`));
  return {
    pens, ink: /stroke="#(\w{6})"/.exec(read("apps/web/src/screens/figures/strike.svg"))[1], body: plain(pick("export const MARK", /body: "([^"]+)"/)), shoe: plain(pick("export const MARK", /\n {2}shoe: "([^"]+)"/)),
    back: leg("back"), front: leg("front"), legWidth: pick("export const MARK", /legWidth: ([\d.]+)/), shoeEdge: pick("export const MARK", /shoeEdge: ([\d.]+)/),
    walk: { duration: walk("duration"), steps: walk("steps"), stride: walk("stride"), fade: walk("fade"), back: walk("swingBack"), front: walk("swingFront"), lift: walk("lift") },
  };
}

export function start() {
  const it = startDrawings();
  const leg = ({ path, shoe: [x, y, turn, scale], hip }) => `Leg(path: "${path}", shoe: (x: ${x}, y: ${y}, turn: ${turn}, scale: ${scale}), hip: (x: ${hip[0]}, y: ${hip[1]}))`;
  return HEAD + `
/// The words written by hand in the first start, and the B that walks in once (apps/web/src/screens/figures, logoTimeline.ts).
enum StartPaths {
    struct Pen { let width: Double; let height: Double; let line: Double; let filled: Bool; let path: String }
    struct Leg { let path: String; let shoe: (x: Double, y: Double, turn: Double, scale: Double); let hip: (x: Double, y: Double) }
    static let ink: UInt32 = 0x${it.ink}
    static let pens: [String: Pen] = [
${it.pens.map((p) => `        "${p.name}": Pen(width: ${p.width}, height: ${p.height}, line: ${p.line}, filled: ${p.filled}, path: "${p.path}")`).join(",\n")}
    ]
    /// The B in a square of 100.
    static let body = "${it.body}"
    static let shoe = "${it.shoe}"
    static let back = ${leg(it.back)}
    static let front = ${leg(it.front)}
    static let legWidth = ${it.legWidth}, shoeEdge = ${it.shoeEdge}
    /// Milliseconds, whole steps, the width of one, and how far the legs swing.
    static let walk = (${Object.entries(it.walk).map(([key, value]) => `${key}: ${value}.0`).join(", ")})
}
`;
}

export function startKotlin() {
  const it = startDrawings(), f = (value) => Number(value) + "f";
  const leg = ({ path, shoe, hip }) => `Leg("${path}", ${[...shoe, ...hip].map(f).join(", ")})`;
  return HEAD + `package com.friedrichulrich.based.ui

/** The words written by hand in the first start, and the B that walks in once (apps/web/src/screens/figures, logoTimeline.ts). */
internal object StartPaths {
    class Pen(val width: Float, val height: Float, val line: Float, val filled: Boolean, val path: String)
    /** Where the shoe stands, how far it is turned and how large it is, and the point the leg swings around. */
    class Leg(val path: String, val x: Float, val y: Float, val turn: Float, val scale: Float, val hipX: Float, val hipY: Float)
    /** Milliseconds, whole steps, the width of one, and how far the legs swing. */
    object Walk {
${Object.entries(it.walk).map(([key, value]) => `        const val ${key} = ${f(value)}`).join("\n")}
    }
    const val ink = 0x${it.ink}L
    val pens: Map<String, Pen> = mapOf(
${it.pens.map((p) => `        "${p.name}" to Pen(${f(p.width)}, ${f(p.height)}, ${f(p.line)}, ${p.filled}, "${p.path}")`).join(",\n")}
    )
    /** The B in a square of 100. */
    const val body = "${it.body}"
    const val shoe = "${it.shoe}"
    val back = ${leg(it.back)}
    val front = ${leg(it.front)}
    const val legWidth = ${f(it.legWidth)}
    const val shoeEdge = ${f(it.shoeEdge)}
}
`;
}

const logoMarks = () => [...read("apps/web/src/connections/logoMarks.ts").split("export const MARKS")[1].split("\n};")[0].matchAll(/^ {2}(\w+): \{ d: "([^"]+)"(?:, color: "#(\w{6})")?(, evenodd: true)? \},$/gm)];
/** Logos der Anbieter, unverändert aus apps/web/src/connections/logoMarks.ts (dort Herkunft und Regeln). */
export function logos() {
  const source = read("apps/web/src/connections/logoMarks.ts"), marks = logoMarks();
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

export function logosKotlin() {
  return HEAD + `package com.friedrichulrich.based.ui

/** The logos beside models and connections (from apps/web/src/connections/logoMarks.ts, with their origin), 24 by 24, as surfaces. Without a colour they are black, on dark white. */
internal object LogoPaths {
    class Logo(val path: String, val color: Long?, val evenOdd: Boolean = false)
    val all: Map<String, Logo> = mapOf(
${logoMarks().map(([, name, d, color, evenodd]) => `        "${name}" to Logo("${plain(d)}", ${color ? "0x" + color.toUpperCase() : "null"}${evenodd ? ", true" : ""})`).join(",\n")}
    )
}
`;
}

export const FILES = { "apps/mobile/ios/App/Screens/LogoPaths.swift": logos, "apps/mobile/ios/App/Screens/StartPaths.swift": start, "apps/mobile/ios/App/Screens/SignPaths.swift": signs, "apps/mobile/ios/App/Screens/FigurePaths.swift": figures,
  "apps/android/app/src/main/java/com/friedrichulrich/based/ui/LogoPaths.kt": logosKotlin, "apps/android/app/src/main/java/com/friedrichulrich/based/ui/StartPaths.kt": startKotlin,
  "apps/android/app/src/main/java/com/friedrichulrich/based/ui/SignPaths.kt": signsKotlin, "apps/android/app/src/main/java/com/friedrichulrich/based/ui/FigurePaths.kt": figuresKotlin };
if (process.argv[1] === fileURLToPath(import.meta.url)) for (const [path, make] of Object.entries(FILES)) writeFileSync(at(path), make());
