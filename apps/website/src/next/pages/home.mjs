// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { cols, demo, join, sec, shot, split, status } from "../lib/html.mjs";
import { story, flow, FLOW_SAYS } from "../demo/scenes.mjs";

/** Tool, what of it lands where in Based, page. Used on the home page and on /compare/. */
export const STACK = [
  ["notion", "Notion", "Pages, databases, relations and views, imported from your export or over the API.", "/compare/notion/", true],
  ["linear", "Linear", "Tasks with status, priority and projects. GitHub issues stay in step, with their pull requests and checks.", "/compare/linear/", true],
  ["macro", "Macro", "The one-place idea: mail, tasks, files, calls and contacts next to each other, on your own server.", "/compare/macro/"],
  ["superhuman", "Superhuman", "Mail from the keyboard: J, K, E. With any IMAP account, and agents that draft and then ask.", "/compare/superhuman/", true],
  ["busycal", "BusyCal", "Calendar with entry by sentence, calendar sets and one key for every view.", "/compare/busycal/"],
  ["things", "Things", "A calm list for today, and a task that can also go to an agent.", "/compare/things/"],
  ["multica", "Multica", "Agents as teammates: assign a task, build squads, watch the runs on a board.", "/compare/multica/"],
  ["plane", "Plane", "Projects with a board, a Gantt chart and milestones on your own machine.", "/compare/plane/"],
  ["appflowy", "AppFlowy", "Self-hosted pages and databases, with AI where you type.", "/compare/appflowy/"],
  ["anytype", "Anytype", "Every device holds everything and works offline. Objects link to each other.", "/compare/anytype/"],
  ["obsidian", "Obsidian", "Your vault comes over with links and folders, and a graph shows what belongs together.", "/compare/obsidian/"],
];
export const stack = () => `<div class="stk" data-stack><fieldset class="opts"><legend class="opts-l">I use</legend>${STACK.map(([id, n, , , on]) => `<label class="opt"><input type="checkbox" value="${id}"${on ? " checked" : ""}>${n}</label>`).join("")}</fieldset><div class="stk-l">${STACK.map(([id, n, t, h, on]) => `<div data-lands="${id}"${on ? "" : " hidden"}><strong>${n}</strong><p>${t}</p><a href="${h}">Compare</a></div>`).join("")}<p class="stk-n" data-stack-none hidden>Pick at least one and I will show you where it goes.</p></div></div>`;

const STEPS = [
  ["A mail comes in.", "Priya wants the final offer by Thursday. The mail sits in the same app as your tasks, so nothing has to be copied over."],
  ["It becomes a task.", "One key, and the task knows where it came from. Project, priority and date are fields you can sort by, like in any database."],
  ["You give it to an agent.", "Writer reads the conversation, finds the offer in Drive and checks when you are free. It runs on your server, also when your laptop is closed."],
  ["It asks before it sends.", "You see the exact text that would go out. Press Allow and see what happens."],
  ["Done, and you can check.", "The task is closed, the reply is in the conversation, and the run keeps every step it took."],
];
export const storyScene = () => `<div class="story" data-story-scene><ol class="steps-t">${STEPS.map(([h, p], i) => `<li data-step="${i}"${i ? "" : " data-on"}><h3>${h}</h3><p>${p}</p></li>`).join("")}</ol><div class="stick"><div class="stage">${story(0)}</div></div></div>`;

let n = 0;
export const flowScene = () => { const g = `model-${++n}`, o = { model: "cloud", mail: true }; return `<div data-flow-scene><fieldset class="opts"><legend class="sr">What is connected</legend>${[["cloud", "Claude or ChatGPT"], ["local", "A model on my server"], ["none", "No model"]].map(([v, l]) => `<label class="opt"><input type="radio" name="${g}" value="${v}"${v === "cloud" ? " checked" : ""}>${l}</label>`).join("")}<label class="opt"><input type="checkbox" name="mail" checked>Mail and calendar</label></fieldset><div class="scene"><div class="stage">${flow(o)}</div></div><p class="cap" data-flow-says aria-live="polite">${FLOW_SAYS(o)}</p></div>`; };

export const STATUS = [
  ["Mac app", "macOS 13 or later. Opens your workspace from the disk and works offline.", "done", "Private beta"],
  ["Web app", "Runs in the browser from your own server.", "done", "Private beta"],
  ["Server", "Docker, tested with Tailscale. Agents, mail and sync run here.", "done", "Private beta"],
  ["iPhone and Apple Watch", "Ideas by voice, inbox and approvals.", "working", "Internal testing"],
  ["Hosted version", "For people who don't want to run a server.", "open", "Planned"],
  ["Windows, Linux and Android apps", "The web app runs there today.", "open", "Planned"],
];

const FAQ = [
  ["What is Based?", "A workspace that keeps tasks, mail, calendar, notes, databases and files in one app, with AI agents that work in it. It is open source and runs on your own server and your own devices."],
  ["Do I need AI to use it?", "No. Notes, databases, tasks, mail and calendar work without a model. You connect one when you want agents."],
  ["Which models can the agents use?", "Your Claude or ChatGPT subscription through the provider's own command line tool, API keys from Anthropic, OpenAI, Gemini, Mistral, xAI, DeepSeek, Groq and OpenRouter, or a model on your own machine with Ollama."],
  ["Can I bring my Notion workspace?", `Yes. Pages, databases, relations, views and formulas come over from the export ZIP or through the Notion API. The details are on <a href="/leaving-notion/">Leaving Notion</a>.`],
  ["What does it cost?", `Nothing during the beta. Pricing for a hosted version is coming soon, the <a href="/pricing/">pricing page</a> says what I know today.`],
];

export const home = {
  path: "/", name: "Based", date: "2026-12-24",
  title: "Based: open source workspace where agents ask first",
  description: "Tasks, mail, calendar, notes and databases in one open source app on your own server. AI agents do the work and ask before they send or delete.",
  faq: FAQ, end: "Get in when the beta opens.",
  body: `<div class="wrap hero"><h1><span>Agents do the work.</span> <span>You say yes or no.</span></h1><div><p class="lead">Based is one open source app for tasks, mail, calendar, notes and databases, with AI agents that work in it. It runs on your own server, imports your Notion workspace and uses the Claude or ChatGPT subscription you already have.</p>${join({ id: "waitlist" })}</div></div>
<div class="wide">${demo("home")}<p class="cap">A small copy you can use, with made-up data. Hold ⌘ to see the keys, press Allow, type "Buy milk tomorrow" in the field at the bottom, or open Tasks and drag a card on the board.</p></div>
<section class="band" style="margin-top:84px"><div class="wrap"><div class="head"><h2>One email, start to finish.</h2><p>The same thing moves from mail to task to agent and back. You don't carry it between apps.</p></div>${storyScene()}</div></section>
${sec("What do you use today?", "Based takes ideas from products I like. Tick yours and see where each one goes.", stack())}
${sec("One table. Look at it the way you need it.", `Ten views on the same rows: table, board, timeline, gallery, chart, calendar, list, form, map and dashboard. <a href="/databases/">More on databases</a>`, `<div class="wide" style="width:100%">${demo("database", { bare: true, short: true, label: "Database demo with five views, sample data" })}</div>`)}
${split("Your week, next to your work.", ["Google, iCloud, Fastmail, Infomaniak and any CalDAV calendar in one week view. Tasks with a date show up in it too.", "Type \"Lunch with Joe Wednesday 12:30 at Cafe Blue\" and the event is there. English and German."], shot("calendar", "Week view of the Based calendar with meetings and tasks", { crop: true }), { link: ["/calendar/", "How the calendar works"] })}
${split("See what your agents are doing.", ["Every run sits on a board: needs you, working, done, failed. Open one and read each step, the result and what it wants to do next.", "Agents can form squads with a lead, follow a plan with dependencies and run on a schedule."], shot("runs", "Board with agent runs sorted by needs you, working, done and failed", { crop: true }), { flip: true, link: ["/agents/", "How agents work"] })}
${sec("It runs on your server. You choose what leaves it.", `Switch the parts on and off and see where your data goes. <a href="/self-hosting/">How to host it</a>`, flowScene())}
${sec("Where it stands", "Based is built by one person, in the open. This is the honest list for December 2026.", status(STATUS) + `<p class="cap">What comes next is on the <a href="/roadmap/">roadmap</a>.</p>`)}
${sec("Free during the beta. Pricing is coming soon.", "Running it on your own server stays free under the AGPL.", cols([["Private beta", "Everything, at no cost, while I invite people in small groups.", "/beta/"], ["Self-hosted", "The code is on GitHub. Install it, change it, keep it.", "/self-hosting/"], ["Hosted by me", "For everyone who doesn't want a server. Price not set yet.", "/pricing/"]]))}`,
};
