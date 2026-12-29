// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The areas of the app as a folder with tabs. They have the names from the sidebar (a test compares them).
// Each picture (sample data) shows the whole window, nothing is cut off: shots/area-<id>.webp from a wide window, on small
// screens area-<id>-phone.webp from the app at phone width. The blue notes lie on the window and grow and shrink with it,
// in coordinates of 1360 x 800. Radio fields and :has(), no script.
import { sec } from "./html.mjs";
import { art } from "./ink.mjs";
import { curve } from "./pen.mjs";

const r1 = (x) => Math.round(x * 10) / 10;
/** An arrow drawn by hand from a to b; `k` is how far it bends. */
const arrow = ([x1, y1], [x2, y2], k = 0.18) => { const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), mx = x1 + dx * 0.55 - dy * k, my = y1 + dy * 0.55 + dx * k, a = Math.atan2(y2 - my, x2 - mx), h = Math.min(13, len * 0.3), p = (t) => `${r1(x2 - Math.cos(a + t) * h)} ${r1(y2 - Math.sin(a + t) * h)}`; return `<path d="${curve([[x1, y1], [mx, my], [x2, y2]])}"/><path d="M${p(0.55)}L${r1(x2)} ${r1(y2)}L${p(-0.6)}"/>`; };
/** A circle around a button that does not quite close. */
const loop = (x, y, w, h) => { const pts = []; for (let i = 0; i <= 15; i++) { const t = -2.3 + (i / 14) * Math.PI * 2, k = 1 + i * 0.006; pts.push([x + w / 2 + Math.cos(t) * (w / 2) * k, y + h / 2 + Math.sin(t) * (h / 2) * k]); } return `<path d="${curve(pts)}"/>`; };
/** Words written on the picture, line by line from `x`, `y`, with their arrow. */
const note = (words, x, y, turn, marks) => `<g transform="rotate(${turn} ${x} ${y})">${words.split("|").map((w, i) => `<text x="${x}" y="${y + i * 31}">${w}</text>`).join("")}</g>${marks}`;

/** Id, name in the sidebar, colour, heading, text, page, link text, what the picture shows, drawing, the note on the picture. */
export const AREAS = [
  ["home", "Home", "sun", "Start the day here", "What needs you stands on top. Your projects come after it, and your day stands next to them.", "/workspace/", "How the parts connect", "Home with two requests under Needs you, recent pages, projects and the agenda of the week", "run", note("this is your part", 490, 150, -3, arrow([480, 144], [402, 153], 0.12))],
  ["inbox", "Inbox", "sun", "No need to ask around", "Finished runs, open questions and failures arrive in one list. You read it when you want to.", "/agents/", "What agents report", "Inbox with finished, failed and waiting runs", "ask", note("it says when it failed", 1010, 142, -3, arrow([1000, 137], [926, 148], -0.12))],
  ["chat", "Chat", "lilac", "Pick up where you left off", "Ask your agent to compare prices. The results come back to the same conversation, ready for your next question.", "/agents/", "How agents work", "A conversation with the main agent and its reply to a question", "night", note("the answer comes back here", 813, 310, -3, arrow([803, 303], [702, 300], 0.14))],
  ["projects", "Projects", "mint", "See what’s due before launch", "Follow a project from its first task to its final milestone. Check who owns each step and what needs your review.", "/tasks/", "How to track the work", "Spring launch with tasks, owners and milestone dates", "stack", note("the next milestone", 770, 637, -2, arrow([760, 628], [669, 622], 0.16))],
  ["tasks", "Tasks", "mint", "One list for people and agents", "Board, list and Gantt, with GitHub issues in between. An agent takes a task like a colleague does.", "/tasks/", "More about Tasks", "Task board with the columns Not started, In progress, In review and Completed", "tasks", note("Writer is|an agent", 958, 384, -4, arrow([1008, 352], [984, 268], -0.16))],
  ["calendar", "Calendar", "rose", "Meetings and tasks in one week", "Type an event as a sentence. Tasks stand on the day they are due.", "/calendar/", "More about Calendar", "Week view with events and the tasks of each day", "calendar", note("these are tasks", 1066, 212, -2, arrow([1056, 203], [1000, 197], 0.14))],
  ["mail", "Mail", "sky", "Your accounts share one inbox", "Read and answer from the keyboard, or give the whole conversation to an agent.", "/mail/", "More about Mail", "Conversation list and an open mail from Priya with the button Assign to agent", "mail", note("hand it to Writer right here", 930, 236, -2, loop(1180, 100, 154, 52) + arrow([1108, 204], [1190, 152], 0.18))],
  ["library", "Library", "peach", "Pages, databases, files, people", "A database is a page with rows. Look at them as a table, a board or a timeline.", "/databases/", "More about databases", "Content plan as a table with status, channel and date", "databases", note("ten views, same rows", 870, 122, -3, arrow([860, 113], [750, 152], 0.16))],
  ["agents", "Agents", "lilac", "They ask, you sign", "Before a mail goes out you see who gets it and every word of it. No setting turns the question off.", "/agents/", "More about Agents", "Request to send an email: sender, recipient, subject, full text, Deny and Allow", "pen", note("nothing leaves|before you press this", 960, 478, -2, arrow([950, 484], [852, 494], -0.12))],
];

/** The page opens with Home as a copy to use, so the folder starts with another sheet. */
const tab = ([id, name, t]) => `<label class="tab" data-tone="${t}"><input type="radio" name="area" value="${id}"${id === "mail" ? " checked" : ""}><span>${name}</span></label>`;
const shot = (id, alt) => `<picture><source media="(max-width: 960px)" srcset="/shots/area-${id}-phone.webp" width="780" height="1360"><img src="/shots/area-${id}-1160.webp" srcset="/shots/area-${id}-1160.webp 1160w, /shots/area-${id}.webp 2320w" sizes="(max-width: 1260px) 92vw, 1160px" width="1160" height="682" alt="${alt}" loading="lazy" decoding="async"></picture>`;
const leaf = ([id, , t, h, p, href, go, alt, pic, marks]) => `<article class="leaf" data-tone="${t}" data-area="${id}"><div class="leaf-t"><h3>${h}</h3><div><p>${p}</p><a href="${href}">${go}</a></div>${art(pic)}</div>
<div class="leaf-p">${shot(id, alt)}<svg class="marks" viewBox="0 0 1360 800" aria-hidden="true">${marks}</svg></div></article>`;
export const areas = () => sec("Nine areas, one app", "They have the same names in the sidebar. The pictures come from the app, with made-up data.", `<div class="folder"><fieldset class="tabs"><legend class="sr">Choose an area</legend>${AREAS.map(tab).join("")}</fieldset>
<div class="leaves">${AREAS.map(leaf).join("\n")}</div></div>`);
