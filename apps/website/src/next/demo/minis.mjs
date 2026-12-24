// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Four small tables and pages next to a paragraph. Each one lets you do the thing the paragraph talks about.
// `start` is the first state, `act` answers a click, `draw` turns a state into HTML. All three are pure.
import { circle, esc } from "./views.mjs";

const btn = (label, go, { blue, off } = {}) => `<button type="button" class="ab${blue ? " blue" : ""}" data-mini-do="${go}" data-k="${go}"${off ? " disabled" : ""}>${label}</button>`;
const tick = (label, go, on) => `<button type="button" class="mi-t" role="checkbox" aria-checked="${!!on}" aria-label="${esc(label)}" data-mini-do="${go}" data-k="${go}"><i></i></button>`;
const eur = (n) => `€${n.toLocaleString("en-US")}`;
const bar = (left, right = "") => `<div class="mi-h"><strong>${left}</strong><span>${right}</span></div>`;

/* Relations and rollups: link an invoice to the client and the client's numbers follow. */
const INVOICES = [["2027-01", "Menu page", 1800, true, "4 Jan"], ["2027-02", "Reservations form", 2400, false, "11 Jan"], ["2027-03", "Photos on site", 650, false, "18 Jan"], ["2027-04", "Shop, first part", 3200, false, "1 Feb"]];
const rollup = {
  start: () => ({ on: [0, 1] }),
  act: (s, name, i) => (name === "link" ? { on: s.on.includes(+i) ? s.on.filter((x) => x !== +i) : [...s.on, +i].sort() } : s),
  draw: (s) => {
    const l = s.on.map((i) => INVOICES[i]), sum = l.reduce((a, x) => a + x[2], 0), open = l.filter((x) => !x[3]).reduce((a, x) => a + x[2], 0);
    return `${bar("Harbour Café", "Client")}<dl class="mi-f"><div><dt>Invoices <em>relation</em></dt><dd class="mi-rel">${l.map((x) => `<span class="tag" data-f="iv:${x[0]}">${x[0]}</span>`).join("") || "<em>Empty</em>"}</dd></div><div><dt>Total <em>rollup, sum</em></dt><dd>${eur(sum)}</dd></div><div><dt>Last invoice <em>rollup, latest date</em></dt><dd>${l.at(-1)?.[4] ?? "<em>Empty</em>"}</dd></div><div><dt>Still open <em>formula</em></dt><dd>${eur(open)}</dd></div></dl>
    <div data-lv="4" class="mi-g">Invoices</div>${INVOICES.map((x, i) => `<div class="mi-r">${tick(`Link invoice ${x[0]}, ${x[1]}`, `link:${i}`, s.on.includes(i))}<strong>${x[0]}</strong><span class="mi-grow">${x[1]}</span><span class="mi-w">${circle(x[3] ? "done" : "open")}${x[3] ? "Paid" : "Sent"}</span><span class="num">${eur(x[2])}</span></div>`).join("")}`;
  },
};

/* A column filled by a model: suggestions first, then the ones you ticked. */
const NOTES = [["The form shows no errors when a field is empty", "Bug"], ["Could the menu switch by season?", "Idea"], ["How do I change the opening hours?", "Question"], ["Photos load slowly on the phone", "Bug"]];
const fill = {
  start: () => ({ at: "empty", pick: [0, 1, 2, 3] }),
  act: (s, name, i) => ({ ask: { at: "look", pick: [0, 1, 2, 3] }, pick: { ...s, pick: s.pick.includes(+i) ? s.pick.filter((x) => x !== +i) : [...s.pick, +i] }, take: { ...s, at: "done" }, drop: { at: "empty", pick: [0, 1, 2, 3] } })[name] ?? s,
  draw: (s) => {
    const n = s.pick.length, look = s.at === "look";
    return `${bar("Feedback", "Column: Category")}${NOTES.map(([t, v], i) => { const has = look || (s.at === "done" && s.pick.includes(i)); return `<div class="mi-r">${look ? tick(`Take ${v} for: ${t}`, `pick:${i}`, s.pick.includes(i)) : ""}<span class="mi-grow">${esc(t)}</span><span class="mi-c">${has ? `<span class="tag" data-f="c:${i}"${look ? " data-maybe" : ""}>${v}</span>` : ""}</span></div>`; }).join("")}
    <div class="mi-b"><p>${{ empty: "The column is empty.", look: "Nothing is changed until you apply.", done: `${n} ${n === 1 ? "value" : "values"} filled in. One undo takes ${n === 1 ? "it" : "them"} back.` }[s.at]}</p>${s.at === "empty" ? btn("Suggest values", "ask", { blue: true }) : look ? btn("Discard", "drop") + btn(`Apply ${n}`, "take", { blue: true, off: !n }) : btn("Undo", "drop")}</div>`;
  },
};

/* Version history: the page on the left as it was, the versions on the right. */
const NOW_DOC = ["The shop opens on Tuesday, 2 March.", "Payment runs through Stripe, tested with three cards.", "Photos of all 48 products are in Drive.", "Lena answers questions on the first weekend."];
const VERSIONS = [{ at: "09:41", doc: NOW_DOC }, { at: "09:10", doc: [NOW_DOC[0], NOW_DOC[1], "Photos: 31 of 48 done."] }, { at: "Fri 17:52", doc: ["The shop opens in March.", "Payment provider: still open.", "Photos: 31 of 48 done."] }, { at: "Thu 11:20", doc: ["The shop opens in March."] }];
const words = (l) => l.join(" ").split(/\s+/).length;
const history = {
  start: () => ({ list: VERSIONS, v: 1 }),
  act: (s, name, i) => (name === "see" ? { ...s, v: +i } : name === "restore" ? { list: [{ at: "09:42", doc: s.list[s.v].doc, from: s.list[s.v].at }, { ...s.list[0], why: "before restore" }, ...s.list.slice(1)], v: 0, was: s } : name === "undo" ? s.was : s),
  draw: (s) => {
    const now = s.list[0].doc, at = s.list[s.v], other = (t) => s.v > 0 && !now.includes(t), n = at.doc.filter(other).length;
    const says = s.v ? (n ? `${n} ${n === 1 ? "block differs" : "blocks differ"} from now.` : "All of this is still on the page.") : at.from ? `The version from ${at.from} is back.` : "This is the page as it is.";
    return `<div class="mi-hi"><div class="mi-doc"><div data-lv="4">Launch plan</div>${at.doc.map((t) => `<p data-f="h:${esc(t)}"${other(t) ? " data-diff" : ""}>${esc(t)}</p>`).join("")}</div>
    <div class="mi-v" role="listbox" aria-label="Versions">${s.list.map((x, i) => `<button type="button" role="option" aria-selected="${s.v === i}" data-mini-do="see:${i}" data-k="see:${i}"><strong>${i ? x.at : "Now"}</strong><span>${words(x.doc)} words${x.why ? `, ${x.why}` : ""}</span></button>`).join("")}</div></div>
    <div class="mi-b"><p>${says}</p>${s.was ? btn("Undo", "undo") : btn("Restore", "restore", { off: !s.v })}</div>`;
  },
};

/* An issue and its task: closing one closes the other, after a question. */
const issue = {
  start: () => ({ at: "open" }),
  act: (s, name) => ({ at: { close: "ask", no: "open", yes: "done", again: "open" }[name] ?? s.at }),
  draw: (s) => {
    const done = s.at === "done";
    return `${bar("Tasks", "Harbour Café website")}<div class="mi-r big">${circle(done ? "done" : "progress", "is")}<strong class="mi-grow">Reservations form: errors</strong><span class="mi-w">${done ? "Completed" : "In progress"}</span></div>
    <dl class="mi-f"><div><dt>Issue</dt><dd>harbour-cafe/website #42</dd></div><div><dt>Pull request</dt><dd>#57, checks passed</dd></div><div><dt>Label</dt><dd><span class="tag">bug</span></dd></div></dl>
    ${s.at === "ask" ? `<div class="mi-ask" data-f="ask"><p>${circle("needs")}<strong>Close this issue?</strong></p><p>Issue #42 will be closed on GitHub and the task completed here.</p><span>${btn("Cancel", "no")}${btn("Close issue", "yes", { blue: true })}</span></div>` : `<div class="mi-b"><p>${done ? "Closed on GitHub." : "Open on GitHub and here."}</p>${done ? btn("Start again", "again") : btn("Close issue", "close")}</div>`}`;
  },
};

export const MINIS = { rollup, fill, history, issue };
