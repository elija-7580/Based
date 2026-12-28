// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The papers on the desk: errand slip with its letter, the contract, the invoice, the list to cross out.
// Everything stands complete in the HTML; client/paper.mjs only changes `data-` attributes.
import { PRICE } from "./facts.mjs";
import { art } from "./ink.mjs";
import { SCRIBBLE, fix, line, ring } from "./pen.mjs";

const pad = (id, label) => `<div class="pad" data-pad="${id}"><svg viewBox="0 0 240 90" preserveAspectRatio="xMinYMid meet" aria-hidden="true"><path pathLength="1" d=""/></svg><span class="pad-l" aria-hidden="true">Sign here</span></div><p class="pad-b"><button type="button" class="btn primary" data-scribble="${SCRIBBLE}">Scribble for me</button>${label}</p>`;

/* ---------- One email, seven errands ---------- */
const ERRANDS = [
  ["09:22", "Mail", "Read what she wants", "agent"], ["09:24", "Drive", "Find the offer", "agent"], ["09:27", "Notes", "Look up the deal", "agent"],
  ["09:31", "Calendar", "Find a free hour", "agent"], ["09:36", "Tasks", "Write it all down", "agent"], ["09:41", "AI chat", "Explain it again", "nobody"], ["09:55", "Mail", "Send the answer", ""],
];
export const slip = () => `<div class="errand" data-errand data-s="0"><div class="sheet slip" role="group" aria-label="What one email costs you in errands, a made-up example">
<p class="slip-h"><strong>One email, seven errands</strong><span>Monday morning, a mail from Priya</span></p>
<table><thead><tr><th scope="col">Time</th><th scope="col">Where</th><th scope="col">What</th><th scope="col">Who</th></tr></thead><tbody>${ERRANDS.map(([t, w, what, who]) => `<tr><td>${t}</td><th scope="row">${w}</th><td>${what}</td><td>${who ? fix("You", who) : ring("You")}</td></tr>`).join("")}</tbody></table>
<p class="slip-t"><span>In total</span><span>${fix("7 errands, 33 minutes", "1 signature")}</span></p>
<div class="slip-b"><button type="button" class="btn big primary" data-errand-do="hand">Hand it over</button><p data-errand-says aria-live="polite">See what is left for you.</p></div></div>
<div class="sheet letter" role="group" aria-label="Letter that waits for your signature" tabindex="-1" hidden><p class="letter-h"><strong>To Priya Raman</strong><span>Offer Harbour Café.pdf attached</span></p><p>Hi Priya, here is the final offer: menu page and reservations now, the shop later. Would Tuesday at 10:00 work for the timeline?</p>${pad("letter", `<button type="button" class="btn" data-errand-do="deny">Don't send</button>`)}<p class="stamp" aria-hidden="true">Sent</p></div></div>`;

/* ---------- The contract ---------- */
const CLAUSES = [
  ["Work", "The Agents read mail, tasks, pages, files and calendars, do the research, write drafts and keep lists in order. They work on the Employer's server, also when the Employer's laptop is closed."],
  ["Signature", "No mail, no invitation and no comment on GitHub goes out without the Employer's approval. An approval covers one step, once. For sending mail there is no setting that turns the question off.", "I looked. There is none."],
  ["Place of work", "The Employer's own server. The Agents use the areas and tools they were given and no others."],
  ["Records", "Each run keeps the list of its steps. Text written by an Agent is marked with its name, and its changes can be taken back."],
  ["Pay", "Based sells no AI credits. One person can bring their own Claude or ChatGPT subscription. A team needs an API key, its own contract with a provider or a model on its own machine."],
  ["Termination", "At any time and without notice. Everything can be exported as Markdown, CSV or a lossless archive, and the code stays public under the AGPL-3.0.", "take the files with you"],
];
const clause = ([h, p, note], i) => `<li><h3>§ ${i + 1} ${h}</h3><p>${p}</p>${note ? `<p class="hand note-m">${note}</p>` : ""}</li>`;
/** On a phone the clauses after the second are folded ([data-fold], client/site.mjs). */
export const contract = () => `<section class="desk" data-tone="lilac"><div class="wrap con-w"><div class="con-i"><h2>The agents have a contract.</h2><p>What you can expect from them, in writing. Every clause describes what the app does today.</p><a class="more" href="/agents/">How agents work</a>${art("pen")}</div>
<div class="sheet con" data-contract><p class="con-h"><strong>Contract of employment</strong><span>between you (the Employer) and your agents (the Agents)</span></p><ol>${CLAUSES.slice(0, 2).map(clause).join("")}</ol><details class="con-d" open data-fold><summary>Read § 3 to § ${CLAUSES.length}</summary><ol start="3">${CLAUSES.slice(2).map((c, i) => clause(c, i + 2)).join("")}</ol></details>
<div class="con-s"><div><p class="con-n">The Employer</p>${pad("contract", "")}</div><div><p class="con-n">The Agents</p><p class="con-a">Writer<br>Researcher<br>Main agent</p></div></div><p class="con-f" data-contract-says aria-live="polite">Not a legal document. The clauses are true all the same.</p></div></div></section>`;

/* ---------- The invoice ---------- */
export const invoice = () => `<div class="sheet inv"><p class="inv-h"><strong>Invoice</strong><span>December 2026</span></p><table><thead><tr><th scope="col">Item</th><th scope="col">Amount</th></tr></thead><tbody>
<tr><th scope="row">The app, every feature</th><td>$0.00</td></tr><tr><th scope="row">Your own server software</th><td>$0.00</td></tr><tr><th scope="row">AI credits</th><td>none sold</td></tr><tr><th scope="row">Support for companies</th><td>${PRICE.soon}</td></tr><tr><th scope="row">Company licence</th><td>${PRICE.soon}</td></tr></tbody><tfoot><tr><th scope="row">Due today</th><td>${ring("$0.00")}</td></tr></tfoot></table></div>`;

/* ---------- What do you use today? ---------- */
/** Tool, what of it lands where in Based, page. Used on the home page and on /compare/. */
export const STACK = [
  ["notion", "Notion", "Pages, databases, relations and views, imported from your export or over the API.", "/compare/notion/", true],
  ["linear", "Linear", "Tasks with status, priority and projects. GitHub issues stay in step, with their pull requests and checks.", "/compare/linear/"],
  ["macro", "Macro", "The one-place idea: mail, tasks, files, calls and contacts next to each other, on your own server.", "/compare/macro/"],
  ["superhuman", "Superhuman", "Mail from the keyboard: J, K, E. With any IMAP account, and agents that draft and then ask.", "/compare/superhuman/"],
  ["busycal", "BusyCal", "Calendar with entry by sentence, calendar sets and one key for every view.", "/compare/busycal/"],
  ["things", "Things", "A calm list for today, and a task that can also go to an agent.", "/compare/things/"],
  ["multica", "Multica", "Agents as teammates: assign a task, build squads, watch the runs on a board.", "/compare/multica/"],
  ["plane", "Plane", "Projects with a board, a Gantt chart and milestones on your own machine.", "/compare/plane/"],
  ["appflowy", "AppFlowy", "Self-hosted pages and databases, with AI where you type.", "/compare/appflowy/"],
  ["anytype", "Anytype", "Every device holds everything and works offline. Objects link to each other.", "/compare/anytype/"],
  ["obsidian", "Obsidian", "Your vault comes over with links and folders, and a graph shows what belongs together.", "/compare/obsidian/"],
  ["evernote", "Evernote", "Each notebook becomes a database with tags and dates. There is no limit for notes.", "/compare/evernote/"],
  ["fantastical", "Fantastical", "Calendar with entry by sentence, next to mail and tasks. No subscription.", "/compare/fantastical/"],
];
export const crossout = () => `<div class="stk" data-stack><fieldset class="xos"><legend class="sr">Apps you use today</legend>${STACK.map(([id, n, , , on]) => `<label class="xo"><input type="checkbox" value="${id}"${on ? " checked" : ""}><span>${line(n)}</span></label>`).join("")}</fieldset><div class="stk-l">${STACK.map(([id, n, t, h]) => `<div data-lands="${id}"><strong>${n}</strong><p>${t}</p><a href="${h}">Compare</a></div>`).join("")}<p class="stk-n" data-stack-none hidden>Nothing crossed out. Click a name and read where its work goes.</p></div></div>`;
