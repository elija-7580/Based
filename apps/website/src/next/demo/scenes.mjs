// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Small scenes that explain one thing each. Same idea as the demo: a pure function from state to HTML, things with a
// name (`data-f`) keep their identity between two states.
import { circle, esc, icon } from "./views.mjs";

/** One mail from Priya, followed until it is answered. `step` 0 to 4. */
export function story(step) {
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
export const PLAN_END = 7;
export function plan(t) {
  const st = (n) => (n.asks && t >= 5 && t < 6 ? "needs" : t >= n.at[1] ? "done" : t >= n.at[0] ? "working" : "open");
  const W = 212, H = 92, X = (n) => n.x * 262 + 4, Y = (n) => n.y * 128 + 4;
  const edges = NODES.flatMap((n) => (n.after ?? []).map((f) => { const m = NODES.find((k) => k.id === f); const x1 = X(m) + W, y1 = Y(m) + H / 2, x2 = X(n), y2 = Y(n) + H / 2, c = (x2 - x1) / 2; return `<path data-on="${st(m) === "done"}" pathLength="1" d="M${x1} ${y1}C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2} ${y2}"/>`; })).join("");
  const words = { open: "Waits", working: "Working", needs: "Needs you", done: "Done" };
  return `<div class="pl"><svg class="pl-e" viewBox="0 0 1006 228" aria-hidden="true">${edges}</svg>${NODES.map((n) => `<div class="pl-n" data-s="${st(n)}" style="--x:${X(n)};--y:${Y(n)}"><p>${circle(st(n), "p:" + n.id)}${words[st(n)]}<span>${n.who}</span></p><strong>${esc(n.title)}</strong>${st(n) === "needs" ? `<button type="button" class="ab blue" data-plan="yes">Allow</button>` : ""}</div>`).join("")}</div>`;
}

/** Where the data goes. `o` = { model: "none" | "cloud" | "local", mail: bool } */
export function flow(o) {
  const line = (on, label) => `<div class="fl-l" data-on="${on}"><i></i><span>${label}</span></div>`;
  const cloud = o.model === "cloud", local = o.model === "local";
  return `<div class="fl"><section class="fl-b"><div data-lv="4">Your devices</div><p>Mac, browser, iPhone</p><small>Each one holds all pages and databases and works offline.</small></section>
  ${line(true, "Sync, inside your own network")}
  <section class="fl-b srv"><div data-lv="4">Your server</div><p>${icon("server")}Based in Docker</p><p>${icon("table")}One database file, files, backups</p><p data-f="ol" data-off="${!local}">${icon("agents")}${local ? "Ollama answers here" : "Room for Ollama"}</p></section>
  <div class="fl-r">${line(cloud, cloud ? "The text of a request" : "Nothing goes to a model outside")}<section class="fl-b" data-off="${!cloud}"><div data-lv="4">Model provider</div><p>${cloud ? "Claude, ChatGPT or an API key" : "Not connected"}</p></section>
  ${line(o.mail, o.mail ? "Your mail and calendar accounts" : "No accounts connected")}<section class="fl-b" data-off="${!o.mail}"><div data-lv="4">Mail and calendar</div><p>${o.mail ? "IMAP, SMTP, CalDAV" : "Not connected"}</p></section></div></div>`;
}
export const FLOW_SAYS = (o) => `${{ none: "No model is connected. Notes, tasks, mail and calendar work without one.", cloud: "Agents run on your server and send the text of a request to the provider you chose, under your own account.", local: "Agents run on your server and the model does too. No text goes to a model provider." }[o.model]} ${o.mail ? "Your server talks to your mail and calendar provider directly." : "Mail and calendar stay off until you add an account."}`;

/** A meeting: play, click a line, turn a line into a task. */
export const TALK = [
  [4, "Ann", "The menu page is done. The reservations form still shows no errors when a field is empty."],
  [17, "Lena", "I can fix that by Wednesday. It is the validation, not the layout."],
  [31, "Priya", "Could you send me the final offer by Thursday? The shop can wait."],
  [46, "Ann", "Yes. I will also book a call for Tuesday at ten."],
  [58, "Lena", "Then I need the photos from Tomás before Friday."],
];
export const talkTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
export function meeting(m) {
  const on = TALK.reduce((a, l, i) => (m.t >= l[0] ? i : a), -1);
  return `<div class="mt"><div class="mt-p"><button type="button" class="ab" data-meet="play">${m.playing ? "Pause" : "Play"}</button><div class="mt-bar" data-meet-bar><i style="width:${(m.t / 66) * 100}%"></i>${TALK.map((l) => `<b style="left:${(l[0] / 66) * 100}%"></b>`).join("")}</div><time>${talkTime(m.t)} / 1:06</time></div>
  <ol class="mt-l">${TALK.map(([t, who, text], i) => `<li data-on="${i === on}"><button type="button" class="mt-t" data-meet="seek:${t}">[${talkTime(t)}]</button><div><strong>${who}</strong><p>${esc(text)}</p></div>${m.tasks.includes(i) ? `<span class="mt-k">Task added</span>` : `<button type="button" class="ab" data-meet="task:${i}">Make a task</button>`}</li>`).join("")}</ol>
  <div class="mt-s"><div data-lv="4">Tasks from this call</div>${m.tasks.length ? m.tasks.map((i) => `<p data-f="mt:${i}">${circle("open")}<span>${esc(TALK[i][2].split(". ")[0].replace(/\.$/, ""))}</span><em>[${talkTime(TALK[i][0])}]</em></p>`).join("") : `<p class="a-none">None yet. Pick a line.</p>`}</div></div>`;
}
