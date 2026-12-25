// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The small copy of Based, drawn as HTML strings. The build script calls these functions to put the first state into
// the page, the browser calls the same functions after every action. `data-f` names a thing that keeps its identity
// between two states (client/morph.js moves it), `data-do` names the action behind a control.
import { dayLabel } from "./world.mjs";

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const ICONS = {
  library: "M2.5 2.5h2.6v11H2.5zM6.7 2.5h2.6v11H6.7zM10.7 3.6l2.4-.7 1.6 10-2.4.6z",
  home: "M2.5 7 8 2.5 13.5 7v6a.75.75 0 0 1-.75.75H9.75v-4h-3.5v4h-3A.75.75 0 0 1 2.5 13z",
  inbox: "M4 11V7a4 4 0 0 1 8 0v4l1 1.25H3zM6.75 14h2.5",
  tasks: "M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM5.6 8.2l1.7 1.7 3.2-3.5",
  calendar: "M2.75 4.25h10.5v9H2.75zM2.75 7h10.5M5.5 2.5v2.75M10.5 2.5v2.75",
  mail: "M2.25 4h11.5v8.25H2.25zM2.5 4.5 8 8.75l5.5-4.25",
  agents: "M8 8a2.6 2.6 0 1 0 0-5.2A2.6 2.6 0 0 0 8 8zM3.25 13.5c.3-2.4 2.2-3.75 4.75-3.75s4.45 1.35 4.75 3.75z",
  page: "M4 2.25h5.5L12.25 5v8.75H4zM9.25 2.5v2.75H12",
  table: "M2.5 3.25h11v9.5h-11zM2.5 6.5h11M6.5 6.5v6.25",
  board: "M2.75 3h3v9.5h-3zM6.9 3h2.7v6H6.9zM10.75 3h2.5v7.5h-2.5z",
  timeline: "M2.5 4.25h6M5 8h6.5M4 11.75h5",
  gallery: "M2.75 2.75h4.5v4.5h-4.5zM8.75 2.75h4.5v4.5h-4.5zM2.75 8.75h4.5v4.5h-4.5zM8.75 8.75h4.5v4.5h-4.5z",
  chart: "M3.5 13V8M8 13V3M12.5 13V6",
  search: "M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.4 10.4l3.1 3.1",
  plus: "M8 3v10M3 8h10",
  file: "M10.5 5.5 6.2 9.8a1.2 1.2 0 0 0 1.7 1.7l4.6-4.6a2.6 2.6 0 0 0-3.7-3.7L4 8a4 4 0 0 0 5.7 5.7L13 10.4",
  up: "M8 13V3.5M4 7.25 8 3.25l4 4",
  person: "M8 8a2.6 2.6 0 1 0 0-5.2A2.6 2.6 0 0 0 8 8zM3.25 13.5c.3-2.4 2.2-3.75 4.75-3.75s4.45 1.35 4.75 3.75z",
  server: "M2.75 3h10.5v4H2.75zM2.75 9h10.5v4H2.75zM5 5h.01M5 11h.01",
};
export const icon = (n) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="${ICONS[n] ?? ICONS.page}"/></svg>`;

/** The circle: open, working, needs you, done, failed, stopped. The word stands next to it wherever it is used. */
const DRAW = {
  open: '<circle class="ring" cx="8" cy="8" r="6.25"/>',
  working: '<circle class="ring" cx="8" cy="8" r="6.25"/><path class="arc" d="M8 1.75a6.25 6.25 0 0 1 0 12.5"/>',
  needs: '<circle class="dot" cx="8" cy="8" r="7"/><circle cx="8" cy="8" r="2.6" fill="#fff"/>',
  done: '<circle class="tickbg" cx="8" cy="8" r="7"/><path class="tick" pathLength="1" d="M4.9 8.2l2.1 2.1 4.1-4.4"/>',
  failed: '<circle class="bad" cx="8" cy="8" r="7"/><path class="x" d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8"/>',
  stopped: '<circle class="tickbg" cx="8" cy="8" r="7"/><path class="tick" pathLength="1" d="M5 8h6"/>',
};
const KIND = { open: "open", progress: "working", review: "needs", done: "done", working: "working", needs: "needs", failed: "failed", stopped: "stopped" };
export const circle = (status, id) => { const k = KIND[status] ?? "open"; return `<svg class="circle" data-s="${k}"${id ? ` data-c="${id}"` : ""} viewBox="0 0 16 16" aria-hidden="true">${DRAW[k]}</svg>`; };
export const WORD = { open: "Not started", progress: "In progress", review: "In review", done: "Completed", working: "Working", needs: "Needs you", failed: "Failed", stopped: "Stopped" };

const ava = (n) => `<span class="ava" aria-hidden="true">${esc(n[0])}</span>`;
const prio = (p) => `<span class="prio" data-p="${p}"><i></i><i></i><i></i></span>${p}`;
const btn = (label, action, { key, cls = "", k, disabled } = {}) => `<button type="button" class="ab ${cls}" data-do="${action}"${k ? ` data-k="${k}"` : ""}${disabled ? " disabled" : ""}>${label}${key ? `<kbd>${key}</kbd>` : ""}</button>`;

/** One request. A mail is read before it goes out, so its row only leads to the text. Only the first carries the blue button and the keys. */
const ask = (r, first) => `<div class="ask" data-f="r:${r.id}">
  ${circle(r.status, "r:" + r.id)}<button type="button" class="ask-t" data-do="run:${r.id}" data-k="ask-${r.id}"><strong>${esc(r.title)}</strong><span>${esc(r.who)} ${esc(r.wants)}</span></button>
  <span class="ask-b">${r.mail ? btn("Review", "run:" + r.id, { k: "rev-" + r.id }) : btn("Deny", "deny:" + r.id, { key: first ? "D" : "", k: "deny-" + r.id }) + btn("Allow", "allow:" + r.id, { key: first ? "Y" : "", cls: first ? "blue" : "", k: "allow-" + r.id })}</span></div>`;
/** The request Y and D answer: the open one under Agents, elsewhere the first that can be judged from its row. */
export const asked = (s) => s.screen === "agents" ? s.runs.find((r) => r.id === s.run && r.status === "needs") : ["home", "inbox"].includes(s.screen) ? s.runs.find((r) => r.status === "needs" && !r.mail) : undefined;

const head = (title, right = "") => `<header class="ah"><strong>${title}</strong><span class="ah-r">${right}</span></header>`;

function home(s) {
  const need = s.runs.filter((r) => r.status === "needs"), work = s.runs.filter((r) => r.status === "working"), rest = s.runs.filter((r) => r.status === "done" || r.status === "stopped" || r.status === "failed");
  const agenda = [...s.events.filter((e) => e.day <= 1).map((e) => ({ day: e.day, t: e.from, id: "e:" + e.id, html: `${icon("calendar")}<span>${esc(e.title)}</span><time>${clock(e.from)}</time>` })),
    ...s.tasks.filter((t) => t.status !== "done" && t.due !== null && t.due <= 1).map((t) => ({ day: Math.max(t.due, 0), t: 0, id: "a:" + t.id, html: `${circle(t.status)}<span>${esc(t.title)}</span>` }))].sort((a, b) => a.day - b.day || a.t - b.t);
  const line = (r) => `<button type="button" class="ar" data-f="r:${r.id}" data-do="run:${r.id}" data-k="run-${r.id}">${circle(r.status, "r:" + r.id)}<span class="ar-t">${esc(r.title)}</span><span class="ar-m">${r.note ?? WORD[r.status] ?? ""}</span>${ava(r.who)}</button>`;
  return `<div class="a-home"><div class="a-col">
    <p class="a-date">Monday 11 January</p><div data-lv="3" class="a-h1">Good morning.</div>
    <div data-lv="4" class="a-h2">Needs you <span class="n">${need.length || ""}</span></div>
    ${need.length ? need.map((r) => ask(r, r === asked(s))).join("") : `<p class="a-none">Nothing is waiting for you.</p>`}
    <div data-lv="4" class="a-h2" data-f="h:work">Agents at work</div>
    ${[...work, ...rest].map(line).join("")}
    </div><aside class="a-side"><div data-lv="4" class="a-h2">Agenda</div>${[0, 1].map((d) => `<div data-lv="5">${dayLabel(d)}</div>${agenda.filter((x) => x.day === d).map((x) => `<p class="ag" data-f="${x.id}">${x.html}</p>`).join("")}`).join("")}</aside>
    <form class="say" data-do-submit="say"><label class="sr" for="say-${s.uid}">Ask Based to do something</label><input id="say-${s.uid}" data-k="say" data-in="say" value="${esc(s.say)}" placeholder="Try: Buy milk tomorrow" autocomplete="off"><button class="send" aria-label="Add">${icon("up")}</button></form></div>`;
}

const ORDER = ["review", "progress", "open", "done"];
function tasks(s) {
  const tab = (id, label, ic) => `<button type="button" role="tab" aria-selected="${s.tasksView === id}" data-do="tasksView:${id}" data-k="tv-${id}">${icon(ic)}${label}</button>`;
  const body = s.tasksView === "list" ? `<div class="a-list" role="list">${ORDER.map((st) => {
    const l = s.tasks.filter((t) => t.status === st);
    return l.length ? `<div data-lv="4" class="grp" data-f="g:${st}">${circle(st)}${WORD[st]} <span class="n">${l.length}</span></div>${l.map((t) => `<div class="tr" role="listitem" data-f="t:${t.id}" data-done="${t.status === "done"}"><button type="button" class="tick-b" data-do="toggle:${t.id}" data-k="tk-${t.id}" aria-label="${t.status === "done" ? "Reopen" : "Complete"}: ${esc(t.title)}">${circle(t.status, "t:" + t.id)}</button><span class="tr-t">${esc(t.title)}</span><span class="tr-w">${ava(t.who)}${esc(t.who)}</span><span class="tr-p">${prio(t.prio)}</span><span class="tr-d">${t.due === null ? "" : dayLabel(t.due)}</span></div>`).join("")}` : "";
  }).join("")}</div>`
    : s.tasksView === "board" ? `<div class="a-board">${["open", "progress", "review", "done"].map((st) => {
      const l = s.tasks.filter((t) => t.status === st);
      return `<section class="bcol" data-drop="${st}"><div data-lv="4" class="grp">${circle(st)}${WORD[st]} <span class="n">${l.length}</span></div>${l.map((t) => `<article class="bc" data-f="t:${t.id}" data-drag="${t.id}" tabindex="0" data-k="bc-${t.id}" aria-label="${esc(t.title)}. ${WORD[t.status]}. Use the left and right arrow keys to move it."><strong>${esc(t.title)}</strong><span>${prio(t.prio)}</span><span>${ava(t.who)}${esc(t.who)}<em>${t.due === null ? "" : dayLabel(t.due)}</em></span></article>`).join("")}</section>`;
    }).join("")}</div>`
      : gantt(s.tasks.filter((t) => t.due !== null));
  return head("Tasks", `${s.tasks.filter((t) => t.status !== "done").length} open`) + `<div class="tabs2" role="tablist" aria-label="Views of the task list">${tab("list", "All tasks", "table")}${tab("board", "Board", "board")}${tab("gantt", "Gantt", "timeline")}</div>${body}`;
}

function gantt(list) {
  const from = -7, days = 28, x = (d) => ((d - from) / days) * 100;
  const weeks = [-7, 0, 7, 14];
  return `<div class="a-gantt" tabindex="0" role="group" aria-label="Timeline"><div class="gx">${weeks.map((w) => `<span style="left:${x(w)}%">${dayLabel(w === 0 ? 0 : w)}</span>`).join("")}<i class="gnow" style="left:${x(0.4)}%"></i></div>${list.map((t) => `<div class="gr"><div class="gb" data-f="t:${t.id}" data-s="${t.status}" style="left:${x(t.start)}%;width:${Math.max(3.5, x(t.due + 1) - x(t.start))}%"></div><span class="gl" style="left:calc(${x(t.due + 1)}% + 8px)">${circle(t.status, "t:" + t.id)}${esc(t.title)}</span></div>`).join("")}</div>`;
}

export const clock = (h) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
function calendar(s) {
  const H0 = 9, H1 = 18, y = (h) => ((h - H0) / (H1 - H0)) * 100;
  const p = s.parsed;
  return head("Calendar", "11 to 17 January 2027") + `<form class="quick" data-do-submit="quick"><label class="sr" for="q-${s.uid}">Quick entry</label><input id="q-${s.uid}" data-k="quick" data-in="quick" value="${esc(s.quick)}" placeholder="Lunch with Joe Wednesday 12:30 at Cafe Blue" autocomplete="off"><button class="ab" ${p?.ok ? "" : "disabled"}>Add<kbd>↵</kbd></button><p class="quick-p" data-parsed>${p ? p.html : "Type an event the way you would say it. English and German work."}</p></form>
  <div class="week"><div class="wk-h"><span></span>${[0, 1, 2, 3, 4].map((d) => `<strong data-today="${d === 0}">${d === 0 ? "Mon 11" : dayLabel(d === 1 ? 1 : d).replace("Tomorrow", "Tue 12").replace(" Jan", "")}</strong>`).join("")}</div>
  <div class="wk-b"><div class="hrs">${Array.from({ length: H1 - H0 }, (_, i) => `<span style="top:${y(H0 + i)}%">${clock(H0 + i)}</span>`).join("")}</div>${[0, 1, 2, 3, 4].map((d) => `<div class="dayc" data-today="${d === 0}">${d === 0 ? `<i class="nowl" style="top:${y(9.67)}%"></i>` : ""}${s.events.filter((e) => e.day === d && e.to > H0 && e.from < H1).map((e) => `<div class="ev" data-f="e:${e.id}" data-new="${!!e.fresh}" style="top:${y(Math.max(e.from, H0))}%;height:${Math.max(5.2, y(e.to) - y(e.from))}%"><strong>${esc(e.title)}</strong>${e.to - e.from >= 0.7 ? `<span>${clock(e.from)}${e.place ? ", " + esc(e.place) : ""}</span>` : ""}</div>`).join("")}</div>`).join("")}</div></div>`;
}

/** The search operators of the app that make sense with six sample mails. */
export function findMails(list, q) {
  const parts = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((m) => !m.archived && parts.every((w) => {
    const no = w.startsWith("-") && w.length > 1, t = no ? w.slice(1) : w;
    const hit = t.startsWith("from:") ? (m.from + " " + m.addr).toLowerCase().includes(t.slice(5)) : t === "has:attachment" ? !!m.file : t === "is:unread" ? !!m.unread : (m.from + " " + m.subject + " " + m.text.join(" ")).toLowerCase().includes(t);
    return no ? !hit : hit;
  }));
}
function mail(s) {
  const list = findMails(s.mails, s.q), m = s.mails.find((x) => x.id === s.mail && !x.archived);
  return head("Mail", `${s.mails.filter((x) => x.unread && !x.archived).length || "0"} unread`) + `<div class="a-mail"><div class="ml"><label class="ms">${icon("search")}<span class="sr">Search mail</span><input data-in="q" data-k="q" value="${esc(s.q)}" placeholder="from:lena or has:attachment" autocomplete="off"></label><div class="mls" data-scroll="mail">
  ${list.map((x) => `<button type="button" class="mr" data-f="m:${x.id}" data-do="mail:${x.id}" data-k="m-${x.id}" aria-pressed="${x.id === s.mail}" data-unread="${!!x.unread}"><strong>${esc(x.from)}</strong><time>${x.at}</time><span>${esc(x.subject)}</span></button>`).join("") || `<p class="a-none">No mail matches.</p>`}</div></div>
  <div class="mv">${m ? `<div class="mb">${btn("Archive", "archive:" + m.id, { key: "E", k: "mb-e" })}${btn(m.task ? "Task added" : "Make a task", "mailTask:" + m.id, { key: "T", k: "mb-t", disabled: m.task })}${btn(m.agent ? "Writer is on it" : "Assign to agent", "mailAgent:" + m.id, { key: "A", k: "mb-a", disabled: m.agent })}</div><div data-lv="3">${esc(m.subject)}</div><p class="mf">${ava(m.from)}<span><strong>${esc(m.from)}</strong>${esc(m.addr)}</span></p>${m.text.map((t) => `<p>${esc(t)}</p>`).join("")}${m.file ? `<p class="att">${icon("file")}${esc(m.file)}</p>` : ""}` : `<p class="a-none mid">Choose a conversation. J and K move, E archives.</p>`}</div></div>`;
}

function agents(s) {
  const cols = [["needs", "Needs you", ["needs"]], ["working", "Working", ["working"]], ["done", "Done", ["done", "stopped"]], ["failed", "Failed", ["failed"]]];
  const r = s.runs.find((x) => x.id === s.run) ?? s.runs[0];
  return head("Agents", `${s.runs.filter((x) => x.status === "needs").length} need you`) + `<div class="a-runs"><div class="rb">${cols.map(([id, label, st]) => { const l = s.runs.filter((x) => st.includes(x.status)); return `<section class="bcol"><div data-lv="4" class="grp">${circle(id)}${label} <span class="n">${l.length || ""}</span></div>${l.map((x) => `<button type="button" class="bc" data-f="r:${x.id}" data-do="run:${x.id}" data-k="rb-${x.id}" aria-pressed="${x.id === r.id}"><span class="who">${circle(x.status, "r:" + x.id)}${esc(x.who)}</span><strong>${esc(x.title)}</strong></button>`).join("")}</section>`; }).join("")}</div>
  <aside class="rd"><div data-lv="3">${esc(r.title)}</div><p class="rs">${circle(r.status)}${esc(r.who)}, ${(WORD[r.status] ?? "").toLowerCase()}</p>${r.mail ? `<blockquote>${esc(r.detail)}</blockquote>` : `<p>${esc(r.detail)}</p>`}
  ${r.status === "needs" ? `<p class="rw">${esc(r.who)} ${esc(r.wants)}.</p><span class="ask-b">${btn("Deny", "deny:" + r.id, { key: "D", k: "deny-" + r.id })}${btn("Allow", "allow:" + r.id, { key: "Y", cls: "blue", k: "allow-" + r.id })}</span>` : r.status === "failed" ? btn("Retry", "retry:" + r.id, { key: "R", k: "retry" }) : ""}
  <div data-lv="4">Steps</div><ol class="steps">${r.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></aside></div>`;
}

const DB = [["table", "Table", "table"], ["board", "Board", "board"], ["timeline", "Timeline", "timeline"], ["gallery", "Gallery", "gallery"], ["chart", "Chart", "chart"]];
function database(s) {
  const P = s.posts, tag = (c) => `<span class="tag">${c}</span>`;
  const V = {
    table: () => `<div class="dbt"><div class="dbh"><span>Name</span><span>Status</span><span>Channel</span><span>Publish</span><span>Words</span></div>${P.map((p) => `<div class="dbr" data-f="p:${p.id}"><strong>${esc(p.title)}</strong><span>${circle(p.status)}${WORD[p.status]}</span><span>${tag(p.channel)}</span><span>${dayLabel(p.day)}</span><span class="num">${p.words}</span></div>`).join("")}<div class="dbr sum"><span></span><span></span><span></span><span>Sum</span><span class="num">${P.reduce((a, p) => a + p.words, 0)}</span></div></div>`,
    board: () => `<div class="a-board three">${["open", "progress", "done"].map((st) => `<section class="bcol"><div data-lv="4" class="grp">${circle(st)}${WORD[st]} <span class="n">${P.filter((p) => p.status === st).length}</span></div>${P.filter((p) => p.status === st).map((p) => `<div class="bc" data-f="p:${p.id}"><strong>${esc(p.title)}</strong><span>${tag(p.channel)}<em>${dayLabel(p.day)}</em></span></div>`).join("")}</section>`).join("")}</div>`,
    timeline: () => { const x = (d) => ((d + 7) / 28) * 100; return `<div class="a-gantt" tabindex="0" role="group" aria-label="Timeline"><div class="gx">${[-7, 0, 7, 14].map((w) => `<span style="left:${x(w)}%">${dayLabel(w)}</span>`).join("")}<i class="gnow" style="left:${x(0.4)}%"></i></div>${P.map((p) => `<div class="gr"><div class="gb chip" data-f="p:${p.id}" style="left:${x(Math.max(-7, p.day - p.words / 400))}%;width:${Math.max(3.5, (p.words / 400 / 28) * 100)}%"></div><span class="gl${x(p.day) > 62 ? " lft" : ""}" style="${x(p.day) > 62 ? `right:calc(${100 - x(Math.max(-7, p.day - p.words / 400))}% + 8px)` : `left:calc(${x(Math.max(-7, p.day - p.words / 400)) + Math.max(3.5, (p.words / 400 / 28) * 100)}% + 8px)`}">${circle(p.status)}${esc(p.title)}</span></div>`).join("")}</div>`; },
    gallery: () => `<div class="gal">${P.map((p) => `<div class="bc" data-f="p:${p.id}"><i class="cov" data-ch="${p.channel[0]}"></i><strong>${esc(p.title)}</strong><span>${tag(p.channel)}</span></div>`).join("")}</div>`,
    chart: () => { const by = {}; for (const p of P) (by[p.channel] ??= []).push(p); const max = Math.max(...Object.values(by).map((l) => l.reduce((a, p) => a + p.words, 0))); return `<div class="cht">${Object.entries(by).map(([c, l]) => `<div class="cc"><b>${l.reduce((a, p) => a + p.words, 0)}</b><div class="cb">${l.map((p) => `<i data-f="p:${p.id}" title="${esc(p.title)}: ${p.words} words" style="height:${(p.words / max) * 100}%"></i>`).join("")}</div><span>${c}</span></div>`).join("")}</div>`; },
  };
  return head("Content plan", `${P.length} pages`) + `<div class="tabs2" role="tablist" aria-label="Views of the content plan">${DB.map(([id, l, ic]) => `<button type="button" role="tab" aria-selected="${s.dbView === id}" data-do="dbView:${id}" data-k="dv-${id}">${icon(ic)}${l}</button>`).join("")}</div>${V[s.dbView]()}`;
}

const BLOCKS = [["h2", "Heading"], ["todo", "To-do"], ["list", "Bulleted list"], ["toggle", "Toggle"], ["quote", "Quote"], ["code", "Code"]];
function page() {
  return head("Launch plan", "Edited just now") + `<div class="doc" data-doc><div data-lv="3" class="doc-t">Launch plan</div><p data-b="p">The new shop goes live on <strong>Tuesday, 2 March</strong>. Everything that has to be true by then is on this page.</p>
  <div data-lv="4" data-b="h2">Before the launch</div>
  ${[["Pick the payment provider", 1], ["Photos of all 48 products", 1], ["Test an order from three countries", 0]].map(([t, d]) => `<label class="todo" data-b="todo"><input type="checkbox"${d ? " checked" : ""}><span>${t}</span></label>`).join("")}
  <div class="line" contenteditable="plaintext-only" role="textbox" aria-label="Write here. Type a slash for blocks." data-line data-ph="Click here and type / for blocks"></div>
  <ul class="slash" data-slash hidden role="listbox" aria-label="Blocks">${BLOCKS.map(([k, l]) => `<li role="option" data-block="${k}">${l}</li>`).join("")}</ul></div>`;
}

function inbox(s) {
  const rows = [...s.runs].sort((a, b) => (b.status === "needs") - (a.status === "needs"));
  return head("Inbox", `${s.runs.filter((r) => r.status === "needs").length} need you`) + `<div class="a-in">${rows.map((r) => r.status === "needs" ? ask(r, r === asked(s)) : `<button type="button" class="ar" data-f="r:${r.id}" data-do="run:${r.id}" data-k="in-${r.id}">${circle(r.status, "r:" + r.id)}<span class="ar-t">${esc(r.title)}</span><span class="ar-m">${WORD[r.status] ?? ""}</span>${ava(r.who)}</button>`).join("")}</div>`;
}

function library() {
  const rows = [["page", "Launch plan", "Page", "Just now"], ["database", "Content plan", "Database", "Today"], ["tasks", "Tasks", "Database", "Yesterday"]];
  return head("Library", `${rows.length} items`) + `<div class="dbt lib"><div class="dbh"><span>Name</span><span>Type</span><span>Edited</span></div>${rows.map(([to, name, type, at]) => `<button type="button" class="dbr" data-do="go:${to}" data-k="lib-${to}"><strong>${icon(type === "Page" ? "page" : "table")}${name}</strong><span>${type}</span><span>${at}</span></button>`).join("")}</div>`;
}

export const SCREENS = { home, inbox, tasks, calendar, mail, agents, library, database, page };
const NAV = [["home", "Home", "home"], ["inbox", "Inbox", "inbox"], ["tasks", "Tasks", "tasks"], ["calendar", "Calendar", "calendar"], ["mail", "Mail", "mail"], ["agents", "Agents", "agents"], ["library", "Library", "library"]];
const PAGES = [["page", "Launch plan", "page"], ["database", "Content plan", "table"]];
const KEYS = { home: "H", inbox: "I", tasks: "T", calendar: "D", mail: "M", agents: "A", library: "L" };

export function paletteItems(s) {
  const q = (s.palette ?? "").toLowerCase();
  const all = [...NAV.map(([id, l, ic]) => ({ l, k: "Area", ic, go: id })), ...PAGES.map(([id, l, ic]) => ({ l, k: "Page", ic, go: id })), ...s.tasks.map((t) => ({ l: t.title, k: "Task", ic: "tasks", go: "tasks" })), ...s.mails.filter((m) => !m.archived).map((m) => ({ l: m.subject, k: "Mail", ic: "mail", go: "mail", id: m.id })), ...s.events.filter((e) => e.title !== "Standup").map((e) => ({ l: e.title, k: "Event", ic: "calendar", go: "calendar" }))];
  return all.filter((x) => x.l.toLowerCase().includes(q)).slice(0, 7);
}
function palette(s) {
  const items = paletteItems(s);
  return `<div class="pal" role="dialog" aria-label="Search"><label>${icon("search")}<span class="sr">Search everything</span><input data-in="palette" data-k="palette" value="${esc(s.palette)}" placeholder="Search tasks, mail, pages" autocomplete="off"></label><div>${items.map((x, i) => `<button type="button" class="pi" data-on="${i === (s.pi ?? 0)}" data-do="open:${x.go}:${x.id ?? ""}">${icon(x.ic)}<span>${esc(x.l)}</span><em>${x.k}</em></button>`).join("") || `<p class="a-none">Nothing found.</p>`}</div></div>`;
}

/** The whole window. `bare`: without the sidebar, for product pages that show one area. */
export function app(s) {
  const n = { inbox: s.runs.filter((r) => r.status === "needs").length, mail: s.mails.filter((m) => m.unread && !m.archived).length };
  const item = ([id, label, ic]) => `<button type="button" class="nv" data-do="go:${id}" data-k="nv-${id}"${s.screen === id ? ' aria-current="page"' : ""}>${icon(ic)}<span>${label}</span>${n[id] ? `<b>${n[id]}</b>` : ""}${KEYS[id] ? `<kbd>G ${KEYS[id]}</kbd>` : ""}</button>`;
  return `${s.bare ? "" : `<nav class="a-nav" aria-label="Areas of the demo"><button type="button" class="nv find" data-do="find" data-k="find">${icon("search")}<span>Search</span><kbd>⌘K</kbd></button>${NAV.map(item).join("")}${PAGES.map((x, i) => `<div data-lv="5">${i ? "Recent" : "Favorites"}</div>${item(x)}`).join("")}<p class="syn"><i></i>Sample data</p></nav>`}
  <div class="a-main" data-scroll="main-${s.screen}" data-screen="${s.screen}">${SCREENS[s.screen](s)}</div>${s.palette !== null ? palette(s) : ""}${s.toast ? `<p class="toast" role="status">${circle(s.toast.kind)}<span>${esc(s.toast.text)}</span>${s.toast.undo ? btn("Undo", "undo", { k: "undo", key: "Z" }) : ""}</p>` : ""}`;
}
