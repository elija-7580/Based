// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Two sides of one thing. A list that only says what exists is dull; these blocks put something next to it: what you
// think and what you press, what goes wrong and what stops it, the attachment and the link. One rule holds for all of
// them: handwriting and blue ticks are the human's side, print is the machine's side.
import { sec } from "./html.mjs";
import { SCRIBBLE, line } from "./pen.mjs";
import { circle, icon } from "../demo/views.mjs";

export const hand = (t) => `<span class="hand">${t}</span>`;
/** A tick, a wave or a cross in pen. The word is for everybody who can't see it. */
const MARK = { yes: ["M2 11l5 6L18 3", "Yes"], half: ["M2 11c3-7 6-6 8-1s5 5 8-2", "Partly"], no: ["M4 4l12 12M16 4L4 16", "No"] };
/** The mark alone, next to a text that says it all by itself. */
export const mark = (k) => `<svg class="pm" data-k="${k}" viewBox="0 0 20 20" aria-hidden="true"><path pathLength="1" d="${MARK[k][0]}"/></svg>`;
export const tick = mark("yes");
export const pen = (k) => `${mark(k)}<span class="sr">${MARK[k][1]}. </span>`;
export const scribble = `<svg class="scr" viewBox="0 0 240 90" aria-hidden="true"><path pathLength="1" d="${SCRIBBLE}"/></svg>`;

/** A section on the coloured desk of its page. Paper on it stays white, also in the dark. */
export const desk = (h2, p, inner) => sec(h2, p, inner, { cls: "desk on" });

/** The same desk with the headline on the left and one sheet of paper on the right. */
export const side = (h2, p, inner) => `<section class="band desk on side"><div class="wrap"><div><h2>${h2}</h2><p>${p}</p></div>${inner}</div></section>`;

/** What a person thinks, and what the app does about it. */
export const thoughts = (rows, [a, b] = []) => `${a ? `<div class="th-h" aria-hidden="true"><span>${a}</span><span>${b}</span></div>` : ""}<dl class="th">${rows.map(([think, name, text, key]) => `<div><dt>${hand(think)}</dt><dd><strong>${name}</strong>${key ? `<span class="th-k">${key}</span>` : ""}<p>${text}</p></dd></div>`).join("")}</dl>`;

/** What goes in on the left, what comes out on the right. `cls: "code"` for tools instead of people. */
export const typed = (rows, [a, b], { cls = "" } = {}) => `<ul class="ty${cls ? ` ${cls}` : ""}">${rows.map(([type, get]) => `<li><p class="ty-in"><span class="ty-l">${a}</span><code>${type}</code></p><div class="ty-out"><span class="ty-l">${b}</span>${get}</div></li>`).join("")}</ul>`;

/** Two sheets of paper next to each other. An item is a text, or [headline, text]. */
const items = (list, tick) => `<ul${tick ? ' class="ticks"' : ""}>${list.map((x) => `<li>${Array.isArray(x) ? `<strong>${x[0]}</strong><span>${x[1]}</span>` : x}</li>`).join("")}</ul>`;
export const facing = (...sides) => `<div class="fc">${sides.map(({ h, list, you, foot, inner }) => `<div class="sheet"><h3>${you ? hand(h) : h}</h3>${inner ?? items(list, you)}${foot ? `<div class="fc-f">${foot}</div>` : ""}</div>`).join("")}</div>`;

/** One sheet on its own, for a list somebody ticks off. */
export const sheet = ({ h, list, you, sign }) => `<div class="fc one"><div class="sheet"><h3>${you ? hand(h) : h}</h3>${items(list, you)}${sign ? scribble : ""}</div></div>`;

/** Work that changes hands. `who`: "you" or the name of whoever does this step. */
export const relay = (steps) => `<ol class="rl">${steps.map(([who, h, p]) => `<li${who === "You" ? " data-you" : ""}><span class="rl-w">${who === "You" ? hand("You") : who}</span><h3>${h}</h3><p>${p}</p></li>`).join("")}</ol>`;

/** A gap, and what helps in the meantime. */
export const gaps = (rows, [a, b] = ["Not yet", "Until then"]) => `<div class="gp" role="table"><div role="row" class="gp-h"><span role="columnheader">${a}</span><span role="columnheader">${b}</span></div>${rows.map(([h, p, help]) => `<div role="row"><div role="rowheader"><h3>${h}</h3>${p ? `<p>${p}</p>` : ""}</div><div role="cell"><p>${help}</p></div></div>`).join("")}</div>`;
export const notYet = (rows, h2 = "What it can't do yet") => sec(h2, "", gaps(rows));

/** What was open before, and where it lives now. */
export const swap = (rows) => `<ul class="sw">${rows.map(([old, href, name, text, tone]) => `<li><span class="sw-o">${line(old)}</span><div data-tone="${tone}"><h3><a href="${href}">${name}</a></h3><p>${text}</p></div></li>`).join("")}</ul>`;

/** Yes and no in pen, or two columns on one sheet. Cells: true, false, or a text. `sign`: the reader signs at the bottom. */
export const matrix = (head, rows, { plain, foot = "", sign } = {}) => `<div class="mx${plain ? " plain" : " sheet"}"><table><thead><tr>${head.map((h) => `<th scope="col">${h || `<span class="sr">Topic</span>`}</th>`).join("")}</tr></thead><tbody>${rows.map(([h, ...c]) => `<tr><th scope="row">${h}</th>${c.map((x, i) => `<td data-h="${head[i + 1].replace(/<[^>]+>/g, "")}"${typeof x === "boolean" ? ' class="mx-m"' : ""}>${x === true ? pen("yes") : x === false ? pen("no") : x}</td>`).join("")}</tr>`).join("")}</tbody></table>${foot || sign ? `<div class="mx-f"><p>${foot}</p>${sign ? scribble : ""}</div>` : ""}</div>`;

/** Numbers from the type plate of a machine. */
export const plate = (rows) => `<dl class="pt">${rows.map(([n, unit, text]) => `<div><dt><b>${n}</b> ${unit}</dt><dd>${text}</dd></div>`).join("")}</dl>`;

/** Three or more columns that differ in one thing, like the board of the app. [state, headline, items, line] */
export const lanes = (cols) => `<div class="ln">${cols.map(({ s, h, p, list, you }) => `<section${you ? " data-you" : ""}><h3>${s ? circle(s) : ""}${h}${list.length > 3 && s ? `<small>${list.length}</small>` : ""}</h3>${p ? `<p>${p}</p>` : ""}<ul>${list.map((x) => `<li>${Array.isArray(x) ? `<strong>${x[0]}</strong><span>${x[1]}</span>` : x}</li>`).join("")}</ul>${you ? scribble : ""}</section>`).join("")}</div>`;

/** A detail with a small piece of the app above it. */
export const tiles = (rows, cls = "") => `<div class="ts${cls && ` ${cls}`}">${rows.map(([h, p, bit]) => `<div><div class="ts-b">${bit}</div><h3>${h}</h3><p>${p}</p></div>`).join("")}</div>`;
export const chip = (t, i) => `<span class="ch">${i ? icon(i) : ""}${t}</span>`;
export const state = (s, t) => `<span class="ch">${circle(s)}${t}</span>`;
export const keys = (l) => l.map((k) => `<kbd class="k">${k}</kbd>`).join("");

/* ---------- The same four rows in ten views ---------- */
const S = (d, c = "") => `<path d="${d}"${c ? ` class="${c}"` : ""}/>`;
const R = (x, y, w, h, c = "", r = 3) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"${c ? ` class="${c}"` : ""}/>`;
const C = (x, y, r, c = "") => `<circle cx="${x}" cy="${y}" r="${r}"${c ? ` class="${c}"` : ""}/>`;
const VIEWS = [
  ["Table", "Sums, frozen columns, editing in the cell.", R(4, 8, 152, 80) + R(4, 34, 152, 18, "it", 0) + S("M4 34h152M4 52h152M4 70h152M4 20h152M64 8v80M112 8v80", "th")],
  ["Board", "By status, person or any select.", S("M8 12h28M62 12h28M116 12h28", "bold") + R(6, 22, 42, 20) + R(6, 48, 42, 20) + R(60, 22, 42, 20, "it") + R(114, 22, 42, 20)],
  ["Timeline", "Start and end as a bar, days to quarters.", S("M44 6v84M84 6v84M124 6v84", "th") + R(8, 12, 48, 14) + R(38, 32, 62, 14, "it") + R(76, 52, 40, 14) + R(104, 72, 48, 14)],
  ["Calendar", "By any date property.", R(6, 8, 148, 80) + S("M6 28h148M6 48h148M6 68h148M35.6 8v80M65.2 8v80M94.8 8v80M124.4 8v80", "th") + R(39, 32, 23, 12, "it", 2) + R(69, 12, 22, 12, "full", 2) + R(98, 52, 23, 12, "full", 2) + R(10, 72, 22, 12, "full", 2)],
  ["Gallery", "Cards with a cover.", R(8, 6, 68, 38) + R(84, 6, 68, 38, "it") + R(8, 52, 68, 38) + R(84, 52, 68, 38) + S("M8 28h68M84 28h68M8 74h68M84 74h68")],
  ["List", "Titles and the few fields that matter.", R(4, 28, 152, 18, "it", 5) + S("M20 17h70M20 37h84M20 58h58M20 79h76M136 17h10M136 37h10M136 58h10M136 79h10", "bold") + C(10, 17, 2, "full") + C(10, 37, 2, "full") + C(10, 58, 2, "full") + C(10, 79, 2, "full")],
  ["Chart", "Bars, lines, areas and donuts.", R(18, 46, 22, 40, "", 2) + R(52, 14, 22, 72, "it", 2) + R(86, 60, 22, 26, "", 2) + R(120, 32, 22, 54, "", 2) + S("M6 88h148", "bold")],
  ["Form", "People fill it in, you get rows.", R(30, 4, 100, 88) + S("M42 18h36M42 44h26", "bold") + R(42, 24, 76, 12) + R(42, 50, 76, 12) + R(42, 70, 40, 14, "it")],
  ["Dashboard", "Several views on one screen.", R(6, 8, 88, 34) + R(6, 50, 88, 38) + S("M6 62h88M6 75h88", "th") + R(6, 62, 88, 13, "it", 0) + R(102, 8, 52, 80) + C(128, 48, 18) + S("M128 48V30a18 18 0 0 1 18 18z", "it") + S("M14 34l18-14 16 8 18-12 20 6", "th")],
  ["Map", "Rows with a place, as pins.", S("M4 66c30-10 36 14 66 2s40-34 86-26M40 6c4 26 24 30 18 84", "th") + [[34, 34, ""], [84, 38, "it"], [122, 72, ""], [128, 26, ""]].map(([x, y, c]) => S(`M${x} ${y}c-14-16-9-26 0-26s14 10 0 26z`, c)).join("")],
];
export const views = () => `<ul class="vw">${VIEWS.map(([h, p, d]) => `<li><svg viewBox="0 0 160 96" aria-hidden="true">${d}</svg><h3>${h}</h3><p>${p}</p></li>`).join("")}</ul>`;
export const VIEW_NAMES = VIEWS.map(([h]) => h);

/* ---------- One contact, three readers ---------- */
const card = (head, rows, note) => `<div class="cc-c"><p class="cc-w">${head}</p><div class="sheet"><p class="cc-n"><span class="ava" aria-hidden="true">P</span><span><strong>Priya Raman</strong>Harbour Café</span></p><dl>${rows.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("")}</dl>${note}</div></div>`;
const black = `<span class="blk" aria-hidden="true"><i></i><i></i></span>`;
export const readers = () => `<div class="cc3">${card(hand("You"), [["Last mail", "Today, 09:22"], ["Open", "Send the offer"]], `<p class="cc-t">Private note</p><p class="hand cc-h">Decides fast. Never call before ten.</p>`)}${card("Your agents", [["Last mail", "Today, 09:22"], ["Open", "Send the offer"]], `<p class="cc-t">Private note</p>${black}<p class="cc-s">There is one, and it isn't shared with you.</p>`)}${card("People you share the contact with", [["Phone", "+1 555 0100"], ["Role", "Owner"]], `<p class="cc-s">Nothing here says that a note exists.</p>`)}</div>`;

/* ---------- The watch, with the words of the app ---------- */
const face = (inner, cap) => `<figure><div class="wt"><div>${inner}</div></div><figcaption>${cap}</figcaption></figure>`;
export const watch = () => `<div class="wts">${face(`<strong>Writer wants to send a mail</strong><p>To Priya Raman, with the offer</p><span class="wt-b" data-yes>Allow once</span><span class="wt-b" data-no>Decline</span>`, "First tap")}${face(`<strong>Allow this action once?</strong><span class="wt-b" data-yes>Allow once</span><span class="wt-b">Cancel</span>`, "Second tap")}</div>`;

/* ---------- One developer, two shifts ---------- */
const SKY = { sun: `<circle cx="24" cy="24" r="9"/><path d="M24 4v6M24 38v6M4 24h6M38 24h6M9.9 9.9l4.2 4.2M33.9 33.9l4.2 4.2M38.1 9.9l-4.2 4.2M14.1 33.9l-4.2 4.2"/>`, moon: `<path d="M38 29.5A16 16 0 1 1 20.5 8 13 13 0 0 0 38 29.5z"/><path d="M36 9v6M33 12h6M43 19v4M41 21h4"/>` };
const sky = (k) => `<svg class="sky" viewBox="0 0 48 48" aria-hidden="true">${SKY[k]}</svg>`;
export const shifts = (day, night) => `<div class="sh"><div>${sky("sun")}<h3>${day[0]}</h3>${items(day[1])}</div><div>${sky("moon")}<h3>${night[0]}</h3>${items(night[1])}</div></div>`;
