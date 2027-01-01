// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The home page answers, in this order: what is it, what does it replace, what do the agents do, what does it look like
// inside, what is different, who is it for, what does it cost. Headlines say it plainly; the jokes stand next to them.
import { demo, join, sec } from "../lib/html.mjs";
import { art } from "../lib/ink.mjs";
import { NAME, PRICE } from "../lib/facts.mjs";
import { areas } from "../lib/areas.mjs";
import { facing, swap } from "../lib/pairs.mjs";
import { contract, invoice, slip } from "../lib/paper.mjs";
import { under } from "../lib/pen.mjs";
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

/** What somebody has open today, and the part of Based that does the same work. */
const REPLACES = [
  ["Mail app", "/mail/", "Mail", "Gmail, iCloud, Fastmail and other IMAP accounts in one inbox, run from the keyboard like Superhuman.", "sky"],
  ["Calendar app", "/calendar/", "Calendar", "Google, iCloud and CalDAV in one week, next to the tasks that are due.", "rose"],
  ["To-do list", "/tasks/", "Tasks", "List, board and Gantt, like in Linear. GitHub issues stay in step.", "mint"],
  ["Notes app", "/notes/", "Notes and databases", "Pages with blocks and tables with views, like in Notion. You can import your Notion workspace.", "peach"],
  ["File storage", "/drive/", "Drive", "Folders, previews and search inside PDFs.", "sun"],
  ["Address book and CRM", "/crm/", "People and CRM", "Contacts, companies, deals, pipeline forecasts and follow-ups.", "sun"],
  ["AI chat", "/agents/", "Agents", "They can read all of the above, do work in it and ask before they send.", "lilac"],
];

const STEPS_AGENT = [
  ["You hand it over.", "Open a mail and press Assign to agent, or put an agent on a task."],
  ["The agent works.", "It reads the conversation, finds the file, checks your calendar and writes a draft. It sees only the areas you opened for it."],
  ["You decide.", "You read the exact text. Press Allow and it goes out. Press Deny and nothing leaves."],
];

/** Headline, text, colour and drawing. */
const DIFFERENT = [
  ["It runs on your own machines.", `One Mac is enough to start. Add a small server when you want a second device, or agents that work while the Mac is off. <a href="/security/">What leaves your server</a>`, "mint", "server"],
  ["The AI asks before it sends.", `No setting turns that off for mail. Each run keeps the list of its steps. <a href="/guides/ai-email-approval/">How approval works</a>`, "sky", "ask"],
  ["You bring your own AI.", `A Claude or ChatGPT subscription, an API key or a model on your machine. Based sells no credits. <a href="/integrations/">What you can connect</a>`, "lilac", "plug"],
  ["The code is public.", `It is open source under the AGPL, and the export contains everything. If I stop one day, your copy keeps running. <a href="/self-hosting/">How to host it</a>`, "sun", "move"],
];
const different = () => `<ul class="gripes">${DIFFERENT.map(([h, p, color, pic]) => `<li data-tone="${color}"><div><h3>${h}</h3><p>${p}</p></div>${art(pic)}</li>`).join("")}</ul>`;

const FIT = [
  ["Personal", "Keep your tasks, appointments, notes and relationships together. One Mac needs no server or account with me."],
  ["Freelancers and founders", "Follow customers from the first enquiry to the project, without moving between mail, CRM and a task manager."],
  ["Small teams", "Start sharing work with colleagues. Accounts and company login are in testing, with the limits shown alongside."],
  ["You are leaving other apps", `Bring your Notion workspace, your mail and contacts. <a href="/import/">See what comes over</a>`],
];
const WAIT = [
  ["You need it today", "The private beta hasn't opened yet. People on the waitlist get a mail when it does."],
  ["Your mail is on Microsoft 365", "Outlook works only where IMAP with a password is still allowed."],
  ["You need a company-wide rollout today", "Mail and agents exist once per server. Individual accounts, shared work and company login still need more real-world testing."],
  ["You want a Windows or Android app", "The web app runs there. iPhone and Apple Watch are in internal testing."],
  ["You want a company behind it", "One person builds this. I'm Elija, in Vienna. You write to me, and I answer."],
];

const FAQ = [
  ["What is Based Notes?", "Based Notes, Based for short, is an open source workspace that keeps mail, calendar, tasks, notes, databases, files and contacts in one app, with AI agents that work in it. It runs on your own server and your own devices."],
  ["Do I need AI to use it?", "No. Notes, databases, tasks, mail and calendar work without a model. You connect one when you want agents."],
  ["Which models can the agents use?", "For yourself, your Claude or ChatGPT subscription through the provider's own command line tool. API keys from Anthropic, OpenAI, Gemini, Mistral, xAI, DeepSeek, Groq and OpenRouter work too, and so does a model on your own machine with Ollama."],
  ["Can a team use it?", "A small one, with limits. Members have their own sign-in and work on what is shared. Mail and agents exist once per server; per-member connections, company-wide governance and enterprise-wide rollout are not ready. Company login is in testing."],
  ["Can I bring my Notion workspace?", `Yes. Pages, databases, relations, views and formulas come over from the export ZIP or through the Notion API. The details are on <a href="/leaving-notion/">Leaving Notion</a>.`],
  ["Is there a hosted version?", PRICE.hosted],
  ["What does it cost?", `${PRICE.line} The <a href="/pricing/">pricing page</a> says what I know today.`],
];

export const home = {
  path: "/", name: "Based", date: "2026-12-29",
  title: "Based Notes: one workspace for life and business",
  description: "Replace separate mail, calendar, tasks, notes, files and CRM apps with one open source workspace. AI you control, on your own Mac or server.",
  faq: FAQ,
  body: `<section class="desk"><div class="wrap intro"><h1>Replace seven apps <span>with ${under("one workspace")}.</span></h1><div><p class="lead">${NAME.full} replaces the apps you switch between all day: mail, calendar, tasks, notes, files and CRM. Agents work in the same context and ask before sending. Free, open source, on your own Mac or server.</p>${join({ id: "waitlist", blue: true })}</div><div class="intro-f"><p class="hand" aria-hidden="true">try it, this one works<svg viewBox="0 0 40 46"><path d="M31 3C33 18 27 31 11 41M12 27 10 41.500 24 41"/></svg></p>${art("look")}</div></div></section>
<section class="band flush intro-w"><h2 class="sr">Try it here</h2><div class="wide">${demo("home")}<p class="cap">A small copy of the app with made-up data. Allow a request, open Mail, type "Buy milk tomorrow" at the bottom, or drag a card in Tasks.</p></div></section>
${sec("It replaces seven apps", "Start with the parts you need. They share one database, so a mail can become a task, and a customer can become a project without losing the context.", swap(REPLACES) + `<a class="more" href="/compare/macro/">Compare Based with Macro</a> <a class="more" href="/compare/">Other comparisons</a>`)}
<section class="desk hero-d" data-tone="lilac"><div class="wrap hero"><div class="hero-t"><h2>Give work to an agent. You press Allow.</h2><ol class="nums">${STEPS_AGENT.map(([h, p]) => `<li><div><h3>${h}</h3><p>${p}</p></div></li>`).join("")}</ol><a class="more" href="/agents/">What agents can do</a><div class="crew">${["wait", "a", "b"].map((k) => art(`crew-${k}`)).join("")}</div></div>${slip()}</div></section>
${areas()}
${sec("What is different here", "", different())}
${contract()}
${sec("Who it is for", "One person today, a growing business tomorrow. The goal is one workspace that scales with you, without forcing company features on personal work. Team features are still in testing.", facing({ h: "A good fit", list: FIT, you: false }, { h: "Better wait", list: WAIT, foot: `What comes next is on the <a href="/roadmap/">roadmap</a>.` }))}
${sec("Free for you. Companies pay for help.", PRICE.company, `<div class="inv-w" data-tone="mint">${invoice()}<div><p>${PRICE.app} What you do pay for is your own server, if you want one, and your own model account, if you want agents.</p><a class="more" href="/pricing/">Pricing, and what your apps cost today</a>${art("pockets")}</div></div>`)}`,
};
