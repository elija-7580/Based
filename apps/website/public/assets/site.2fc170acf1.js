// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
const M = {};
M["world"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sample data for the small copy of Based on the website. Everything here is made up. The demo lives on one fixed
// day (Monday, 11 January 2027, 09:40), so the page the server sends and the page the browser draws are the same.

const NOW = () => new Date(2027, 0, 11, 9, 40).getTime();
const DAY = 86_400_000;

/** Day offset from "today" → "Today", "Tomorrow", "Thu 14 Jan". */
function dayLabel(offset) {
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  if (offset === -1) return "Yesterday";
  const d = new Date(NOW() + offset * DAY);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]}`;
}
const dayOffset = (ms) => Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(NOW()).setHours(0, 0, 0, 0)) / DAY);

function world() {
  return {
    screen: "home",
    tasksView: "list",
    dbView: "table",
    mail: "offer",
    run: "wiki",
    q: "",
    palette: null,
    toast: null, past: [],
    quick: "",
    say: "",
    tasks: [
      { id: "offer", title: "Send the offer to Harbour Café", status: "review", prio: "Urgent", due: 3, start: 0, project: "Harbour Café website", who: "Writer" },
      { id: "form", title: "Reservations form: errors", status: "progress", prio: "High", due: 2, start: -3, project: "Harbour Café website", who: "Lena" },
      { id: "talks", title: "Interview five customers", status: "progress", prio: "High", due: 8, start: -4, project: "Spring launch", who: "Mara" },
      { id: "clause", title: "Check clause 7 of the contract", status: "open", prio: "Urgent", due: 1, start: 1, project: "Studio operations", who: "Ann" },
      { id: "menu", title: "Menu page with seasonal dishes", status: "open", prio: "High", due: 9, start: 4, project: "Harbour Café website", who: "Lena", after: "form" },
      { id: "prices", title: "Price list for the shop", status: "open", prio: "Medium", due: 18, start: 14, project: "Spring launch", who: "Ann" },
      { id: "invoices", title: "Collect invoices for December", status: "done", prio: "Medium", due: -4, start: -6, project: "Studio operations", who: "Researcher" },
    ],
    runs: [
      { id: "wiki", title: "Move 14 old wiki pages to the Trash", who: "Main agent", status: "needs", wants: "wants to trash pages", detail: "14 pages nobody has opened since March. They stay in the Trash until you empty it.", steps: ["Listed 212 wiki pages", "Compared the last opened dates", "Waits for your answer"] },
      { id: "reply", title: "Reply to Priya with the final offer", who: "Writer", status: "working", wants: "wants to send a mail", mail: true, detail: "Hi Priya, the final offer is attached: menu page and reservations now, the shop later. Would Tuesday at 10:00 work for the timeline?", steps: ["Read the conversation with Priya", "Found the offer in Drive", "Looked up free time on Tuesday", "Wrote the reply"] },
      { id: "booking", title: "Compare three booking systems", who: "Researcher", status: "working", detail: "Reads the pricing pages and writes a table.", steps: ["Opened 9 pages", "Writing the comparison"] },
      { id: "brief", title: "Morning briefing", who: "Main agent", status: "done", detail: "Two things need you, three meetings, one task is due tomorrow.", steps: ["Read calendar, tasks and mail", "Wrote the briefing"] },
      { id: "domain", title: "Check the domain renewal", who: "Researcher", status: "failed", detail: "The page asked for a login.", steps: ["Opened the registrar", "Stopped at the login page"] },
    ],
    mails: [
      { id: "offer", from: "Priya Raman", addr: "priya@harbour.example", subject: "Can you send the offer by Thursday?", at: "09:22", unread: true, file: "Menu-spring.pdf", text: ["Hi Ann,", "We talked it through and would like to go ahead with the new site. Could you send me the final offer by Thursday? We need the menu page and online reservations, the shop can wait.", "Priya"] },
      { id: "contract", from: "Jonas Weber", addr: "jonas@atelier.example", subject: "Contract draft v3", at: "08:28", unread: true, file: "Contract-v3.docx", text: ["Dear Ann,", "Please find my comments on the third draft. Clause 7 still needs a second look from your side.", "Jonas"] },
      { id: "offsite", from: "Mara Lindqvist", addr: "mara@studio.example", subject: "Offsite planning", at: "07:40", text: ["Hi all,", "I booked the house by the lake, 4 to 6 March. Please tell me by Friday whether you can make it.", "Mara"] },
      { id: "notes", from: "Lena Hoffmann", addr: "lena@studio.example", subject: "Interview notes, round two", at: "06:10", text: ["Hi Ann,", "Two people got stuck at the import step, both for the same reason. Notes are on the project page.", "Lena"] },
      { id: "photos", from: "Tomás Ortega", addr: "tomas@studio.example", subject: "Photos for the case study", at: "Yesterday", file: "Selection.zip", text: ["Hi Ann,", "I uploaded the selection to the shared folder. The first six are my favourites.", "Tomás"] },
      { id: "room", from: "Ines Kowalski", addr: "ines@verein.example", subject: "Room for the workshop on 2 February", at: "Yesterday", text: ["Hi Ann,", "The big room is free that day. Do you need the projector?", "Ines"] },
    ],
    events: [
      { id: "s0", title: "Standup", day: 0, from: 9.5, to: 9.75 }, { id: "s1", title: "Standup", day: 1, from: 9.5, to: 9.75 },
      { id: "s2", title: "Standup", day: 2, from: 9.5, to: 9.75 }, { id: "s3", title: "Standup", day: 3, from: 9.5, to: 9.75 }, { id: "s4", title: "Standup", day: 4, from: 9.5, to: 9.75 },
      { id: "review", title: "Design review", day: 0, from: 11, to: 12 },
      { id: "focus", title: "Focus time", day: 3, from: 10, to: 12 },
      { id: "interview", title: "Interview, customer 3", day: 3, from: 14, to: 15 },
      { id: "workshop", title: "Workshop prep", day: 4, from: 10, to: 11.5 },
      { id: "dentist", title: "Dentist", day: 1, from: 16, to: 16.75 },
    ],
    posts: [
      { id: "p1", title: "Why we rebuilt our shop in public", status: "progress", channel: "Blog", day: 3, who: "Ann", words: 1200 },
      { id: "p2", title: "Five shortcuts for faster notes", status: "done", channel: "Newsletter", day: -5, who: "Lena", words: 450 },
      { id: "p3", title: "Harbour Café: before and after", status: "progress", channel: "Case study", day: 17, who: "Tomás", words: 900 },
      { id: "p4", title: "How we run a week", status: "open", channel: "Blog", day: 10, who: "Ann", words: 1000 },
      { id: "p5", title: "Behind the menu photos", status: "progress", channel: "Instagram", day: 8, who: "Tomás", words: 120 },
      { id: "p6", title: "Opening hours in winter", status: "done", channel: "Instagram", day: -6, who: "Mara", words: 60 },
      { id: "p7", title: "Reader questions, January", status: "open", channel: "Newsletter", day: 14, who: "Lena", words: 600 },
    ],
  };
}

return { NOW, dayLabel, dayOffset, world };
})();
M["views"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The small copy of Based, drawn as HTML strings. The build script calls these functions to put the first state into
// the page, the browser calls the same functions after every action. `data-f` names a thing that keeps its identity
// between two states (client/morph.js moves it), `data-do` names the action behind a control.
const { dayLabel } = M["world"];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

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
const icon = (n) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="${ICONS[n] ?? ICONS.page}"/></svg>`;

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
const circle = (status, id) => { const k = KIND[status] ?? "open"; return `<svg class="circle" data-s="${k}"${id ? ` data-c="${id}"` : ""} viewBox="0 0 16 16" aria-hidden="true">${DRAW[k]}</svg>`; };
const WORD = { open: "Not started", progress: "In progress", review: "In review", done: "Completed", working: "Working", needs: "Needs you", failed: "Failed", stopped: "Stopped" };

const ava = (n) => `<span class="ava" aria-hidden="true">${esc(n[0])}</span>`;
const prio = (p) => `<span class="prio" data-p="${p}"><i></i><i></i><i></i></span>${p}`;
const btn = (label, action, { key, cls = "", k, disabled } = {}) => `<button type="button" class="ab ${cls}" data-do="${action}"${k ? ` data-k="${k}"` : ""}${disabled ? " disabled" : ""}>${label}${key ? `<kbd>${key}</kbd>` : ""}</button>`;

/** One request. A mail is read before it goes out, so its row only leads to the text. Only the first carries the blue button and the keys. */
const ask = (r, first) => `<div class="ask" data-f="r:${r.id}">
  ${circle(r.status, "r:" + r.id)}<button type="button" class="ask-t" data-do="run:${r.id}" data-k="ask-${r.id}"><strong>${esc(r.title)}</strong><span>${esc(r.who)} ${esc(r.wants)}</span></button>
  <span class="ask-b">${r.mail ? btn("Review", "run:" + r.id, { k: "rev-" + r.id }) : btn("Deny", "deny:" + r.id, { key: first ? "D" : "", k: "deny-" + r.id }) + btn("Allow", "allow:" + r.id, { key: first ? "Y" : "", cls: first ? "blue" : "", k: "allow-" + r.id })}</span></div>`;
/** The request Y and D answer: the open one under Agents, elsewhere the first that can be judged from its row. */
const asked = (s) => s.screen === "agents" ? s.runs.find((r) => r.id === s.run && r.status === "needs") : ["home", "inbox"].includes(s.screen) ? s.runs.find((r) => r.status === "needs" && !r.mail) : undefined;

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

const clock = (h) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
function calendar(s) {
  const H0 = 9, H1 = 18, y = (h) => ((h - H0) / (H1 - H0)) * 100;
  const p = s.parsed;
  return head("Calendar", "11 to 17 January 2027") + `<form class="quick" data-do-submit="quick"><label class="sr" for="q-${s.uid}">Quick entry</label><input id="q-${s.uid}" data-k="quick" data-in="quick" value="${esc(s.quick)}" placeholder="Lunch with Joe Wednesday 12:30 at Cafe Blue" autocomplete="off"><button class="ab" ${p?.ok ? "" : "disabled"}>Add<kbd>↵</kbd></button><p class="quick-p" data-parsed>${p ? p.html : "Type an event the way you would say it. English and German work."}</p></form>
  <div class="week"><div class="wk-h"><span></span>${[0, 1, 2, 3, 4].map((d) => `<strong data-today="${d === 0}">${d === 0 ? "Mon 11" : dayLabel(d === 1 ? 1 : d).replace("Tomorrow", "Tue 12").replace(" Jan", "")}</strong>`).join("")}</div>
  <div class="wk-b"><div class="hrs">${Array.from({ length: H1 - H0 }, (_, i) => `<span style="top:${y(H0 + i)}%">${clock(H0 + i)}</span>`).join("")}</div>${[0, 1, 2, 3, 4].map((d) => `<div class="dayc" data-today="${d === 0}">${d === 0 ? `<i class="nowl" style="top:${y(9.67)}%"></i>` : ""}${s.events.filter((e) => e.day === d && e.to > H0 && e.from < H1).map((e) => `<div class="ev" data-f="e:${e.id}" data-new="${!!e.fresh}" style="top:${y(Math.max(e.from, H0))}%;height:${Math.max(5.2, y(e.to) - y(e.from))}%"><strong>${esc(e.title)}</strong>${e.to - e.from >= 0.7 ? `<span>${clock(e.from)}${e.place ? ", " + esc(e.place) : ""}</span>` : ""}</div>`).join("")}</div>`).join("")}</div></div>`;
}

/** The search operators of the app that make sense with six sample mails. */
function findMails(list, q) {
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

const SCREENS = { home, inbox, tasks, calendar, mail, agents, library, database, page };
const NAV = [["home", "Home", "home"], ["inbox", "Inbox", "inbox"], ["tasks", "Tasks", "tasks"], ["calendar", "Calendar", "calendar"], ["mail", "Mail", "mail"], ["agents", "Agents", "agents"], ["library", "Library", "library"]];
const PAGES = [["page", "Launch plan", "page"], ["database", "Content plan", "table"]];
const KEYS = { home: "H", inbox: "I", tasks: "T", calendar: "D", mail: "M", agents: "A", library: "L" };

function paletteItems(s) {
  const q = (s.palette ?? "").toLowerCase();
  const all = [...NAV.map(([id, l, ic]) => ({ l, k: "Area", ic, go: id })), ...PAGES.map(([id, l, ic]) => ({ l, k: "Page", ic, go: id })), ...s.tasks.map((t) => ({ l: t.title, k: "Task", ic: "tasks", go: "tasks" })), ...s.mails.filter((m) => !m.archived).map((m) => ({ l: m.subject, k: "Mail", ic: "mail", go: "mail", id: m.id })), ...s.events.filter((e) => e.title !== "Standup").map((e) => ({ l: e.title, k: "Event", ic: "calendar", go: "calendar" }))];
  return all.filter((x) => x.l.toLowerCase().includes(q)).slice(0, 7);
}
function palette(s) {
  const items = paletteItems(s);
  return `<div class="pal" role="dialog" aria-label="Search"><label>${icon("search")}<span class="sr">Search everything</span><input data-in="palette" data-k="palette" value="${esc(s.palette)}" placeholder="Search tasks, mail, pages" autocomplete="off"></label><div>${items.map((x, i) => `<button type="button" class="pi" data-on="${i === (s.pi ?? 0)}" data-do="open:${x.go}:${x.id ?? ""}">${icon(x.ic)}<span>${esc(x.l)}</span><em>${x.k}</em></button>`).join("") || `<p class="a-none">Nothing found.</p>`}</div></div>`;
}

/** The whole window. `bare`: without the sidebar, for product pages that show one area. */
function app(s) {
  const n = { inbox: s.runs.filter((r) => r.status === "needs").length, mail: s.mails.filter((m) => m.unread && !m.archived).length };
  const item = ([id, label, ic]) => `<button type="button" class="nv" data-do="go:${id}" data-k="nv-${id}"${s.screen === id ? ' aria-current="page"' : ""}>${icon(ic)}<span>${label}</span>${n[id] ? `<b>${n[id]}</b>` : ""}${KEYS[id] ? `<kbd>G ${KEYS[id]}</kbd>` : ""}</button>`;
  return `${s.bare ? "" : `<nav class="a-nav" aria-label="Areas of the demo"><button type="button" class="nv find" data-do="find" data-k="find">${icon("search")}<span>Search</span><kbd>⌘K</kbd></button>${NAV.map(item).join("")}${PAGES.map((x, i) => `<div data-lv="5">${i ? "Recent" : "Favorites"}</div>${item(x)}`).join("")}<p class="syn"><i></i>Sample data</p></nav>`}
  <div class="a-main" data-scroll="main-${s.screen}" data-screen="${s.screen}">${SCREENS[s.screen](s)}</div>${s.palette !== null ? palette(s) : ""}${s.toast ? `<p class="toast" role="status">${circle(s.toast.kind)}<span>${esc(s.toast.text)}</span>${s.toast.undo ? btn("Undo", "undo", { k: "undo", key: "Z" }) : ""}</p>` : ""}`;
}

return { esc, icon, circle, WORD, asked, clock, findMails, SCREENS, paletteItems, app };
})();
M["act"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// What happens in the small copy of Based when somebody uses it. Pure: `act` changes the state object and returns the
// steps that follow later ({ in: ms, do: [name, arg] }). The sentence parser is the one from the app
// (apps/web/src/calendar/quickEntry.ts), handed in by the caller.
const { NOW, dayLabel, dayOffset } = M["world"];
const { clock, esc, findMails, paletteItems, circle } = M["views"];

const ASKS = /^(ask|write|draft|research|compare|summari[sz]e|find|check|collect|prepare|schreib|recherchier|vergleich|fass)\b/i;

function readSentence(parse, text) {
  const t = text.trim();
  if (!t) return null;
  const e = parse(t, NOW());
  if (e.kind !== "event" || !e.title) return e.kind === "jump" ? { ok: false, html: `Jumps to ${dayLabel(dayOffset(e.startMs))}.` } : null;
  const dated = e.title.trim().toLowerCase() !== t.toLowerCase();
  const from = new Date(e.startMs), to = new Date(e.endMs);
  const h = (d) => d.getHours() + d.getMinutes() / 60;
  const day = dayOffset(e.startMs);
  const bits = [dayLabel(day), e.allDay ? "all day" : `${clock(h(from))} to ${clock(h(to))}`, e.location && `at ${e.location}`, e.recurrence && "repeats"].filter(Boolean);
  return { ok: true, dated, title: e.title, day, allDay: e.allDay, from: h(from), to: Math.max(h(to), h(from) + 0.25), place: e.location, repeats: !!e.recurrence, html: `<strong>${esc(e.title)}</strong> ${esc(bits.join(", "))}` };
}

let n = 0;
const id = (p) => `${p}${++n}`;

function act(s, name, arg, parse) {
  const run = s.runs.find((r) => r.id === arg), task = s.tasks.find((t) => t.id === arg), mail = s.mails.find((m) => m.id === arg);
  const say = (kind, text, undo) => { if (undo) s.past.push(undo); s.toast = { kind, text, undo: undo || null }; return { in: 5200, do: ["hush", s.toast] }; };
  switch (name) {
    case "hush": if (s.toast === arg) s.toast = null; return [];
    case "go": s.screen = arg; s.palette = null; return [];
    case "tasksView": s.tasksView = arg; return [];
    case "dbView": s.dbView = arg; return [];
    case "run": s.run = arg; if (!s.bare || s.bare === "agents") s.screen = "agents"; return [];
    case "mail": s.mail = arg; if (mail) mail.unread = false; return [];
    case "arrive": if (run?.status === "working") run.status = "needs"; return [];
    case "allow": {
      if (run?.status !== "needs") return [];
      run.status = "working"; run.note = run.mail ? "Sending" : "Moving"; run.steps = [...run.steps, "You said yes"];
      return [{ in: 1100, do: ["finish", arg] }];
    }
    case "finish": {
      if (run?.status !== "working") return [];
      run.status = "done"; run.note = run.done ?? (run.mail ? "Sent 09:41" : "Done"); run.steps = [...run.steps, run.mail ? "Sent the mail" : "Finished"];
      const t = run.id === "reply" && s.tasks.find((x) => x.id === "offer");
      if (t) t.status = "done";
      return [say("done", run.mail ? "Sent to Priya. The task is done too." : `${run.title}: done`, { run: run.id, task: t ? "review" : null })];
    }
    case "deny": {
      if (run?.status !== "needs") return [];
      run.status = "stopped"; run.note = "You said no"; run.steps = [...run.steps, "You said no"];
      return [say("stopped", "Denied. Nothing was changed.", { run: run.id })];
    }
    case "undo": {
      const u = s.past.pop(); s.toast = null;
      if (!u) return [];
      const r = s.runs.find((x) => x.id === u.run);
      if (r) { r.status = "needs"; delete r.note; r.steps = r.steps.filter((x) => !/^(You said|Sent the|Finished)/.test(x)); }
      if (u.task) s.tasks.find((x) => x.id === "offer").status = u.task;
      if (u.mail) { s.mails.find((x) => x.id === u.mail).archived = false; s.mail = u.mail; }
      return [];
    }
    case "retry": if (run) { run.status = "working"; run.detail = "Second try, with the login you saved."; run.done = "Renewal is on 3 May"; return [{ in: 1800, do: ["finish", arg] }]; } return [];
    case "toggle": if (task) { task.before = task.status === "done" ? undefined : task.status; task.status = task.status === "done" ? "open" : "done"; } return [];
    case "move": { const [t, to] = arg; const x = s.tasks.find((y) => y.id === t); if (x) { x.status = to; s.tasks = [x, ...s.tasks.filter((y) => y !== x)]; } return []; }
    case "archive": {
      if (!mail) return [];
      const list = findMails(s.mails, s.q), i = list.indexOf(mail);
      mail.archived = true; mail.unread = false; s.mail = (list[i + 1] ?? list[i - 1])?.id ?? null;
      return [say("done", "Archived", { mail: mail.id })];
    }
    case "mailTask": if (mail && !mail.task) { mail.task = true; s.tasks = [{ id: id("t"), title: mail.subject.replace(/\?$/, ""), status: "open", prio: "High", due: 3, start: 0, project: "Inbox", who: "Ann" }, ...s.tasks]; return [say("open", "Task added, linked to this mail")]; } return [];
    case "mailAgent": if (mail && !mail.agent) {
      mail.agent = true; const r = id("r");
      s.runs = [{ id: r, title: `Reply to ${mail.from.split(" ")[0]}: ${mail.subject}`, who: "Writer", status: "working", wants: "wants to send a mail", mail: false, detail: "A draft is written from the conversation. It waits for you before it goes out.", done: "Sent 09:44", steps: ["Read the conversation"] }, ...s.runs];
      return [say("working", "Writer drafts a reply"), { in: 2600, do: ["arrive", r] }];
    } return [];
    case "find": s.palette = ""; s.pi = 0; return [];
    case "close": s.palette = null; return [];
    case "pick": { const l = paletteItems(s); s.pi = l.length ? ((s.pi ?? 0) + arg + l.length) % l.length : 0; return []; }
    case "choose": { const x = paletteItems(s)[s.pi ?? 0]; return x ? act(s, "open", `${x.go}:${x.id ?? ""}`, parse) : []; }
    case "open": { const [go, x] = arg.split(":"); s.palette = null; s.screen = go; if (go === "mail" && x) s.mail = x; return []; }
    case "type": { const [k, v] = arg; s[k] = v; if (k === "quick") s.parsed = readSentence(parse, v); if (k === "palette") s.pi = 0; return []; }
    case "quick": {
      const p = readSentence(parse, s.quick);
      if (!p?.ok) return [];
      s.quick = ""; s.parsed = null;
      const from = p.allDay ? 9 : p.from;
      s.events = [...s.events.map((e) => ({ ...e, fresh: false })), { id: id("e"), title: p.title, day: p.day, from, to: p.allDay ? 9.5 : p.to, place: p.place, fresh: true }];
      return [say("done", p.day >= 0 && p.day <= 4 ? `${p.title}: ${dayLabel(p.day)}` : `${p.title}: ${dayLabel(p.day)}, outside this week`)];
    }
    case "say": {
      const text = s.say.trim(); s.say = "";
      if (!text) return [];
      if (ASKS.test(text)) {
        const r = id("r");
        s.runs = [{ id: r, title: text, who: /write|draft|schreib/i.test(text) ? "Writer" : "Researcher", status: "working", detail: "This is the small copy on the website, so no model runs here. In the app this is where the result and its sources stand.", done: "Demo result", steps: ["Took the task"] }, ...s.runs];
        return [say("working", "An agent took it"), { in: 3000, do: ["finish", r] }];
      }
      const p = readSentence(parse, text);
      if (p?.ok && p.dated && !p.allDay) { s.events = [...s.events, { id: id("e"), title: p.title, day: p.day, from: p.from, to: p.to, place: p.place, fresh: true }]; return [say("done", `Event added: ${p.title}, ${dayLabel(p.day)} ${clock(p.from)}`)]; }
      const due = p?.dated ? p.day : null, title = p?.dated ? p.title : text;
      s.tasks = [{ id: id("t"), title, status: "open", prio: "Medium", due, start: due === null ? 0 : Math.min(0, due), project: "Private", who: "Ann" }, ...s.tasks];
      return [say("open", `Task added: ${title}${due === null ? "" : ", " + dayLabel(due).replace(/^T/, "t")}`)];
    }
    default: return [];
  }
}


return { circle, readSentence, act };
})();
M["scenes"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Small scenes that explain one thing each. Same idea as the demo: a pure function from state to HTML, things with a
// name (`data-f`) keep their identity between two states.
const { circle, esc, icon } = M["views"];

/** One mail from Priya, followed until it is answered. `step` 0 to 4. */
function story(step) {
  const st = ["open", "open", "working", "needs", "done"][step];
  const obj = {
    0: `<div class="st-mail" data-f="o"><span class="ava">P</span><div><strong>Can you send the offer by Thursday?</strong><p>Priya Raman, 09:22</p><p class="st-q">We need the menu page and online reservations, the shop can wait.</p></div></div>`,
    1: `<div class="st-row" data-f="o">${circle("open", "o")}<strong>Send the offer to Harbour Café</strong><span>Urgent</span><span>Thu 14 Jan</span></div>`,
    2: `<div class="st-row" data-f="o">${circle("working", "o")}<strong>Send the offer to Harbour Café</strong><span>Writer</span><span>Working</span></div>`,
    3: `<div class="st-ask" data-f="o"><p class="st-w">${circle("needs", "o")}<strong>Writer wants to send a mail</strong></p><blockquote>Hi Priya, the final offer is attached: menu page and reservations now, the shop later. Would Tuesday at 10:00 work for the timeline?</blockquote><p class="st-b"><button type="button" class="ab" data-story="no">Deny<kbd>D</kbd></button><button type="button" class="ab blue" data-story="yes">Allow<kbd>Y</kbd></button></p></div>`,
    4: `<div class="st-row" data-f="o">${circle("done", "o")}<strong>Send the offer to Harbour Café</strong><span>Sent 09:41</span></div>`,
  }[step];
  const around = {
    0: `<p class="st-at">${icon("mail")}Mail</p>`,
    1: `<p class="st-at">${icon("tasks")}Tasks, Harbour Café website</p>`,
    2: `<p class="st-at">${icon("agents")}Agents</p>`,
    3: `<p class="st-at">${icon("inbox")}Inbox</p>`,
    4: `<p class="st-at">${icon("tasks")}Tasks, Harbour Café website</p>`,
  }[step];
  const below = {
    0: `<div class="st-dim"><p><strong>Jonas Weber</strong>Contract draft v3</p><p><strong>Mara Lindqvist</strong>Offsite planning</p></div>`,
    1: `<div class="st-dim"><p>${circle("progress")}Reservations form: errors</p><p>${circle("open")}Menu page with seasonal dishes</p></div>`,
    2: `<ol class="st-steps"><li>Read the conversation with Priya</li><li>Found the offer in Drive</li><li>Looked up free time on Tuesday</li></ol>`,
    3: `<p class="st-hint">Nothing has left your server yet.</p>`,
    4: `<div class="st-dim on"><p>${icon("mail")}Reply is in the conversation</p><p>${icon("person")}Priya Raman, last contact today</p><p>${icon("page")}Run with every step, for later</p></div>`,
  }[step];
  return `<div class="st" data-s="${st}">${around}${obj}${below}</div>`;
}

/** A plan with dependencies. `t` counts the steps of the playback. */
const NODES = [
  { id: "a", x: 0, y: 0, who: "Researcher", title: "Read the five interviews", at: [1, 2] },
  { id: "b", x: 0, y: 1, who: "Researcher", title: "Compare three rivals", at: [1, 3] },
  { id: "c", x: 1, y: 0.5, who: "Writer", title: "Draft the launch post", at: [3, 4], after: ["a", "b"] },
  { id: "d", x: 2, y: 0.5, who: "Reviewer", title: "Check facts and tone", at: [4, 5], after: ["c"] },
  { id: "e", x: 3, y: 0.5, who: "Main agent", title: "Publish the page", at: [6, 7], after: ["d"], asks: true },
];
const PLAN_END = 7;
function plan(t) {
  const st = (n) => (n.asks && t >= 5 && t < 6 ? "needs" : t >= n.at[1] ? "done" : t >= n.at[0] ? "working" : "open");
  const W = 212, H = 92, X = (n) => n.x * 262 + 4, Y = (n) => n.y * 128 + 4;
  const edges = NODES.flatMap((n) => (n.after ?? []).map((f) => { const m = NODES.find((k) => k.id === f); const x1 = X(m) + W, y1 = Y(m) + H / 2, x2 = X(n), y2 = Y(n) + H / 2, c = (x2 - x1) / 2; return `<path data-on="${st(m) === "done"}" pathLength="1" d="M${x1} ${y1}C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2} ${y2}"/>`; })).join("");
  const words = { open: "Waits", working: "Working", needs: "Needs you", done: "Done" };
  return `<div class="pl"><svg class="pl-e" viewBox="0 0 1006 228" aria-hidden="true">${edges}</svg>${NODES.map((n) => `<div class="pl-n" data-s="${st(n)}" style="--x:${X(n)};--y:${Y(n)}"><p>${circle(st(n), "p:" + n.id)}${words[st(n)]}<span>${n.who}</span></p><strong>${esc(n.title)}</strong>${st(n) === "needs" ? `<button type="button" class="ab blue" data-plan="yes">Allow</button>` : ""}</div>`).join("")}</div>`;
}

/** Where the data goes. `o` = { model: "none" | "cloud" | "local", mail: bool } */
function flow(o) {
  const line = (on, label) => `<div class="fl-l" data-on="${on}"><i></i><span>${label}</span></div>`;
  const cloud = o.model === "cloud", local = o.model === "local";
  return `<div class="fl"><section class="fl-b"><div data-lv="4">Your devices</div><p>Mac, browser, iPhone</p><small>Each one holds all pages and databases and works offline.</small></section>
  ${line(true, "Sync, inside your own network")}
  <section class="fl-b srv"><div data-lv="4">Your server</div><p>${icon("server")}Based in Docker</p><p>${icon("table")}One database file, files, backups</p><p data-f="ol" data-off="${!local}">${icon("agents")}${local ? "Ollama answers here" : "Room for Ollama"}</p></section>
  <div class="fl-r">${line(cloud, cloud ? "The text of a request" : "Nothing goes to a model outside")}<section class="fl-b" data-off="${!cloud}"><div data-lv="4">Model provider</div><p>${cloud ? "Claude, ChatGPT or an API key" : "Not connected"}</p></section>
  ${line(o.mail, o.mail ? "Your mail and calendar accounts" : "No accounts connected")}<section class="fl-b" data-off="${!o.mail}"><div data-lv="4">Mail and calendar</div><p>${o.mail ? "IMAP, SMTP, CalDAV" : "Not connected"}</p></section></div></div>`;
}
const FLOW_SAYS = (o) => `${{ none: "No model is connected. Notes, tasks, mail and calendar work without one.", cloud: "Agents run on your server and send the text of a request to the provider you chose, under your own account.", local: "Agents run on your server and the model does too. No text goes to a model provider." }[o.model]} ${o.mail ? "Your server talks to your mail and calendar provider directly." : "Mail and calendar stay off until you add an account."}`;

/** A meeting: play, click a line, turn a line into a task. */
const TALK = [
  [4, "Ann", "The menu page is done. The reservations form still shows no errors when a field is empty."],
  [17, "Lena", "I can fix that by Wednesday. It is the validation, not the layout."],
  [31, "Priya", "Could you send me the final offer by Thursday? The shop can wait."],
  [46, "Ann", "Yes. I will also book a call for Tuesday at ten."],
  [58, "Lena", "Then I need the photos from Tomás before Friday."],
];
const talkTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
function meeting(m) {
  const on = TALK.reduce((a, l, i) => (m.t >= l[0] ? i : a), -1);
  return `<div class="mt"><div class="mt-p"><button type="button" class="ab" data-meet="play">${m.playing ? "Pause" : "Play"}</button><div class="mt-bar" data-meet-bar><i style="width:${(m.t / 66) * 100}%"></i>${TALK.map((l) => `<b style="left:${(l[0] / 66) * 100}%"></b>`).join("")}</div><time>${talkTime(m.t)} / 1:06</time></div>
  <ol class="mt-l">${TALK.map(([t, who, text], i) => `<li data-on="${i === on}"><button type="button" class="mt-t" data-meet="seek:${t}">[${talkTime(t)}]</button><div><strong>${who}</strong><p>${esc(text)}</p></div>${m.tasks.includes(i) ? `<span class="mt-k">Task added</span>` : `<button type="button" class="ab" data-meet="task:${i}">Make a task</button>`}</li>`).join("")}</ol>
  <div class="mt-s"><div data-lv="4">Tasks from this call</div>${m.tasks.length ? m.tasks.map((i) => `<p data-f="mt:${i}">${circle("open")}<span>${esc(TALK[i][2].split(". ")[0].replace(/\.$/, ""))}</span><em>[${talkTime(TALK[i][0])}]</em></p>`).join("") : `<p class="a-none">None yet. Pick a line.</p>`}</div></div>`;
}

return { story, PLAN_END, plan, flow, FLOW_SAYS, TALK, talkTime, meeting };
})();
M["minis"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Four small tables and pages next to a paragraph. Each one lets you do the thing the paragraph talks about.
// `start` is the first state, `act` answers a click, `draw` turns a state into HTML. All three are pure.
const { circle, esc } = M["views"];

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

const MINIS = { rollup, fill, history, issue };

return { MINIS };
})();
M["quick-entry"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Quick Entry: ein Termin aus einem Satz („Lunch with Joe Tuesday 12:00 [45m] /work“), Englisch und Deutsch.
// Der Satz wird Stück für Stück gelesen; was erkannt ist, verschwindet aus dem Titel. Steht nur ein Datum da
// („next week“, „3 days“, „dec 2027“), ist es ein Sprung dorthin. Rein, ohne Oberfläche: getestet in quickEntry.test.ts.
// Zeiten sind die Wanduhr des Geräts. Ohne Uhrzeit wird der Termin ganztägig.
                                                             

                             
                                                                                                                                                                                                  
                                            
                  
                
                  
                
                  
                    
               
                                                                                     
                    
                               
 

const MONTHS = ["jan(?:uary|uar)?", "feb(?:ruary|ruar)?", "m(?:ar(?:ch)?|ärz|är|aerz)", "apr(?:il)?", "ma[yi]", "jun[ei]?", "jul[yi]?",
  "aug(?:ust)?", "sep(?:t(?:ember)?)?", "o[ck]t(?:ober)?", "nov(?:ember)?", "de[cz](?:ember)?"];
const DAYS = ["sun(?:day)?|sonntag", "mon(?:day)?|montag", "tue(?:s(?:day)?)?|dienstag", "wed(?:nesday)?|mittwoch",
  "thu(?:r(?:s(?:day)?)?)?|donnerstag", "fri(?:day)?|freitag", "sat(?:urday)?|samstag|sonnabend"];
const MONTH = "(" + MONTHS.join("|") + ")";
const DAY = "(" + DAYS.join("|") + ")";
const index = (list          , word        ) => list.findIndex((p) => new RegExp("^(?:" + p + ")$", "i").test(word));
// \b kennt keine Umlaute: eigene Wortgrenzen.
const B = "(?<![\\p{L}\\p{N}])", E = "(?![\\p{L}\\p{N}])";
const re = (body        ) => new RegExp(B + "(?:" + body + ")" + E, "iu");

const day = (y        , m        , d        ) => new Date(y, m, d).getTime();
const parts = (ms        ) => { const d = new Date(ms); return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), w: d.getDay() }; };
const addDays = (ms        , n        ) => { const p = parts(ms); return day(p.y, p.m, p.d + n); };
function addMonths(ms        , n        ) {
  const p = parts(ms);
  const last = new Date(p.y, p.m + n + 1, 0).getDate();
  return day(p.y, p.m + n, Math.min(p.d, last));
}
const real = (y        , m        , d        ) => {
  const ms = day(y, m, d), p = parts(ms);
  return p.y === y && p.m === m && p.d === d ? ms : undefined;
};
const year = (text                    ) => text === undefined ? undefined : text.length <= 2 ? 2000 + +text : +text;
/** Ohne Jahr gilt das nächste Vorkommen ab heute. */
function upcoming(today        , m        , d        , y         ) {
  if (y !== undefined) return real(y, m, d);
  const now = parts(today);
  const here = real(now.y, m, d);
  return here !== undefined && here >= today ? here : real(now.y + 1, m, d) ?? here;
}

                                                            
                                                                                
const UNITS                                        = {};
for (const [unit, words] of [["d", "d day days tag tage tagen"], ["w", "w week weeks woche wochen"],
  ["m", "m month months monat monate monaten"], ["y", "y year years jahr jahre jahren"]]         ) {
  for (const word of words.split(" ")) UNITS[word] = unit;
}
const UNIT = "(days?|tage?n?|weeks?|wochen?|months?|monate?n?|years?|jahre?n?)";
function offset(today        , n        , unit        ) {
  const u = UNITS[unit.toLowerCase()];
  return u === "d" ? addDays(today, n) : u === "w" ? addDays(today, 7 * n) : u === "m" ? addMonths(today, n) : addMonths(today, 12 * n);
}
const ON = "(?:(?:on|am|den|der|vom)\\s+)?";
const DATE_RULES         = [
  [re("(\\d{4})-(\\d{2})-(\\d{2})"), (m) => real(+m[1] , +m[2]  - 1, +m[3] )],
  [re(ON + "(today|heute)"), (_, t) => t],
  [re(ON + "(day after tomorrow|übermorgen|uebermorgen)"), (_, t) => addDays(t, 2)],
  [re(ON + "(tomorrow|tmrw|morgen)"), (_, t) => addDays(t, 1)],
  [re(ON + "(yesterday|gestern)"), (_, t) => addDays(t, -1)],
  [re("in\\s+(\\d{1,3})\\s+" + UNIT), (m, t) => offset(t, +m[1] , m[2] )],
  [re("(next|nächste[nrs]?|naechste[nrs]?|kommende[nrs]?)\\s+" + UNIT), (m, t) => offset(t, 1, m[2] )],
  [re(ON + "(?:(next|nächste[nrs]?|naechste[nrs]?|kommende[nrs]?)\\s+)?" + DAY), (m, t) => {
    const ahead = (index(DAYS, m[2] ) - parts(t).w + 7) % 7;
    return addDays(t, ahead === 0 && m[1] ? 7 : ahead);
  }],
  // „7 Nov“, „7. November 2027“, „Nov 7th, 2027“
  [re(ON + "(\\d{1,2})(?:\\.|st|nd|rd|th)?\\s+" + MONTH + "\\.?(?:,?\\s+(\\d{4}))?"), (m, t) => upcoming(t, index(MONTHS, m[2] ), +m[1] , year(m[3]))],
  [re(ON + MONTH + "\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\s*[:.]\\d)(?:,?\\s+(\\d{4}))?"), (m, t) => upcoming(t, index(MONTHS, m[1] ), +m[2] , year(m[3]))],
  // „24.12.“ und „24.12.2027“; ohne Schlusspunkt wäre „14.30“ eine Uhrzeit.
  [re(ON + "(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}|\\d{2})?"), (m, t) => upcoming(t, +m[2]  - 1, +m[1] , year(m[3]))],
  // Tag/Monat wie überall in Based (en-GB); nur wenn das nicht aufgeht, Monat/Tag.
  [re(ON + "(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?"), (m, t) => {
    const a = +m[1] , b = +m[2] ;
    return b > 12 && a <= 12 ? upcoming(t, a - 1, b, year(m[3])) : upcoming(t, b - 1, a, year(m[3]));
  }],
];
function findDate(text        , today        )                    {
  let best                   ;
  for (const [rule, read] of DATE_RULES) {
    const m = rule.exec(text);
    if (!m) continue;
    const value = read(m, today);
    if (value !== undefined && (!best || m.index < best.index)) best = { index: m.index, length: m[0].length, day: value };
  }
  return best;
}

/** Nur fürs Springen: Dinge, die als Titel eines Termins nichts wären. */
const JUMP_RULES         = [
  [new RegExp("^(\\d{1,3})\\s*(" + UNIT.slice(1, -1) + "|d|w|m|y)$", "iu"), (m, t) => offset(t, +m[1] , m[2] )],
  [new RegExp("^" + MONTH + "\\.?(?:\\s+(\\d{4}))?$", "iu"), (m, t) => {
    const month = index(MONTHS, m[1] ), now = parts(t);
    const y = year(m[2]) ?? (month < now.m ? now.y + 1 : now.y);
    return day(y, month, 1);
  }],
  [/^(\d{4})$/u, (m) => day(+m[1] , 0, 1)],
];

                                                   
const TIME = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?|uhr|h)?";
function clock(hour                    , min                    , suffix                    , word         )                    {
  if (word) return { minute: /^(noon|mittags?)$/i.test(word) ? 720 : 0, meridiem: true };
  if (hour === undefined) return;
  let h = +hour;
  const m = min ? +min : 0;
  const s = (suffix ?? "").toLowerCase().replaceAll(".", "");
  if (m > 59 || h > 24 || (h === 24 && m)) return;
  if (s === "am" || s === "pm") {
    if (h < 1 || h > 12) return;
    h = h % 12 + (s === "pm" ? 12 : 0);
    return { minute: h * 60 + m, meridiem: true };
  }
  // „at 2“ meint den Nachmittag; „02:00“ und „14 Uhr“ meinen, was dasteht.
  const guess = !s && hour.length === 1 && h >= 1 && h <= 6;
  return { minute: (guess ? h + 12 : h) * 60 + m, meridiem: !guess };
}
const WORD = "(noon|midnight|mittags?|mitternacht)";
const RANGE = re("(?:(?:from|von|at|um)\\s+)?" + TIME + "\\s*(?:-|–|—|to|bis)\\s*" + TIME);
const AT = re("(?:at|um|@|ab)\\s*(?:" + TIME + "|" + WORD + ")(?!\\s*[:.]?\\d)");
const BARE = re("(\\d{1,2}):(\\d{2})\\s*(a\\.?m\\.?|p\\.?m\\.?|uhr|h)?");
const SUFFIXED = re("(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?|uhr)");
const NAMED = re(WORD);
function findTime(text        , datedAt = -1)                                                                             {
  const range = RANGE.exec(text);
  if (range) {
    const [, h1, m1, s1, h2, m2, s2] = range;
    // „2-3pm“: die Angabe am Ende gilt für beide; „9-5“: das Ende liegt nach dem Beginn.
    // „6–7 Uhr“: die Einheit gilt für beide Zahlen, sonst würde aus der 6 der Abend.
    const unit = /^(?:uhr|h)$/i;
    const end = clock(h2, m2, s2 ?? (unit.test(s1 ?? "") && +h2  > +h1  ? s1 : undefined));
    let start = clock(h1, m1, s1 ?? (unit.test(s2 ?? "") || (/[ap]/i.test(s2 ?? "") && +h1  <= +h2 ) ? s2 : undefined));
    if (!s1 && !s2 && start && h1 .length === 1 && +h1  > +h2 ) start = { minute: +h1  * 60 + (m1 ? +m1 : 0), meridiem: true };
    // Zwei Zahlen ohne Doppelpunkt und Einheit sind keine Zeit („Room 2-3“).
    // Direkt nach einem Datum zählen sie doch: „tomorrow 12-1“, „Freitag 9-5“.
    const dated = datedAt >= 0 && datedAt <= range.index && text.slice(datedAt, range.index).trim() === "";
    const marked = !!(m1 || m2 || s1 || s2) || /^(?:from|von|at|um)/i.test(range[0]) || dated;
    if (start && end && marked) {
      let stop = end.minute;
      if (stop <= start.minute && stop + 720 <= 1440 && !end.meridiem) stop += 720;
      // „22:00-02:00“ endet am nächsten Tag, gerechnet ab der Zahl, die dasteht (ein geratener Nachmittag zählt nicht).
      if (stop < start.minute) stop = end.minute - (end.meridiem ? 0 : 720) + 1440;
      if (stop > start.minute) return { index: range.index, length: range[0].length, start: start.minute, end: stop };
    }
  }
  for (const rule of [AT, BARE, SUFFIXED, NAMED]) {
    const m = rule.exec(text);
    if (!m) continue;
    const time = rule === NAMED ? clock(undefined, undefined, undefined, m[1]) : clock(m[1], m[2], m[3], rule === AT ? m[4] : undefined);
    if (time && time.minute < 1440) return { index: m.index, length: m[0].length, start: time.minute };
  }
}

const REPEAT_WORDS                                   = [
  [re("every\\s+weekday|weekdays|werktags|jeden\\s+werktag"), { frequency: "weekly", weekdays: [1, 2, 3, 4, 5] }],
  [re("every\\s+day|daily|täglich|taeglich|jeden\\s+tag"), { frequency: "daily" }],
  [re("biweekly|fortnightly|every\\s+other\\s+week|alle\\s+zwei\\s+wochen"), { frequency: "weekly", interval: 2 }],
  [re("every\\s+week|weekly|wöchentlich|woechentlich|jede\\s+woche"), { frequency: "weekly" }],
  [re("quarterly|vierteljährlich"), { frequency: "monthly", interval: 3 }],
  [re("bimonthly"), { frequency: "monthly", interval: 2 }],
  [re("every\\s+month|monthly|monatlich|jeden\\s+monat"), { frequency: "monthly" }],
  [re("every\\s+year|yearly|annually|jährlich|jaehrlich|jedes\\s+jahr"), { frequency: "yearly" }],
];
const EVERY_N = re("(?:every|alle)\\s+(\\d{1,2})\\s+" + UNIT);
const EVERY_DAYS = re("(?:every|jeden|jede)\\s+(other\\s+|zweiten\\s+)?" + DAY + "((?:\\s*(?:,|and|und|&)\\s*" + DAY.replace("(", "(?:") + ")*)");
const UNTIL = new RegExp(B + "(?:until|through|thru|till|bis(?:\\s+zum)?)\\s+", "iu");
const iso = (ms        ) => { const p = parts(ms); return p.y + "-" + String(p.m + 1).padStart(2, "0") + "-" + String(p.d).padStart(2, "0"); };

/** Kalender zu „/work“: zuerst der Anfang des Namens, sonst die Buchstaben in dieser Reihenfolge („/pjt“ = „Project Titan“). */
function matchCalendar                            (query        , calendars              )                {
  const q = query.toLowerCase();
  if (!q) return;
  const starts = calendars.find((c) => c.name.toLowerCase().startsWith(q))
    ?? calendars.find((c) => c.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)));
  if (starts) return starts;
  return calendars.find((c) => {
    let at = 0;
    for (const ch of c.name.toLowerCase()) if (ch === q[at]) at++;
    return at === q.length;
  });
}

/** „todo Rechnung schreiben morgen 15:00“, „- Milch kaufen“, „Task: …“ (BusyCal: „-“ oder „todo“). Ohne Doppelpunkt zählt „task“ nicht: „Task force Tuesday“ ist ein Termin. */
const TASK = /^(?:[-–]\s*|to-?do(?::\s*|\s+)|(?:task|aufgabe):\s*)/iu;
const TRAILING = /(?:\s|^)(?:on|at|am|um|from|von|ab|by|due|bis|fällig|,|-|–)$/iu;

/** Aus einer Aufgabe werden nur Tag und Uhrzeit gelesen; alles andere („@ Studio“, „/work“) bleibt im Titel stehen. */
function parseTask(text        , today        , empty            )             {
  const quoted           = [];
  let rest = text.replace(/"([^"]*)"/g, (_, q        ) => { quoted.push(q); return "\uE000" + (quoted.length - 1) + "\uE001"; });
  const date = findDate(rest, today);
  if (date) rest = rest.slice(0, date.index) + " " + rest.slice(date.index + date.length);
  const time = date && findTime(rest, date.index);
  if (time) rest = rest.slice(0, time.index) + " " + rest.slice(time.index + time.length);
  rest = rest.replace(/\s+/g, " ").trim();
  while (TRAILING.test(rest)) rest = rest.replace(TRAILING, "").trim();
  const title = rest.replace(/^[,;\s]+|[,;\s]+$/g, "").replace(/\uE000(\d+)\uE001/g, (_, i        ) => quoted[+i] ?? "");
  if (!title) return empty;
  const day = date?.day ?? today, p = parts(day);
  const startMs = time ? new Date(p.y, p.m, p.d, 0, time.start).getTime() : day;
  return { kind: "task", title, dated: !!date, startMs, endMs: time ? startMs : addDays(day, 1), allDay: !time };
}

/** `fallbackDay`: der in der Ansicht gewählte Tag; er gilt, wenn der Satz kein Datum nennt. */
function parseQuickEntry(input        , nowMs        , fallbackDay         )             {
  const today = new Date(nowMs).setHours(0, 0, 0, 0);
  const empty             = { kind: "empty", title: "", startMs: today, endMs: addDays(today, 1), allDay: true };
  const whole = input.trim().replace(/\s+/g, " ");
  if (!whole) return empty;
  const task = TASK.exec(whole);
  if (task) return parseTask(whole.slice(task[0].length), today, empty);
  for (const [rule, read] of JUMP_RULES) {
    const m = rule.exec(whole);
    const value = m && m[0].length === whole.length ? read(m, today) : undefined;
    if (value !== undefined) return { ...empty, kind: "jump", startMs: value, endMs: addDays(value, 1) };
  }

  // Text in geraden Anführungszeichen bleibt wörtlich im Titel.
  const quoted           = [];
  let rest = whole.replace(/"([^"]*)"/g, (_, text        ) => { quoted.push(text); return "\uE000" + (quoted.length - 1) + "\uE001"; });
  const cut = (found                                   ) => { rest = rest.slice(0, found.index) + " " + rest.slice(found.index + found.length); };
  const take = (rule        ) => { const m = rule.exec(rest); if (m) cut({ index: m.index, length: m[0].length }); return m; };

  const link = take(/<\s*([^<>\s]+)\s*>/u);
  const url = link ? (/^https?:\/\//i.test(link[1] ) ? link[1]  : "https://" + link[1] ) : undefined;
  const calendar = take(/(?:^|\s)\/([\p{L}\p{N}][\p{L}\p{N}_-]*)(?=\s|$)/u)?.[1];
  const length = take(/\[\s*(?:(\d+(?:[.,]\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?|uten)?)?)?\s*\]/iu);
  const duration = length ? Math.round(+(length[1] ?? "0").replace(",", ".") * 60) + +(length[2] ?? 0) : 0;
  const wholeDay = !!take(re("all[- ]?day|ganztägig|ganztaegig|ganztags"));

  let recurrence                             ;
  const count = take(EVERY_N);
  if (count) {
    const unit = UNITS[count[2] .toLowerCase()];
    recurrence = { frequency: unit === "d" ? "daily" : unit === "w" ? "weekly" : unit === "m" ? "monthly" : "yearly", ...(+count[1]  > 1 ? { interval: +count[1]  } : {}) };
  }
  let repeatDay                    ;
  if (!recurrence) {
    const named = take(EVERY_DAYS);
    if (named) {
      // „und“ trennt nur als eigenes Wort: es steckt auch in „Sunday“.
      const names = (named[2] + (named[3] ?? "")).split(/\s*[,&]\s*|\s+(?:and|und)\s+/i).map((word) => index(DAYS, word.trim())).filter((i) => i >= 0);
      const weekdays = [...new Set(names)].sort((a, b) => a - b);
      recurrence = { frequency: "weekly", ...(named[1] ? { interval: 2 } : {}), ...(weekdays.length > 1 ? { weekdays } : {}) };
      const now = parts(today).w;
      repeatDay = addDays(today, Math.min(...weekdays.map((w) => (w - now + 7) % 7)));
    }
  }
  if (!recurrence) for (const [rule, value] of REPEAT_WORDS) if (take(rule)) { recurrence = { ...value }; break; }
  if (recurrence) {
    const until = UNTIL.exec(rest);
    const last = until && findDate(rest.slice(until.index + until[0].length), today);
    if (until && last && last.index === 0) {
      recurrence.until = iso(last.day);
      cut({ index: until.index, length: until[0].length + last.length });
    }
  }

  const date = findDate(rest, today);
  if (date) cut(date);
  const time = wholeDay ? undefined : findTime(rest, date ? date.index : -1);
  if (time) cut(time);

  // Ort: „@ Room 2“, „at Jimmys“ oder „in Library“ am Ende. Bei „in“ nur mit großem Anfang, sonst träfe es zu viel.
  rest = rest.replace(/\s+/g, " ").trim();
  let location                    ;
  const place = /(?:^|\s)(?:@\s*|(?:at|bei)\s+)(\S.*)$/iu.exec(rest) ?? /(?:^|\s)(?:in|im)\s+([\p{Lu}\d].*)$/u.exec(rest);
  if (place && place[1] .trim() && place.index > 0) {
    location = place[1] .trim();
    rest = rest.slice(0, place.index);
  }
  const restore = (text        ) => text.replace(/\uE000(\d+)\uE001/g, (_, i        ) => quoted[+i] ?? "");
  const title = restore(rest.replace(/\s+/g, " ").replace(/(?:\s|^)(?:on|at|am|um|from|von|ab|,|-|–)$/iu, "").replace(/^[,;\s]+|[,;\s]+$/g, ""));
  if (location) location = restore(location);

  let base = date?.day ?? repeatDay ?? fallbackDay ?? today;
  // „every weekday“ am Samstag beginnt am Montag; nur ein genanntes Datum erweitert die Regel (unten).
  const days = recurrence?.weekdays;
  if (days?.length && !date) base = addDays(base, Math.min(...days.map((w) => (w - parts(base).w + 7) % 7)));
  if (!title) {
    return date && !time && !recurrence && !location && !url ? { ...empty, kind: "jump", startMs: base, endMs: addDays(base, 1) } : empty;
  }
  // Wochentage einer Wiederholung müssen den ersten Termin enthalten.
  if (recurrence?.weekdays && !recurrence.weekdays.includes(parts(base).w)) recurrence.weekdays = [...recurrence.weekdays, parts(base).w].sort((a, b) => a - b);
  const p = parts(base);
  const allDay = !time;
  const startMs = allDay ? base : new Date(p.y, p.m, p.d, 0, time.start).getTime();
  // Eine Dauer vergeht ab dem Beginn, auch über die Zeitumstellung; nur ein genanntes Ende ist eine Uhrzeit.
  const endMs = allDay ? addDays(base, 1) : time.end !== undefined ? new Date(p.y, p.m, p.d, 0, time.end).getTime() : startMs + (duration || 60) * 60_000;
  return {
    kind: "event", title, startMs, endMs, allDay,
    ...(location ? { location } : {}), ...(url ? { url } : {}), ...(calendar ? { calendar } : {}), ...(recurrence ? { recurrence } : {}),
  };
}

return { matchCalendar, parseQuickEntry };
})();
M["morph"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Draws a new state and lets every named thing (`data-f`) travel from where it was to where it is now. Nothing on the
// site moves for decoration: a move always means that this thing changed its place, size or status.
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.22,.8,.24,1)";
const esc = (v) => CSS.escape(v);

function morph(root, html, { ms = 340, fromRects } = {}) {
  const still = calm() || document.hidden;
  const old = new Map(), circles = new Map(), scroll = new Map();
  const box = root.getBoundingClientRect();
  if (!still) for (const el of root.querySelectorAll("[data-f]")) old.set(el.dataset.f, { r: el.getBoundingClientRect(), el });
  for (const el of root.querySelectorAll("[data-c]")) circles.set(el.dataset.c, el.dataset.s);
  for (const el of root.querySelectorAll("[data-scroll]")) scroll.set(el.dataset.scroll, [el.scrollTop, el.scrollLeft]);
  if (fromRects) for (const [k, r] of fromRects) old.set(k, { r });
  const act = root.contains(document.activeElement) ? document.activeElement : null;
  const key = act?.dataset.k, sel = key && "selectionStart" in act ? [act.selectionStart, act.selectionEnd] : null;

  root.innerHTML = html;

  for (const [k, [t, l]] of scroll) { const el = root.querySelector(`[data-scroll="${esc(k)}"]`); if (el) { el.scrollTop = t; el.scrollLeft = l; } }
  if (key) {
    const el = root.querySelector(`[data-k="${esc(key)}"]`);
    if (el) { el.focus({ preventScroll: true }); if (sel && "setSelectionRange" in el) el.setSelectionRange(...sel); }
    else root.focus({ preventScroll: true });
  }
  for (const el of root.querySelectorAll("[data-c]")) if (circles.has(el.dataset.c) && circles.get(el.dataset.c) !== el.dataset.s) el.classList.add("turn");
  if (still) return;

  const now = new Set();
  for (const el of root.querySelectorAll("[data-f]")) {
    const k = el.dataset.f, was = old.get(k)?.r;
    if (now.has(k)) continue;
    now.add(k);
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (!was || !was.width) { el.animate([{ opacity: 0, transform: "scale(.97)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: EASE }); continue; }
    const dx = was.left - r.left, dy = was.top - r.top, sx = was.width / r.width, sy = was.height / r.height;
    // Rows that only get a little taller or shorter slide; only a real change of shape is scaled.
    const same = Math.abs(sx - 1) < 0.02 && Math.abs(sy - 1) < 0.4;
    if (same && Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.style.transformOrigin = "0 0"; el.style.position ||= "relative"; el.style.zIndex = "2";
    const a = el.animate([{ transform: `translate(${dx}px,${dy}px)${same ? "" : ` scale(${sx},${sy})`}` }, { transform: "none" }], { duration: ms, easing: EASE });
    if (!same) for (const c of el.children) c.animate([{ opacity: 0 }, { opacity: 0, offset: 0.18 }, { opacity: 1 }], { duration: ms, easing: "linear" });
    a.onfinish = a.oncancel = () => { el.style.zIndex = ""; };
  }
  // What is gone fades where it stood.
  for (const [k, { r, el }] of old) {
    if (now.has(k) || !el || !r.width || r.bottom < 0 || r.top > innerHeight) continue;
    const g = el.cloneNode(true); g.setAttribute("aria-hidden", "true"); g.removeAttribute("data-f"); g.inert = true;
    for (const c of g.querySelectorAll("[data-k],[data-c],[id]")) { c.removeAttribute("data-k"); c.removeAttribute("data-c"); c.removeAttribute("id"); }
    Object.assign(g.style, { position: "absolute", left: `${r.left - box.left}px`, top: `${r.top - box.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: 0, pointerEvents: "none" });
    root.append(g);
    g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, easing: "linear", fill: "forwards" }).onfinish = () => g.remove();
  }
}

return { calm, morph };
})();
M["demo"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Makes every [data-demo] on a page usable: clicks, keys, dragging, the slash menu. The first state is already in the
// page (scripts/build-next.mjs), so nothing jumps when this starts.
const { world } = M["world"];
const { app, asked, findMails } = M["views"];
const { act } = M["act"];
const { parseQuickEntry } = M["quick-entry"];
const { morph } = M["morph"];

const HOLD = 2600;
const field = (el) => el instanceof HTMLElement && (el.matches("input, textarea, select") || el.isContentEditable);

function mount(root) {
  const s = world();
  s.uid = root.dataset.demo; s.screen = root.dataset.screen || "home"; s.bare = root.dataset.bare === undefined ? "" : s.screen;
  if (root.dataset.view) { s.tasksView = root.dataset.view; s.dbView = root.dataset.view; }
  let used = false, over = false, g = 0;
  const draw = (opt) => { root.dataset.pal = String(s.palette !== null); morph(root, app(s), opt); if (s.palette !== null && !root.querySelector("[data-k=palette]:focus")) root.querySelector("[data-k=palette]")?.focus({ preventScroll: true }); };
  const later = (list) => { for (const x of list) setTimeout(() => { const n = act(s, ...x.do, parseQuickEntry); draw(); later(n); }, x.in); };
  const go = (name, arg, opt) => { used = true; const n = act(s, name, arg, parseQuickEntry); draw(opt); later(n); };

  // The next request arrives once somebody looks at the demo.
  if (!s.bare || s.bare === "agents") new IntersectionObserver((es, ob) => { if (es[0].isIntersecting) { ob.disconnect(); setTimeout(() => { act(s, "arrive", "reply"); draw(); }, HOLD); } }, { threshold: 0.45 }).observe(root);

  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-do]");
    if (b && !b.disabled) { const i = b.dataset.do.indexOf(":"); return go(i < 0 ? b.dataset.do : b.dataset.do.slice(0, i), i < 0 ? undefined : b.dataset.do.slice(i + 1)); }
    const block = e.target.closest("[data-block]");
    if (block) return insert(block.dataset.block);
    if (s.palette !== null && !e.target.closest(".pal")) go("close");
  });
  root.addEventListener("submit", (e) => { e.preventDefault(); const f = e.target.closest("[data-do-submit]"); if (f) go(f.dataset.doSubmit); });
  root.addEventListener("input", (e) => {
    const k = e.target.dataset.in;
    if (k === undefined) return e.target.matches("[data-line]") ? slash(e.target) : undefined;
    used = true; act(s, "type", [k, e.target.value], parseQuickEntry);
    if (k === "quick") { // only the reading below the field changes
      root.querySelector("[data-parsed]").innerHTML = s.parsed?.html ?? "Type an event the way you would say it. English and German work.";
      root.querySelector(".quick .ab").disabled = !s.parsed?.ok;
    } else if (k !== "say") draw({ ms: 180 });
  });

  root.addEventListener("pointerenter", () => { over = true; });
  root.addEventListener("pointerleave", () => { over = false; });
  document.addEventListener("keydown", (e) => {
    const inside = root.contains(document.activeElement);
    if (!inside && !(over && (document.activeElement === document.body || !document.activeElement))) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); return go(s.palette === null ? "find" : "close"); }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && s.past.length && !field(e.target)) { e.preventDefault(); return go("undo"); }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (s.palette !== null) {
      if (e.key === "Escape") return go("close");
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return go("pick", e.key === "ArrowDown" ? 1 : -1); }
      if (e.key === "Enter") { e.preventDefault(); return go("choose"); }
      return;
    }
    if (e.target.matches?.("[data-line]")) return line(e);
    if (field(e.target)) return;
    const k = e.key.toLowerCase(), need = asked(s);
    const done = (...a) => { e.preventDefault(); go(...a); };
    if (g && Date.now() - g < 1200 && !s.bare) { g = 0; const to = { h: "home", i: "inbox", t: "tasks", d: "calendar", m: "mail", a: "agents", l: "library" }[k]; if (to) return done("go", to); }
    if (k === "g") { g = Date.now(); return; }
    if (k === "z" && s.toast?.undo) return done("undo");
    if ((k === "y" || k === "d") && need) return done(k === "y" ? "allow" : "deny", need.id);
    if (k === "/") { const q = root.querySelector("[data-in='q']"); if (q) { e.preventDefault(); return q.focus(); } if (!s.bare) return done("find"); }
    if (k === "r" && s.screen === "agents") { const f = s.runs.find((r) => r.id === s.run && r.status === "failed"); if (f) return done("retry", f.id); }
    if (s.screen === "mail") {
      const l = findMails(s.mails, s.q), i = l.findIndex((m) => m.id === s.mail);
      if (k === "e" && l[i]) return done("archive", s.mail);
      if (k === "a" && l[i] && !l[i].agent) return done("mailAgent", s.mail);
      if (k === "t" && l[i] && !l[i].task) return done("mailTask", s.mail);
      if ((k === "j" || k === "k") && l.length) return done("mail", l[Math.max(0, Math.min(l.length - 1, i + (k === "j" ? 1 : -1)))].id);
    }
    const views = s.screen === "tasks" ? ["tasksView", ["list", "board", "gantt"]] : s.screen === "database" ? ["dbView", ["table", "board", "timeline", "gallery", "chart"]] : null;
    if (views && views[1][+k - 1]) return done(views[0], views[1][+k - 1]);
    if (e.target.matches?.("[data-drag]") && /^Arrow(Left|Right)$/.test(e.key)) {
      const cols = ["open", "progress", "review", "done"], t = s.tasks.find((x) => x.id === e.target.dataset.drag), to = cols[cols.indexOf(t.status) + (e.key === "ArrowRight" ? 1 : -1)];
      if (to) done("move", [t.id, to]);
    }
  });

  // Cards follow the pointer; the column under it takes them.
  root.addEventListener("pointerdown", (e) => {
    const card = e.target.closest("[data-drag]");
    if (!card || e.button || e.pointerType === "touch") return;
    const x0 = e.clientX, y0 = e.clientY; let on = false, col = null;
    const move = (m) => {
      const dx = m.clientX - x0, dy = m.clientY - y0;
      if (!on && Math.hypot(dx, dy) < 5) return;
      if (!on) { on = true; card.classList.add("held"); root.classList.add("dragging"); }
      card.style.transform = `translate(${dx}px,${dy}px)`;
      const c = document.elementsFromPoint(m.clientX, m.clientY).map((n) => n.closest("[data-drop]")).find(Boolean) ?? null;
      if (c !== col) { col?.removeAttribute("data-over"); c?.setAttribute("data-over", ""); col = c; }
    };
    const up = () => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
      root.classList.remove("dragging");
      if (!on) return;
      const r = card.getBoundingClientRect(); card.classList.remove("held"); card.style.transform = "";
      const to = col?.dataset.drop;
      if (to) go("move", [card.dataset.drag, to], { fromRects: [[card.dataset.f, r]], ms: 260 }); else draw({ fromRects: [[card.dataset.f, r]] });
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
    e.preventDefault();
  });

  // The page: type "/" for blocks.
  const menu = () => root.querySelector("[data-slash]");
  function slash(el) {
    const m = menu(), text = el.textContent, at = /(?:^|\s)\/(\p{L}*)$/u.exec(text);
    if (!at) { m.hidden = true; return; }
    let first = true;
    for (const li of m.children) { li.hidden = !li.textContent.toLowerCase().includes(at[1].toLowerCase()); li.toggleAttribute("data-on", !li.hidden && first); if (!li.hidden) first = false; }
    m.hidden = first; m.style.top = `${el.offsetTop + el.offsetHeight + 4}px`;
  }
  function insert(kind) {
    const el = root.querySelector("[data-line]"), m = menu(); m.hidden = true;
    const text = el.textContent.replace(/\/\p{L}*$/u, "").trim();
    el.textContent = text; el.dataset.kind = kind; el.focus();
  }
  function commit(el) {
    const kind = el.dataset.kind ?? "p", text = el.textContent.trim();
    if (!text) { delete el.dataset.kind; return; }
    const b = document.createElement("div"); b.className = "put"; b.dataset.kind = kind;
    if (kind === "todo") { const l = document.createElement("label"), i = document.createElement("input"), sp = document.createElement("span"); l.className = "todo"; i.type = "checkbox"; sp.textContent = text; l.append(i, sp); b.append(l); } else b.textContent = text;
    el.before(b); el.textContent = ""; if (kind !== "todo" && kind !== "list") delete el.dataset.kind;
  }
  function line(e) {
    const m = menu();
    if (!m.hidden) {
      const l = [...m.children].filter((x) => !x.hidden), i = l.findIndex((x) => x.hasAttribute("data-on"));
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); l[i]?.removeAttribute("data-on"); l[(i + (e.key === "ArrowDown" ? 1 : -1) + l.length) % l.length].setAttribute("data-on", ""); return; }
      if (e.key === "Enter") { e.preventDefault(); return insert(l[i].dataset.block); }
      if (e.key === "Escape") { m.hidden = true; return; }
    }
    if (e.key === "Enter") { e.preventDefault(); commit(e.target); }
    if (e.key === "Backspace" && !e.target.textContent) delete e.target.dataset.kind;
  }
  root.addEventListener("paste", (e) => { if (e.target.matches("[data-line]")) { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\s+/g, " ")); } });
  root.tabIndex = -1; root.dataset.ready = "true";
  return { go, state: s, used: () => used };
}

const mountAll = (scope = document) => [...scope.querySelectorAll("[data-demo]:not([data-ready])")].map(mount);

return { mountAll };
})();
M["paper"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Pen and paper: marks are drawn when they come into view, the errand slip is handed over line by line, the pads take a
// signature with mouse, finger or one button. The scribble stays in this tab and is never sent anywhere.
const { calm } = M["morph"];

const all = (q, r = document) => [...r.querySelectorAll(q)];
let own = null; // the visitor's scribble: { d, box }

function put(pad, s, draw) {
  const svg = pad.querySelector("svg"), path = svg.querySelector("path");
  svg.setAttribute("viewBox", s.box); path.setAttribute("d", s.d); pad.dataset.signed = draw ? "draw" : "true";
}

/** Drawing area: `done` runs once, half a second after the last stroke. */
function pad(el, done) {
  const box = el.querySelector(".pad"), svg = box.querySelector("svg"), path = svg.querySelector("path"), b = el.querySelector("[data-scribble]");
  let d = "", last = null, len = 0, timer;
  const end = (s, draw) => { own = s; put(box, s, draw); b.hidden = true; done(); };
  const at = (e) => { const r = box.getBoundingClientRect(); return [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10]; };
  box.addEventListener("pointerdown", (e) => {
    if (box.dataset.signed || e.button) return;
    clearTimeout(timer); box.setPointerCapture(e.pointerId); last = at(e);
    if (!d) svg.setAttribute("viewBox", `0 0 ${box.clientWidth} ${box.clientHeight}`);
    d += `M${last[0]} ${last[1]}`; box.dataset.drawing = "true";
  });
  box.addEventListener("pointermove", (e) => {
    if (!last) return;
    for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const p = at(c), step = Math.hypot(p[0] - last[0], p[1] - last[1]); if (step < 1.5) continue; len += step; d += `Q${last[0]} ${last[1]} ${(last[0] + p[0]) / 2} ${(last[1] + p[1]) / 2}`; last = p; }
    path.setAttribute("d", d);
  });
  const up = () => { if (!last) return; last = null; timer = setTimeout(() => { if (len > 60) end({ d, box: svg.getAttribute("viewBox") }, false); }, 550); };
  box.addEventListener("pointerup", up); box.addEventListener("pointercancel", up);
  b.addEventListener("click", () => end(own ?? { d: b.dataset.scribble, box: "0 0 240 90" }, true));
  return () => { d = ""; len = 0; last = null; clearTimeout(timer); path.setAttribute("d", ""); delete box.dataset.signed; delete box.dataset.drawing; b.hidden = false; };
}

/* One email, seven errands: the pen goes down the list, then a letter waits for the signature. */
function errands() {
  for (const el of all("[data-errand]")) {
    const says = el.querySelector("[data-errand-says]"), rows = all("tbody tr", el), letter = el.querySelector(".letter"), go = el.querySelector("[data-errand-do=hand]"); let timer;
    const say = (t) => { says.textContent = t; };
    const again = (label) => { go.textContent = label; go.hidden = false; go.classList.toggle("primary", label === "Hand it over"); };
    const clear = pad(letter, () => { el.dataset.s = "sent"; letter.querySelector("[data-errand-do=deny]").hidden = true; say("Sent, because you signed it."); setTimeout(() => again("Start over"), 900); });
    const bring = () => { el.dataset.s = "letter"; letter.hidden = false; say("One letter waits for your signature."); if (el.contains(document.activeElement) || document.activeElement === document.body) letter.focus({ preventScroll: true }); if (letter.getBoundingClientRect().bottom > innerHeight) letter.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" }); };
    const reset = () => { clearInterval(timer); clear(); letter.hidden = true; letter.querySelector("[data-errand-do=deny]").hidden = false; el.dataset.s = "0"; rows.forEach((r) => r.removeAttribute("data-on")); };
    const hand = () => {
      reset(); go.hidden = true; el.dataset.s = "hand"; say("Reading, looking up, writing.");
      if (calm()) { rows.forEach((r) => r.setAttribute("data-on", "")); return bring(); }
      let i = 0; timer = setInterval(() => { if (i < rows.length) return rows[i++].setAttribute("data-on", ""); clearInterval(timer); bring(); }, 330);
    };
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-errand-do]"); if (!b) return;
      if (b.dataset.errandDo === "deny") { letter.hidden = true; el.dataset.s = "denied"; say("Not sent. Nothing left your server."); again("Start over"); go.focus({ preventScroll: true }); return; }
      if (el.dataset.s === "0") hand(); else { reset(); again("Hand it over"); say("See what is left for you."); }
    });
  }
}

function contracts() {
  for (const el of all("[data-contract]")) {
    const says = el.querySelector("[data-contract-says]"), box = el.querySelector(".pad");
    pad(el, () => { says.innerHTML = `Signed. Your agents start when the beta opens for you: <a href="${document.querySelector("a[href$='beta/'], a[href='#beta']")?.getAttribute("href") ?? "/beta/"}">join the waitlist</a>.`; });
    // Whoever signed the letter finds the same scribble here.
    new IntersectionObserver((es, ob) => { if (!es[0].isIntersecting) return; if (own && !box.dataset.signed) { ob.disconnect(); el.querySelector("[data-scribble]").click(); } }, { threshold: 0.6 }).observe(box);
  }
}

/* A mark below the fold waits until it is seen. Without JavaScript it is simply there. */
function marks() {
  if (calm()) return;
  const ob = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.removeAttribute("data-wait"); ob.unobserve(e.target); } }, { rootMargin: "0px 0px -18% 0px" });
  for (const m of all("main .pk, main .hand")) if (!m.closest("[data-errand], .xo") && m.getBoundingClientRect().top > innerHeight * 0.82) { m.dataset.wait = ""; ob.observe(m); }
}

function papers() { errands(); contracts(); marks(); }

return { papers };
})();
M["site"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Everything on the site that reacts and is neither the demo window nor paper: menus, waitlist, the scenes, the pickers.
const { story, plan, PLAN_END, flow, FLOW_SAYS, meeting } = M["scenes"];
const { MINIS } = M["minis"];
const { morph, calm } = M["morph"];
const { mountAll } = M["demo"];
const { papers } = M["paper"];

const $$ = (q, r = document) => [...r.querySelectorAll(q)];
const typing = (el) => el instanceof HTMLElement && (el.matches("input:not([type=radio], [type=checkbox], [type=range]), textarea, select") || el.isContentEditable);

/* Header menus: one open at a time, Escape and a click outside close it. */
function menus() {
  const all = $$(".top details");
  for (const d of all) {
    d.addEventListener("toggle", () => { if (d.open) for (const o of all) if (o !== d && !o.contains(d) && !d.contains(o)) o.open = false; });
    if (matchMedia("(hover: hover) and (min-width: 960px)").matches && d.matches(".mn")) {
      let t; d.addEventListener("pointerenter", () => { clearTimeout(t); d.open = true; }); d.addEventListener("pointerleave", () => { t = setTimeout(() => { d.open = false; }, 160); });
      d.querySelector("summary").addEventListener("click", (e) => { if (e.detail) { e.preventDefault(); d.open = true; } });
    }
  }
  document.addEventListener("click", (e) => { for (const d of all) if (d.open && !d.contains(e.target)) d.open = false; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") for (const d of all) if (d.open) { d.open = false; if (d.contains(document.activeElement)) d.querySelector("summary").focus(); } });
}

/* On a phone long lists start folded: the footer and the later clauses of the contract. Without a script they stay open. */
const PHONE = matchMedia("(max-width: 640px)");
function folds() {
  for (const d of $$("[data-fold]")) { d.open = !PHONE.matches; d.querySelector("summary").tabIndex = PHONE.matches ? 0 : -1; }
}

/* While the waitlist form or button at the top is in view, the button in the header would say the same thing twice (phones only, site.css). */
let watched;
function twice() {
  const f = document.querySelector(`.intro form[data-waitlist], .page-h .btn[href="/beta/"]`);
  watched?.disconnect(); document.body.toggleAttribute("data-form", Boolean(f));
  if (f) (watched = new IntersectionObserver((es) => { document.body.toggleAttribute("data-form", es.at(-1).isIntersecting); })).observe(f);
}

/* The folder on a phone: a swipe over the sheet turns to the next tab. */
function swipes() {
  for (const el of $$(".leaves")) {
    const tabs = $$("input[name=area]", el.closest(".folder")); let from = null;
    el.addEventListener("touchstart", (e) => { const t = e.touches[0]; from = e.touches.length === 1 ? [t.clientX, t.clientY] : null; }, { passive: true });
    el.addEventListener("touchend", (e) => {
      if (!from) return;
      const t = e.changedTouches[0], x = t.clientX - from[0], y = t.clientY - from[1], next = tabs.findIndex((i) => i.checked) + (x < 0 ? 1 : -1); from = null;
      if (Math.abs(x) > 48 && Math.abs(x) > Math.abs(y) * 1.6 && tabs[next]) tabs[next].checked = true;
    }, { passive: true });
  }
}

/* The screens of the iPhone app stand next to each other. On a phone one fills the width; a swipe or a tap on its name shows the next. */
function screens() {
  for (const el of $$(".phones:not([data-ready])")) {
    el.dataset.ready = ""; const pics = [...el.children], row = document.createElement("div"); row.className = "phones-t";
    const names = pics.map((p, i) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = p.dataset.label; b.addEventListener("click", () => el.scrollTo({ left: i * el.clientWidth, behavior: calm() ? "auto" : "smooth" })); return b; });
    const mark = () => { const at = Math.round(el.scrollLeft / el.clientWidth); names.forEach((b, i) => b.setAttribute("aria-pressed", String(i === at))); };
    row.append(...names); el.before(row); el.addEventListener("scroll", mark, { passive: true }); mark();
  }
}

/* Key caps show while ⌘ (or Ctrl) is held for a moment, the way the app does it. */
function keyCaps() {
  const root = document.documentElement; let t;
  const off = () => { clearTimeout(t); delete root.dataset.keys; };
  addEventListener("keydown", (e) => { off(); if ((e.key === "Meta" || e.key === "Control") && !e.repeat) t = setTimeout(() => { root.dataset.keys = "true"; }, 350); });
  addEventListener("keyup", off); addEventListener("blur", off);
}

/* Waitlist: same address and fields as today (server/waitlist.mjs). */
function waitlist() {
  for (const f of $$("form[data-waitlist]:not([data-ready])")) {
    f.dataset.ready = "true";
    const note = f.querySelector(".note"), before = note.innerHTML;
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const b = f.querySelector("button"), email = f.email.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { note.textContent = "That does not look like an email address."; note.dataset.state = "bad"; f.email.focus(); return; }
      b.disabled = true;
      try {
        const r = await fetch("/api/waitlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, website: f.website.value }) });
        if (!r.ok) throw new Error(String(r.status));
        const { mail } = await r.json().catch(() => ({}));
        note.textContent = `You are on the list. ${mail ? "A mail confirms it, and the next one comes when the beta opens for you." : "I will write when the beta opens for you."}`; note.dataset.state = "ok"; f.dataset.sent = "true";
      } catch { note.innerHTML = `That did not work. Please try again, or write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a>.`; note.dataset.state = "bad"; b.disabled = false; }
    });
    f.email.addEventListener("input", () => { if (note.dataset.state === "bad") { note.innerHTML = before; delete note.dataset.state; } });
  }
}

/* One mail, five steps: the step next to the reading position is on stage. */
function stories() {
  for (const el of $$("[data-story-scene]")) {
    const stage = el.querySelector(".stage"), steps = $$("[data-step]", el); let at = 0;
    const to = (n) => { if (n === at) return; at = n; morph(stage, story(n), { ms: 420 }); steps.forEach((s, i) => s.toggleAttribute("data-on", i === n)); };
    const ob = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) to(+e.target.dataset.step); }, { rootMargin: "-46% 0px -46% 0px" });
    steps.forEach((s) => ob.observe(s));
    stage.addEventListener("click", (e) => { const b = e.target.closest("[data-story]"); if (b) to(b.dataset.story === "yes" ? 4 : 2); });
  }
}

/* The plan runs once when it is seen and stops at the question. */
function plans() {
  for (const el of $$("[data-plan-scene]")) {
    const stage = el.querySelector(".stage"), again = el.querySelector("[data-plan-again]"); let t = 0, timer;
    const draw = () => { morph(stage, plan(t)); again.hidden = t < PLAN_END; };
    const run = () => { clearInterval(timer); timer = setInterval(() => { if (t === 5 || t >= PLAN_END) return clearInterval(timer); t++; draw(); if (t === 5 || t >= PLAN_END) clearInterval(timer); }, 1300); };
    new IntersectionObserver((es, ob) => { if (es[0].isIntersecting) { ob.disconnect(); if (calm()) { t = 5; draw(); } else run(); } }, { threshold: 0.6 }).observe(stage);
    stage.addEventListener("click", (e) => { if (e.target.closest("[data-plan]")) { t = 6; draw(); run(); } });
    again.addEventListener("click", () => { t = 0; draw(); run(); });
  }
}

function flows() {
  for (const el of $$("[data-flow-scene]")) {
    const stage = el.querySelector(".stage"), says = el.querySelector("[data-flow-says]"), o = { model: "cloud", mail: true };
    el.addEventListener("change", (e) => { if (e.target.name.startsWith("model")) o.model = e.target.value; else o.mail = e.target.checked; morph(stage, flow(o)); says.textContent = FLOW_SAYS(o); });
  }
}

function meetings() {
  for (const el of $$("[data-meeting]")) {
    const m = { t: 17, playing: false, tasks: [] }; let last;
    const draw = () => morph(el, meeting(m));
    const tick = (now) => { if (!m.playing) return; const b = Math.floor(m.t); m.t = Math.min(66, m.t + ((now - last) / 1000) * 4); last = now; if (m.t >= 66) m.playing = false; if (Math.floor(m.t) !== b || !m.playing) draw(); requestAnimationFrame(tick); };
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-meet]"), bar = e.target.closest("[data-meet-bar]");
      if (bar) { const r = bar.getBoundingClientRect(); m.t = ((e.clientX - r.left) / r.width) * 66; return draw(); }
      if (!b) return;
      const [k, v] = b.dataset.meet.split(":");
      if (k === "play") { if (m.t >= 66) m.t = 0; m.playing = !m.playing; last = performance.now(); draw(); if (m.playing) requestAnimationFrame(tick); }
      if (k === "seek") { m.t = +v; draw(); }
      if (k === "task") { m.tasks.push(+v); draw(); }
    });
  }
}

/* The small examples next to a paragraph (demo/minis.mjs). */
function minis() {
  for (const el of $$("[data-mini]")) {
    const m = MINIS[el.dataset.mini]; let s = m.start();
    el.addEventListener("click", (e) => { const b = e.target.closest("[data-mini-do]"); if (!b) return; const [name, arg] = b.dataset.miniDo.split(":"); s = m.act(s, name, arg); morph(el, m.draw(s), { ms: 300 }); });
  }
}

/* "What do you use today?": cross out the tools, read where each of them lands. */
function stacks() {
  for (const el of $$("[data-stack]")) {
    const show = () => {
      const on = $$("input[type=checkbox]", el).filter((i) => i.checked).map((i) => i.value);
      const old = new Map($$("[data-lands]", el).map((r) => [r, r.getBoundingClientRect().top]));
      for (const r of $$("[data-lands]", el)) r.hidden = !on.includes(r.dataset.lands);
      el.querySelector("[data-stack-none]").hidden = on.length > 0;
      if (!calm()) for (const [r, top] of old) if (!r.hidden) { const d = top - r.getBoundingClientRect().top; r.animate(top ? [{ transform: `translateY(${d}px)` }, { transform: "none" }] : [{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "cubic-bezier(.22,.8,.24,1)" }); }
    };
    el.addEventListener("change", show); show();
  }
}

/* Pricing: what the list prices of the ticked tools add up to. */
function bills() {
  for (const el of $$("[data-bill]")) {
    const rows = $$(".row", el).map((row) => ({
      tool: row.querySelector("[data-price]"), seats: row.querySelector("input[type=number]"), line: row.querySelector("[data-line-price]"),
    }));
    const presets = $$("[data-example]", el);
    const dollars = (amount) => `$${amount.toLocaleString("en-US")}`;
    const show = () => {
      let total = 0;
      for (const { tool, seats, line } of rows) {
        seats.disabled = !tool.checked;
        const amount = +tool.dataset.price * (seats.validity.valid && seats.value ? seats.valueAsNumber : 1);
        line.textContent = tool.checked ? dollars(amount) : "";
        if (tool.checked) total += amount;
      }
      for (const button of presets) {
        const tools = button.dataset.example.split("|");
        button.setAttribute("aria-pressed", String(rows.every(({ tool }) => tool.checked === tools.includes(tool.value))));
      }
      el.querySelector("[data-sum]").textContent = dollars(total);
      el.querySelector("[data-year]").textContent = `${dollars(total * 12)} a year`;
    };
    for (const button of presets) button.addEventListener("click", () => {
      const tools = button.dataset.example.split("|");
      for (const { tool } of rows) tool.checked = tools.includes(tool.value);
      show();
    });
    for (const { seats } of rows) seats.addEventListener("blur", () => {
      if (!seats.validity.valid || !seats.value) seats.value = "1";
      show();
    });
    el.addEventListener("input", show);
    show();
  }
}

/* The keyboard: choose an area, or press a key and see what it does. */
function keyboards() {
  for (const el of $$("[data-keyboard]")) {
    const map = JSON.parse(el.querySelector("script[type='application/json']").textContent), says = el.querySelector("[data-key-says]"), keys = new Map($$("[data-key]", el).map((k) => [k.dataset.key, k])); let area = "Everywhere";
    const hint = (k) => { const x = map[area][k]; says.innerHTML = ""; if (x) { const b = document.createElement("kbd"); b.textContent = k.length === 1 ? k.toUpperCase() : k; says.append(b, " " + x); } else says.textContent = `${area}: press a key or point at one.`; };
    const paint = () => { for (const [k, n] of keys) { n.toggleAttribute("data-on", k in map[area]); n.disabled = !(k in map[area]); } hint(); };
    el.addEventListener("change", (e) => { area = e.target.value; paint(); });
    el.addEventListener("pointerover", (e) => { const k = e.target.closest("[data-key]"); if (k) hint(k.dataset.key); });
    el.addEventListener("focusin", (e) => { const k = e.target.closest("[data-key]"); if (k) hint(k.dataset.key); });
    let seen = false; new IntersectionObserver((es) => { seen = es[0].isIntersecting; }, { threshold: 0.5 }).observe(el);
    document.addEventListener("keydown", (e) => { const k = e.key === "Backspace" ? "⌫" : e.key.toLowerCase(); if (!seen || typing(e.target) || e.metaKey || e.ctrlKey || !keys.has(k)) return; keys.get(k).setAttribute("data-down", ""); hint(k); });
    document.addEventListener("keyup", () => { for (const k of keys.values()) k.removeAttribute("data-down"); });
    paint();
  }
}

/* Lists with a filter field (integrations, shortcuts) and choices that show one panel (imports, MCP clients). */
function filters() {
  for (const el of $$("[data-filter]")) {
    const f = el.querySelector("input[type=search]"), none = el.querySelector("[data-none]");
    f.addEventListener("input", () => { const q = f.value.trim().toLowerCase(); let any = false; for (const g of $$("[data-group]", el)) { let n = 0; for (const r of $$("[data-row]", g)) { const hit = r.textContent.toLowerCase().includes(q); r.hidden = !hit; n += hit; } g.hidden = !n; any ||= n > 0; } none.hidden = any; });
  }
  for (const el of $$("[data-choice]")) el.addEventListener("change", (e) => { for (const p of $$("[data-panel]", el)) p.hidden = p.dataset.panel !== e.target.value; });
  for (const b of $$("[data-copy]")) b.addEventListener("click", async () => { const t = b.parentElement.querySelector("code").textContent; try { await navigator.clipboard.writeText(t); b.textContent = "Copied"; } catch { b.textContent = "Select and copy"; } setTimeout(() => { b.textContent = "Copy"; }, 1600); });
}

function start() { menus(); keyCaps(); PHONE.addEventListener("change", folds); page(); }
/** Everything inside <main>; the preview calls it again after changing the page. */
function page() { papers(); waitlist(); mountAll(); stories(); plans(); flows(); meetings(); minis(); stacks(); bills(); keyboards(); filters(); swipes(); screens(); folds(); twice(); }

return { start, page };
})();
M["visits"] = (() => {
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Visit statistics with Matomo on the own server, only after a yes (see /privacy/#analytics). Nothing is loaded or sent
// before that. The answer stays in this browser, under the same name as on the old site, so nobody is asked twice.
const KEY = "based-analytics-consent", SITE_ID = "3";
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const write = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* storage is blocked, so the answer counts for this page only */ } };

let loaded = false;
function count() {
  if (loaded) return;
  loaded = true;
  // The address without its question mark: an invitation link must not end up in the statistics.
  (window._paq = window._paq || []).push(["disableCookies"], ["setDoNotTrack", true], ["setTrackerUrl", "/matomo.php"], ["setSiteId", SITE_ID], ["setCustomUrl", location.origin + location.pathname], ["trackPageView"]);
  document.head.append(Object.assign(document.createElement("script"), { async: true, src: "/matomo.js" }));
}

function start() {
  const slip = document.querySelector("[data-visits]"), again = document.querySelector("[data-visits-again]");
  const say = (v) => { write(v); slip.hidden = true; if (v === "accepted") count(); else if (loaded) location.reload(); };
  slip.querySelector("[data-yes]").addEventListener("click", () => say("accepted"));
  slip.querySelector("[data-no]").addEventListener("click", () => say("declined"));
  again.closest("li").hidden = false;
  again.addEventListener("click", () => { slip.hidden = false; slip.querySelector("[data-yes]").focus(); });
  const v = read();
  if (v === "accepted") count();
  else if (!v) {
    // On a phone the slip would cover the app on the first screen, so it waits until somebody has scrolled past it.
    const show = () => { if (matchMedia("(max-width: 640px)").matches && scrollY < innerHeight * 0.9) return; removeEventListener("scroll", show); if (!read()) slip.hidden = false; };
    addEventListener("scroll", show, { passive: true }); show();
  }
}

return { start };
})();
M.site.start();
M.visits.start();
