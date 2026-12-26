// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The home page tells one thing: your software sends you on errands. Each section is a paper from that office.
import { demo, join, sec } from "../lib/html.mjs";
import { art } from "../lib/ink.mjs";
import { NAME, PRICE } from "../lib/facts.mjs";
import { areas } from "../lib/areas.mjs";
import { contract, crossout, fineprint, invoice, slip } from "../lib/paper.mjs";
import { fix, ring } from "../lib/pen.mjs";
import { story, flow, FLOW_SAYS } from "../demo/scenes.mjs";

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
  ["Windows, Linux and Android apps", "The web app runs there today.", "open", "Planned"],
];

/** Complaint, what Based does about it, colour and drawing. */
const COMPLAINTS = [
  ["You carry things from one app to the next.", `Mail, tasks, calendar, notes, files and contacts share one database. A mail becomes a task with one key, and the link back stays. <a href="/workspace/">How the parts connect</a>`, "rose", "stack"],
  ["The AI only knows what you paste into it.", `Agents read the mail, pages, files and calendars you let them read, on their own. You choose the areas for each one. <a href="/agents/">What agents can do</a>`, "lilac", "ask"],
  ["It did something, and you found out later.", `Sending a mail always waits for you. Each run keeps the list of its steps, and you can take back what an agent changed. <a href="/guides/ai-email-approval/">How approval works</a>`, "sky", "mail"],
  ["Your clients' papers sit on somebody else's server.", `Based runs on a machine of yours, a small VPS or a box under the desk. What leaves it stands on one page. <a href="/security/">What leaves your server</a>`, "mint", "server"],
  ["You pay for AI twice.", `Connect the Claude or ChatGPT subscription you have, an API key or a model on your own machine. Based sells no credits. <a href="/pricing/">What it costs</a>`, "peach", "pockets"],
  ["One day they shut it down.", `The code is public under the AGPL, and the export contains everything. Your copy runs without me. <a href="/self-hosting/">How to host it</a>`, "sun", "move"],
];

const complaints = () => `<ul class="gripes">${COMPLAINTS.map(([h, p, color, pic]) => `<li data-tone="${color}"><div><h3>${h}</h3><p>${p}</p></div>${art(pic)}</li>`).join("")}</ul>`;

const FINE = [
  ["One person builds this.", "I'm Elija, in Vienna. There is no support desk. You write to me, and I answer."],
  ["It is a private beta.", "Things break. Keep a second copy of whatever you can't lose."],
  ["Your mail, your agents.", "Other people sign in with their own account and work on what you share with them. Members have no mail and no agents. Admins you appoint work with yours."],
  ["Company login is new.", "It passes its tests, but nobody has signed in with a real company account yet. SAML doesn't exist."],
  ["Microsoft 365 is missing.", "Outlook mail works only where IMAP with a password is still allowed."],
  ["Mac and browser first.", "iPhone and Apple Watch are in internal testing. On Windows, Linux and Android you use the web app."],
];

const FAQ = [
  ["What is Based Notes?", "Based Notes, Based for short, is an open source workspace that keeps mail, calendar, tasks, notes, databases, files and contacts in one app, with AI agents that work in it. It runs on your own server and your own devices."],
  ["Do I need AI to use it?", "No. Notes, databases, tasks, mail and calendar work without a model. You connect one when you want agents."],
  ["Which models can the agents use?", "For yourself, your Claude or ChatGPT subscription through the provider's own command line tool. API keys from Anthropic, OpenAI, Gemini, Mistral, xAI, DeepSeek, Groq and OpenRouter work too, and so does a model on your own machine with Ollama."],
  ["Can a team use it?", "A small one, with limits. You invite people with a code, and everyone signs in with their own account. Members see only what you share with them, admins see the whole workspace. Mail and agents exist once per server."],
  ["Can I bring my Notion workspace?", `Yes. Pages, databases, relations, views and formulas come over from the export ZIP or through the Notion API. The details are on <a href="/leaving-notion/">Leaving Notion</a>.`],
  ["Is there a hosted version?", PRICE.hosted],
  ["What does it cost?", `${PRICE.line} The <a href="/pricing/">pricing page</a> says what I know today.`],
];

export const home = {
  path: "/", name: "Based", date: "2026-12-26",
  title: "Based Notes: open source workspace, agents ask first",
  description: "Mail, calendar, tasks, notes and databases in one open source app on your own server. AI agents run the errands between them and ask before they send.",
  faq: FAQ,
  body: `<section class="desk hero-d"><div class="wrap hero"><div class="hero-t"><h1><span>Your software</span> <span>has ${fix("you", "agents")}</span> <span>running errands.</span></h1><p class="lead">${NAME.full} is an open source workspace that runs on your own server. Mail, calendar, tasks, notes, files and databases live in one app, and AI agents do the running between them. No mail goes out until you sign it off.</p>${join({ id: "waitlist", blue: false })}<div class="crew">${["wait", "a", "b"].map((k) => art(`crew-${k}`)).join("")}</div></div>${slip()}</div></section>
<section class="band"><div class="wrap num"><p class="num-n" aria-hidden="true">${ring("1,200")}</p><div><h2><span class="sr">1,200 </span>times a day, an office worker switches windows.</h2><p>Nearly 1,200, to be fair. A study counted it for 137 people at three Fortune 500 companies, and finding their way back in cost them just under four hours a week. The apps are good. Nobody is hired to walk between them, so you do it.</p><p class="cap"><a href="https://www.physicianleaders.org/articles/how-much-time-and-energy-do-we-waste-toggling-between-applications" rel="noopener">Murty, Dadlani and Das, Harvard Business Review, 2022</a></p></div></div></section>
${sec("Complaints, and what becomes of them", "", complaints())}
<section class="band"><div class="wrap"><div class="head"><h2>One office. Go in and touch things.</h2><p>A small copy of the app with made-up data. Allow a request, open Mail, type "Buy milk tomorrow" in the field at the bottom, or drag a card in Tasks.</p></div></div><div class="wide">${demo("home")}</div></section>
${areas()}
${contract()}
${sec("What do you use today? Cross it out.", `Then read where its work goes. Each comparison also says when the other app is the better choice.`, crossout())}
${sec("Free for you. Companies pay for help.", PRICE.company, `<div class="inv-w" data-tone="mint">${invoice()}<div><p>${PRICE.app} What you do pay for is your own server, if you want one, and your own model account, if you want agents.</p><a class="more" href="/pricing/">Pricing, and what your apps cost today</a>${art("pockets")}</div></div>`)}
${sec("The fine print, in large print", "", fineprint(FINE) + `<p class="cap">What comes next is on the <a href="/roadmap/">roadmap</a>.</p>`)}`,
};
