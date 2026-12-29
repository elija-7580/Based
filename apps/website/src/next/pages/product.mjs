// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Product pages. Every claim here is something the main version does today; what is missing stands under "not yet".
import { circle, demo, mini, open, phone, sec, shot, split, stage, status, table } from "../lib/html.mjs";
import { chip, desk, facing, hand, keys, matrix, notYet, plate, readers, relay, state, swap, thoughts, tick, tiles, typed, views, watch } from "../lib/pairs.mjs";
import { ring, strike, under } from "../lib/pen.mjs";
import { plan, meeting } from "../demo/scenes.mjs";
import { icon } from "../demo/views.mjs";
import { storyScene } from "./home.mjs";

const P = [["/workspace/", "Product"]];
const D = "2026-12-25";
/** One row of a sheet: what it is, a sign and the value. */
const fact = (what, sign, value) => `<div><dt>${what}</dt><dd>${sign}${value}</dd></div>`;
/** Sentences on the calendar page with what the parser of the app makes of them on Monday, 11 January 2027, at 09:40. A test runs them. */
export const SENTENCES = [
  ["Zahnarzt Donnerstag 16 Uhr", "Zahnarzt", "Thursday 14 January, 16:00 to 17:00"],
  ["Design review tomorrow 2pm [45m]", "Design review", "Tuesday 12 January, 14:00 to 14:45"],
  ["Yoga every Tuesday 18:00 until June 1 /private", "Yoga", "Every Tuesday until 1 June, 18:00 to 19:00", "In the calendar Private"],
  ["Lunch with Joe Wednesday 12:30 at Cafe Blue", "Lunch with Joe", "Wednesday 13 January, 12:30 to 13:30", "At Cafe Blue"],
];

export const product = [
  {
    path: "/workspace/", name: "Product", date: D, app: true,
    title: "Self-hosted workspace: tasks, mail, notes, databases",
    description: "One open source app for tasks, mail, calendar, notes, databases, files and contacts, on your own server. See every part of Based and how they connect.",
    body: open(`Nine apps that have ${under("never met")}.`, "Your mail doesn't know your tasks, and your calendar doesn't know your notes, so you introduce them to each other all day. Based is a self-hosted workspace where mail, calendar, tasks, notes, databases, files, contacts, meetings and AI agents share one database.") +
      stage(shot("home", "Based Home with two approvals, the projects and the agenda for Monday", { eager: true })) +
      sec("One email, start to finish.", "The same thing moves from mail to task to agent and back. You don't carry it between apps.", storyScene()) +
      sec("Nine windows, one app.", "Every part works on its own. Together they know about each other, and that is the point.", swap([
        ["Mail client", "/mail/", "Mail", "All accounts in one inbox, run from the keyboard.", "sky"], ["Calendar app", "/calendar/", "Calendar", "Google, iCloud and CalDAV, typed as a sentence.", "rose"],
        ["To-do list", "/tasks/", "Tasks and projects", "List, board, Gantt, and your GitHub issues.", "mint"], ["Wiki", "/notes/", "Notes and docs", "Blocks, a slash menu and links in both directions.", "peach"],
        ["Database tool", "/databases/", "Databases", "Relations, rollups and formulas in ten views.", "peach"], ["Address book", "/crm/", "People and CRM", "Contacts, companies, pipelines, follow-ups.", "sun"],
        ["File storage", "/drive/", "Drive", "Folders, previews and search inside PDFs.", "sun"], ["Call recorder", "/meetings/", "Meetings", "The transcript is written on your own machine.", "rose"],
        ["AI chat", "/agents/", "Agents", "They do the errand and ask before they send.", "lilac"]])) +
      split("Things link to each other.", ["Type @ anywhere and pick a page, a task, a person, a file or an event. The other side shows the link too.", "The graph draws those links, so you see which mail, call and task belong to a project."], shot("graph", "Graph view with linked pages, tasks and people", { crop: true })) +
      split("Find anything with one key.", ["⌘K searches pages, tasks, mail, people and files. The same field runs commands.", "Every area has its own keys as well, and holding ⌘ shows them."], shot("search", "Search window over the workspace", { crop: true }), { flip: true, link: ["/keyboard/", "All shortcuts"] }),
    faq: [["Do I have to use all of it?", "No. Areas you don't need can stay empty. Notes and tasks are a good start."], ["Where does the data live?", "On your devices and on your own server. Each device holds all pages and databases and works offline. Files are fetched when you open them."], ["Can other people work in it?", "Yes. Invite people to a page or send a link, with full, edit, comment or view rights. A page can also be published as read-only."]],
    next: [["/compare/", "Comparisons", "Based next to Notion, Macro, Linear and eight others."], ["/import/", "Import", "What comes over from the app you use now."], ["/self-hosting/", "Self-hosting", "What you need to run it."]],
  },
  {
    path: "/agents/", name: "Agents", crumbs: P, date: D, app: true,
    title: "Self-hosted AI agents that ask before they act",
    description: "Give a task to an AI agent on your own server. It reads mail, tasks and pages, shows every step and waits for your yes before it sends or deletes.",
    body: open(`Hand over the errand. Keep the ${under("signature")}.`, "An assistant who signs your letters without showing them to you would not last a week. Based runs AI agents on your own server that read, research and draft, also while your laptop is closed, and stop before anything goes out.") +
      stage(demo("agents", { bare: true, label: "Agent runs demo, sample data" }) + `<p class="cap">Press Allow, or Y. Retry the failed run with R.</p>`) +
      desk("A yes or no at the right moment.", "Reading and drafting just happen. For sending mail, inviting people and writing on GitHub there is no setting that turns the question off.", matrix(["", "The agent does", hand("You decide")], [
        ["Mail", "Reads the conversation, finds the attachment, writes the draft.", `${tick}Send it. You get a few seconds to take it back.`],
        ["Calendar", "Finds a slot and fills in the event.", `${tick}Invite other people.`],
        ["GitHub", "Reads issues, pull requests and checks.", `${tick}Post a comment, change a label, close an issue.`],
        ["Trash", "Lists what it wants to move there.", `${tick}Empty it. Deleting for good asks you again.`]], { foot: "The same question also arrives on the phone and the watch, in testing.", sign: true })) +
      sec("Plans with dependencies.", "Big tasks become a graph. Steps that don't depend on each other run at the same time, and a budget stops the plan when it gets expensive.", `<div data-plan-scene><div class="scene" tabindex="0" role="group" aria-label="Plan with five steps"><div class="stage">${plan(0)}</div></div><div class="scene-b"><span>Two steps start together, the draft waits for both, publishing waits for you.</span><button type="button" class="ab" data-plan-again hidden>Run again</button></div></div>`) +
      split("Squads for work that comes back.", ["Put agents into a squad with a lead. The lead splits the task, the others work, and the result comes back to one place.", "Each agent has its own instructions, model, tools and memory. You can read and edit what it remembers."], shot("squads", "Squad called Launch crew with a reviewer as lead and two members", { crop: true })) +
      split("Routines for the boring parts.", ["Start an agent by time, by a new mail or by an event in the calendar. A morning briefing is one of them: what needs you, what is on today, what is overdue.", "Failed runs stay visible with the reason, and one key tries again."], shot("agents", "Overview of four agents with their last runs", { crop: true }), { flip: true }) +
      sec("Your model, your account.", "Based doesn't sell tokens. You connect what you already pay for.", matrix(["What you connect", "How it works", "Just you", "A team"], [
        ["A Claude or ChatGPT subscription", "Through the provider's own command line tool on your server. Based never reads the login.", true, false],
        ["An API key", "Anthropic, OpenAI, Gemini, Mistral, xAI, DeepSeek, Groq or OpenRouter.", true, true],
        ["Your own machine", "Ollama, or any server that speaks the same protocol. The text of a request stays in the house.", true, true]], { plain: true })) +
      notYet([["Write your code", "Agents work on mail, tasks, pages and research.", `Use Claude Code or Codex and connect them through <a href="/mcp/">MCP</a>. They see the same tasks and pages.`], ["Be right every time", "Models make mistakes, and they sound sure while they do.", "Every step of a run can be opened. Read the text, then press Allow."]]),
    faq: [["Do agents run when my computer is off?", "Yes, when Based runs on a server. Runs start and finish there, and the questions wait in your inbox."], ["Can an agent send mail without asking?", "Drafting is free, sending waits for approval. You see the exact mail before it goes out."], ["What happens to my data when an agent uses Claude or ChatGPT?", "The text of a request goes to that provider under your own account. With a local model it stays on your machine."], ["What is the difference to Multica?", `Multica manages coding agents for software teams. Based agents work on office things: mail, calendar, tasks, notes. The <a href="/compare/multica/">comparison</a> goes into detail.`]],
    next: [["/mcp/", "MCP", "Let Claude, ChatGPT or Cursor work in your workspace."], ["/tasks/", "Tasks", "Assign a task to a person, an agent or a squad."], ["/security/", "Security", "What agents can reach and what leaves the server."]],
  },
  {
    path: "/tasks/", name: "Tasks and projects", crumbs: P, date: D, app: true,
    title: "Self-hosted task manager with board, Gantt and agents",
    description: "Tasks and projects on your own server: list, board, Gantt with dependencies, milestones and GitHub issues. Assign them to people or to AI agents.",
    body: open("The task is here.<br>The work is in four other apps.", "\"Send the offer\" takes a second to tick and half an hour to do, because the offer, the mail and the date are somewhere else. Based is a self-hosted task manager with list, board and Gantt, where a task carries its mail, files and people with it, and an agent can take it over.") +
      stage(demo("tasks", { bare: true, view: "board", label: "Task board demo, sample data" }) + `<p class="cap">Drag a card to another column, or focus it and use the arrow keys. 1, 2 and 3 switch the view.</p>`) +
      desk("Same task, twice.", "In a to-do list it stands alone and you do the asking. In Based it brings its things along.", facing(
        { h: "In a to-do list", inner: `<p class="big1">${circle("open")}Send the offer</p><div class="asks">${hand("which offer?")}${hand("to whom?")}${hand("by when?")}</div>` },
        { h: "In Based", inner: `<p class="big1">${circle("review")}Send the offer to Harbour Café</p><dl class="f-d">${fact("Came from", icon("mail"), "Can you send the offer by Thursday?")}${fact("Goes to", icon("person"), "Priya Raman")}${fact("With", icon("file"), "Offer.pdf")}${fact("Due", icon("calendar"), "Thursday")}${fact("Belongs to", icon("tasks"), "Harbour Café website")}${fact("Works on it", icon("agents"), "Writer, an agent")}</dl>` })) +
      split("A Gantt chart that knows what waits.", ["Draw a dependency between two tasks. Move the first one and you see what shifts behind it.", "Projects have milestones and a roadmap, so a date in March is more than a line in a document."], shot("tasks-gantt", "Gantt chart of tasks with dependencies", { crop: true })) +
      split("GitHub issues are tasks too.", ["Connect a repository and its issues show up in the list, with pull requests, check status, labels and comments.", "A change you make in Based goes to GitHub after you confirm it."], mini("issue", "Example: close a GitHub issue from its task"), { flip: true, link: ["/compare/linear/", "Compare with Linear"] }) +
      sec("What you touch all day", "", tiles([
        ["Status with a sign", "The same circle stands for a task and for an agent's run.", state("open", "Not started") + state("progress", "In progress") + state("review", "In review") + state("done", "Completed")],
        ["Assign to anyone", "A person, an agent or a squad. It is the same field.", `<span class="ch"><span class="ava" aria-hidden="true">L</span>Lena</span>` + chip("Writer", "agents") + chip("Launch crew", "board")],
        ["Recurring tasks", "Daily, on weekdays, weekly, monthly or yearly.", chip("Water the plants <em>every Friday</em>", "tasks") + chip("Send the invoices <em>monthly</em>", "tasks")],
        ["Your own fields", "Tasks are a database. Add what you need and group by it.", chip("Budget <em>€2,400</em>") + chip("Channel <em>Newsletter</em>") + chip("Effort <em>Small</em>")],
        ["From a mail or a call", "Turn a mail or a line of a transcript into a task. The link back stays.", chip("Interview notes, round two", "mail") + `<span class="to"></span>` + state("open", "Fix the import step")],
        ["From the keyboard", "New, status, complete, assign. The numbers switch the views.", keys(["N", "S", "E", "A", "1", "2", "3"])]])) +
      notYet([["Cycles and sprint reports", "Velocity charts and sprints as their own object don't exist.", "Projects have milestones. Or add a field called Sprint and group the board by it."], ["Issue sync beyond GitHub", "GitLab and Jira are not connected.", "Bring the issues over once as CSV."]]),
    faq: [["Can I import tasks?", "Yes, from CSV, Notion and Markdown lists. GitHub issues sync instead of being imported once."], ["Does it work offline?", "Yes. Each device holds the whole list and syncs when it is back online."], ["Can I use it as a team?", "With limits. You invite people with a code, and they sign in with their own account. They work on the pages and lists you share, and you can put their names on tasks. They have no agents and no mail of their own."]],
    next: [["/agents/", "Agents", "What happens after you assign a task to one."], ["/calendar/", "Calendar", "Tasks with a date show up in the week."], ["/compare/plane/", "Based and Plane", "Two self-hosted trackers side by side."]],
  },
  {
    path: "/databases/", name: "Databases", crumbs: P, date: D, app: true,
    title: "Self-hosted databases like Notion, with ten views",
    description: "Tables, boards, timelines, galleries, charts and forms over the same rows. Relations, rollups and formulas, tested with 100,000 rows, on your server.",
    body: open(`A table shouldn't have to ${strike("ask a server")} first.`, "In an online workspace a filter can mean a round trip, and without internet you get what happened to be loaded. Based gives you databases like in Notion, with relations, rollups, formulas and ten views, and every row lies on your own device.") +
      stage(demo("database", { bare: true, label: "Database demo with five views, sample data" }) + `<p class="cap">Switch the view and watch where each row goes. Keys 1 to 5 work too.</p>`) +
      sec("The same four rows, ten times.", "Follow the coloured one. Every view keeps its own filters, sorts, groups and visible properties.", views()) +
      split("Relations, rollups, formulas.", ["Link two databases and calculate across the link: the sum of all invoices of a client, the latest date in a project.", "Formulas from Notion come over with the import and keep working."], mini("rollup", "Example: link invoices to a client and see the rollups follow")) +
      split("Fill a column with AI, after a look.", ["Ask for a summary, a category or a translation per row. You get a preview of the values first and take the ones you want.", "Without a connected model the button isn't there."], mini("fill", "Example: let AI suggest a category for four rows"), { flip: true }) +
      desk("Measured with 100,000 rows.", "The test in the repository loads that many and checks that filtering, sorting and scrolling stay inside a time budget. You can run it yourself.", matrix(["", "An online workspace", "Based"], [
        ["Where the rows are", "With the provider. Your device has what was loaded.", "On your device, all of them."],
        ["When you filter", "Often a round trip to a server.", "It happens where you sit."],
        ["On a plane", "The part you opened before.", "Every row, every view, every formula."],
        ["When you leave", "What the provider's export contains.", "CSV, Markdown and a lossless archive."]])) +
      notYet([["Sub-groups", "A board or a table groups by one property.", "Filter by the second one and keep that as its own view."], ["Database automations", "Rules like \"when the status changes, do this\" are planned.", `An <a href="/agents/">agent with a routine</a> covers some of it: at a fixed time, or when a mail arrives.`]]),
    faq: [["Do Notion databases come over completely?", `Rows, properties, relations and views do. What differs is listed on <a href="/leaving-notion/">Leaving Notion</a>.`], ["Is there a row limit?", "None that I set. It is tested with 100,000 rows in one database."], ["Which properties are there?", "Text, number, select, status, date, person, relation, rollup, formula, checkbox, URL, email, phone, file and unique ID. Templates fill a new row with the fields and blocks you set."], ["Can I open a row next to the table?", "Yes, at the side, in the centre or as a full page."]],
    next: [["/compare/notion/", "Based and Notion", "Where each one is better."], ["/import/", "Import", "CSV, Notion, JSON and more."], ["/tasks/", "Tasks", "The same engine, made for work."]],
  },
  {
    path: "/notes/", name: "Notes and docs", crumbs: P, date: D, app: true,
    title: "Open source notes app with blocks, links and history",
    description: "Write pages with a block editor, slash menu and Markdown shortcuts. Backlinks, history, comments and sharing included. Works offline, on your server.",
    body: open(`You wrote it down. Now ${ring("find it")}.`, "Notes disappear into the app they were typed in. Based is an open source notes app with blocks, a slash menu and links in both directions, and its search also looks through your mail, tasks and files. If you know Notion, your hands already know the editor.") +
      stage(demo("page", { bare: true, short: true, label: "Editor demo with sample text" }) + `<p class="cap">Click into the empty line and type / for a heading, a to-do or a quote.</p>`) +
      sec("You type. It turns into something.", "Your hands stay on the keyboard. If you forget a sign, / opens the menu with everything in it.", typed([
        ["# Kickoff", `<p class="o-h">Kickoff</p>`], ["[] book the room", `<p class="o-r"><i></i>book the room</p>`],
        ["&gt; open points", `<p class="o-r"><b></b>open points</p>`], ["\" send it before Friday", `<p class="o-q">send it before Friday</p>`],
        ["@priya", `<p>${chip("Priya Raman", "person")}</p>`], ["```npm test", `<p class="o-c">npm test</p>`],
        ["/database", `<table class="o-t"><thead><tr><th>Client</th><th>Stage</th></tr></thead><tbody><tr><td>Harbour Café</td><td>Offer sent</td></tr></tbody></table>`], ["/equation", `<p class="o-m">a<sup>2</sup> + b<sup>2</sup> = c<sup>2</sup></p>`]], ["You type", "You get"]) + `<p class="cap">In the same menu: columns, callouts, images, embeds, Mermaid diagrams, HTML blocks and a whiteboard. A synced block stands in several pages and changes in all of them.</p>`) +
      split("Links that point back.", ["Type @ and pick a page, a task, a person, a file or an event. The page you link to shows you where it is mentioned.", "The graph shows the whole net when you want to look from above."], shot("graph", "Graph of linked pages", { crop: true, y: -6 })) +
      split("History without an end date.", ["Every page keeps its versions. Open an old one, see what is different from now, and restore it.", "Versions are saved while you write, and the one you replace is kept as well."], mini("history", "Example: look through four versions of a page and restore one"), { flip: true }) +
      desk("Share a page or publish it.", "Your server hands it out. Nobody needs an account with me.", matrix(["", "Who gets in", "What they can do"], [
        ["Invite", "The people you name.", "Full, edit, comment or view. Subpages inherit it."],
        ["Link", "Anyone who has the link, with or without an account on your server.", "The same four rights, you pick one for the link."],
        ["Publish", "The whole web.", "Read it, and nothing else."],
        ["Export", "Whoever you give the file to.", "Anything. It is Markdown, HTML, PDF, Word or a lossless archive with everything in it."]])) +
      notYet([["Typing in the same line together", "By default the last change to a paragraph wins.", "Merging edits from two devices is a beta switch in the settings. Try it on a page that can take it."], ["Plugins", "There is no plugin system like in Obsidian.", `Put an HTML block on the page, or connect a tool through <a href="/mcp/">MCP</a>.`]]),
    faq: [["Are my notes plain files?", "They live in a database on your device and your server, not as single Markdown files. You can export everything as Markdown with normal file names at any time."], ["Does it work without internet?", "Yes. Reading, writing and searching work offline, and changes sync later."], ["Can I import from Obsidian or Apple Notes?", `Yes, and from fifteen other sources. See <a href="/import/">Import</a>.`]],
    next: [["/databases/", "Databases", "When a list wants columns."], ["/compare/obsidian/", "Based and Obsidian", "Files or a database, and what follows from it."], ["/meetings/", "Meetings", "Notes with the recording attached."]],
  },
  {
    path: "/mail/", name: "Mail", crumbs: P, date: D, app: true,
    title: "Self-hosted email client with AI drafts you approve",
    description: "Gmail, iCloud, Fastmail and any IMAP account in one inbox on your own server. Fast from the keyboard, with AI drafts that wait for your approval.",
    body: open(`Every mail is an ${under("errand")}.`, "Somebody wants something, and the answer is in three other places. Based is a self-hosted email client for Gmail, iCloud, Fastmail and any IMAP account. A mail that needs work becomes a task or goes to an agent, and the agent's draft waits for you.") +
      stage(demo("mail", { bare: true, label: "Mail demo, sample data" }) + `<p class="cap">Press J, K and E, take it back with ⌘Z, or search with <em>from:lena</em> or <em>has:attachment</em>.</p>`) +
      split("Any account with IMAP.", ["Gmail with Google sign-in, iCloud, Fastmail, Infomaniak and every other provider that speaks IMAP and SMTP. Your own server fetches and sends the mail.", "Accounts can be read together or one by one."], shot("mail", "Mail in Based with conversation list and an open mail", { crop: true })) +
      sec("You think it. There is a button for it.", "", thoughts([
        ["wait, wrong file!", "Undo send", "You have 10 or 30 seconds to change your mind."],
        ["it's midnight.", "Send later", "Up to a year ahead. The server sends it, so your laptop can be closed."],
        ["not today.", "Remind me", "The mail leaves the inbox and comes back when you said.", keys(["H"])],
        ["where was that contract?", "Search", "OR and a minus to exclude work too.", "<code>from:jonas has:attachment</code>"],
        ["never again.", "Unsubscribe and block", "One command, for the list and for the sender."],
        ["who said what?", "Conversations", "All replies in one thread, with the quotes folded away."]]) + `<p class="cap">Each account has its own signature. EML and MBOX files come in and go out.</p>`) +
      sec("Drafts by an agent, sent by you.", "It starts with you, and it ends with you.", relay([
        ["You", "Ask for a reply", "One sentence is enough. \"Say yes to Thursday and attach the offer.\""],
        ["The agent", "Reads", "The conversation, and the parts of your pages and calendar you allow for this agent."],
        ["The agent", "Writes", "A draft. It lands in your inbox with Allow and Deny under it."],
        ["You", "Send it, or don't", "You see the text, the recipient and the file. Without your yes it stays a draft."]])) +
      notYet([["Microsoft 365 with modern sign-in", "Outlook accounts work only where the administrator still allows IMAP with a password.", "Ask the administrator, or forward your mail to an account Based can read."], ["Every provider tried", "The mail engine is covered by tests with a mail server and runs with my own account.", "Yours may have habits I haven't met. Connect it next to your old app first, and tell me what looks odd."]]),
    faq: [["Does my mail go through your servers?", "No. Your Based server talks to your mail provider directly."], ["Can I use several accounts?", "Yes, together in one inbox or separately."], ["Is it a replacement for Superhuman?", `For the keyboard part, close. The <a href="/compare/superhuman/">comparison</a> says where Superhuman is ahead.`]],
    next: [["/calendar/", "Calendar", "The other half of most mails."], ["/crm/", "People and CRM", "Who wrote, and when you last answered."], ["/keyboard/", "Keyboard", "All mail keys."]],
  },
  {
    path: "/calendar/", name: "Calendar", crumbs: P, date: D, app: true,
    title: "Self-hosted calendar app with natural language entry",
    description: "Google, iCloud, Fastmail and CalDAV calendars in one week view. Type an event as a sentence in English or German and see your tasks next to it.",
    body: open(`Lunch with Joe shouldn't need a ${strike("form")}.`, "\"Lunch with Joe Wednesday 12:30 at Cafe Blue\" says everything a calendar has to know. Based is a self-hosted calendar for Google, iCloud, Fastmail and CalDAV that reads the sentence, in English and German. The field below runs the same code as the app.") +
      stage(demo("calendar", { bare: true, label: "Calendar demo, sample data" }) + `<p class="cap">Try "Zahnarzt Donnerstag 16 Uhr" or "Design review tomorrow 2pm [45m]".</p>`) +
      sec("Say it like you'd say it.", "Written down on a Monday, 11 January. These four sentences also run as a test against the app's own code.", typed(SENTENCES.map(([s, name, ...rest]) => [s, `<p class="o-e"><strong>${name}</strong>${rest.map((x) => `<span>${x}</span>`).join("")}</p>`]), ["You type", "You get"])) +
      sec("All your calendars", "Read and write, unless it says otherwise.", table(["Calendar", "How", "Access"], [["Google Calendar", "Google sign-in on your server", "Read and write"], ["iCloud", "App password", "Read and write"], ["Fastmail", "App password", "Read and write"], ["Infomaniak", "Application password", "Read and write"], ["Nextcloud and other CalDAV", "Address and password", "Read and write"], ["Any iCal link", "Paste the link", "Read only"]])) +
      split("Keys for every view.", ["D, W, M and Y for day, week, month and year, L for a list. H hides the weekend, plus and minus change how many days you see.", "T brings you back to today, N makes an event, Q opens the sentence field."], shot("calendar", "Week view with meetings, focus time and tasks", { crop: true, y: -4 }), { link: ["/keyboard/", "All shortcuts"] }) +
      sec("The week knows more than meetings", "", tiles([
        ["Tasks in the week", "A task with a date stands at the top of its day. Overdue ones move to today.", state("open", "Send the invoice") + state("progress", "Reservations form")],
        ["Calendar sets", "Work, private or everything, one key to switch.", chip("Work", "calendar") + chip("Private", "calendar") + chip("Everything", "calendar")],
        ["Free time", "Share when you are free, as text or as a booking link.", chip("Tue <em>10:00 to 12:00</em>") + chip("Thu <em>14:00 to 16:30</em>")],
        ["Linked to notes", "An event can have a page, and a recording lands on it.", chip("Kickoff <em>13:30</em>", "calendar") + `<span class="to"></span>` + chip("Kickoff notes", "page")]])) +
      notYet([["Mails to people who book", "A booking lands in your calendar. An automatic confirmation mail isn't sent.", "Write back yourself, or let an agent draft the answer."], ["Microsoft Exchange", "Not connected.", "Paste the iCal link of that calendar. It works for reading."]]),
    faq: [["Which languages does the sentence field read?", "English and German, with dates, times, length, place, repeats and the calendar name after a slash."], ["Can an agent book something for me?", "It can look for a free slot and propose it. Events with other people wait for your yes."], ["Do I have to give up Google Calendar?", "No. Based reads and writes your Google calendars, so both show the same events."], ["Is this like BusyCal?", `It borrows the sentence entry and the way views work. BusyCal does more on the Mac, the <a href="/compare/busycal/">comparison</a> lists it.`]],
    next: [["/tasks/", "Tasks", "What fills the time between events."], ["/meetings/", "Meetings", "Record the call, keep the decisions."], ["/integrations/", "Integrations", "Every account you can connect."]],
  },
  {
    path: "/meetings/", name: "Meetings", crumbs: P, date: D, app: true,
    title: "Private meeting notes: local transcript and summary",
    description: "Record a call or a voice note, transcribe it with Whisper on your own Mac or server, and turn any line into a task. The audio stays with you.",
    body: open(`Somebody always has to take the ${under("minutes")}.`, "And that person misses half of the meeting. Based records your microphone and the sound of your computer, writes the transcript on your own Mac or server with Whisper, and turns any line into a task. No bot joins the call.") +
      sec("Click a line. Make it a task.", "A made-up call of one minute. The times are links into the recording.", `<div class="scene" data-meeting>${meeting({ t: 17, playing: false, tasks: [] })}</div>`, { cls: "flush" }) +
      split("From an hour to a page.", ["After the call you get a summary with times behind each point, so you can jump to where it was said.", "Notes you type during the call carry the time too."], shot("call", "Call page with summary, transcript and tasks", { crop: true })) +
      desk("You talk. The minutes come later.", "", facing(
        { h: "While you talk", list: [["Two tracks", "Your microphone and the computer sound are recorded apart, so you and the others stay separate."], ["Your own notes", "Type along if you like. Each line keeps its time in the recording."], ["Nobody extra", "No bot joins the call and waves."]] },
        { h: "After you hang up", list: [["The transcript", "Whisper runs on your Mac or your server. The speech model is downloaded once."], ["Who said it", "Rename the speakers, or merge two that are one."], ["What follows", "Click a line and it is a task, with a link back to the call."]] })) +
      sec("It doesn't have to be a call.", "", tiles([
        ["Recordings you already have", "Upload the file and it goes through the same steps.", chip("interview.m4a", "file") + `<span class="to"></span>` + chip("Interview <em>transcript and summary</em>", "page")],
        ["Voice notes", "A thought from the phone or the watch becomes a note, with a title taken from what you said.", `<span class="hand">we should ask the neighbours first</span><span class="to"></span>` + chip("Ask the neighbours first", "page")]])) +
      notYet([["Computer sound in every video app", "It works in tests. It hasn't been checked with every app yet.", "Record one minute with a friend before the call that counts."], ["Joining a call for you", "There is no bot that sits in the meeting.", "Ask somebody who is there to record, and upload the file."]]),
    faq: [["Is the audio sent anywhere?", "No. Recording and transcript stay on your devices and your server. Only a summary by a cloud model sends the text of the transcript to that provider."], ["Do I have to tell the others?", "Yes. In many countries, Austria and Germany included, you need consent before you record a call."], ["Does Based recognise voices?", "Only if you switch it on. Voice profiles are off at first, and they never leave your devices."], ["Which languages are supported?", "Those Whisper knows, German and English among them."]],
    next: [["/tasks/", "Tasks", "Where the decisions go."], ["/crm/", "People and CRM", "The call shows up at the person."], ["/mobile/", "iPhone and Watch", "Record a thought on the way."]],
  },
  {
    path: "/crm/", name: "People and CRM", crumbs: P, date: "2026-12-29", app: true,
    title: "CRM for personal relationships and growing businesses",
    description: "Contacts, companies, deals, pipeline forecasts and follow-ups connected to your mail, calendar and tasks. A CRM for personal work and small businesses.",
    body: open("Your CRM should keep up with your work.", "In Based, contacts, companies, deals, mail, meetings and tasks live together. A contact shows the work you already do instead of making you type it twice. Use it for your personal relationships, freelance clients or a growing business.") +
      stage(shot("person", "Page of a contact with relationships, private note and pipelines", { eager: true })) +
      desk("You don't have to feed it.", "Most of a contact is written by what you do anyway. What is left for you fits on one sheet.", facing(
        { h: "Fills itself", list: [["Last mail, last call, next date", "From your mail and your calendar."], ["Open tasks", "Everything you promised and haven't done."], ["The timeline", "Mails, calls, events and tasks in one order."], ["Phone number", "From iCloud, Google or Infomaniak, in both directions, so it is on your phone too."]] },
        { h: "Left for you", you: true, list: [["Who knows whom", "Who works where, and who introduced you."], ["A rhythm", "How often you want to hear from each other. Who is due stands in a list."], ["Your stages", "Leads, applications, partners. You name the pipeline."], ["One honest sentence", "The private note, see below."]] })) +
      sec("One contact, three readers.", "Your private note isn't part of the record. Agents learn that there is one and never what it says, until you tick the box.", readers()) +
      desk("From first contact to the next step.", "Make the CRM fit the work you do.", facing(
        { h: "Personal and freelance", list: [["People", "Remember who you met and when to get back in touch."], ["Clients", "Connect contacts, companies, work and follow-ups."]] },
        { h: "Sales and small businesses", list: [["Pipelines", "Track deals by stage, amount, probability and next step."], ["Forecast", "See open, won and lost deals, weighted forecasts and overdue next steps."]] })) +
      notYet([["Company-wide CRM", "Team-specific mail and agent connections, finer access controls, advanced reporting and quotas still need work.", "Use the CRM on your own first. Follow the company roadmap before moving a whole team."], ["Mail campaigns", "Based writes to people one at a time.", "Export the list as CSV and use a newsletter tool."]]),
    faq: [["Can I import contacts?", "Yes, by connecting an address book or from a CSV file."], ["Is it for sales teams?", "It is designed to grow from personal relationships and freelancers into small-company sales. Pipelines and weighted forecasts exist today. A full company rollout needs the team and access-control work on the roadmap first."], ["Can I add my own fields?", "Yes. People are a database like any other."]],
    next: [["/mail/", "Mail", "Where most contact happens."], ["/meetings/", "Meetings", "Calls end up at the person."], ["/databases/", "Databases", "Add fields, change the views."]],
  },
  {
    path: "/drive/", name: "Drive", crumbs: P, date: D, app: true,
    title: "Self-hosted file storage with search inside PDFs",
    description: "Files and folders on your own server, next to the tasks and pages they belong to. Preview PDFs, images and audio, and search the text inside them.",
    body: open(`It's called final_v3_<wbr>${ring("really")}.pdf.`, "And it is in one of four places. Based Drive is self-hosted file storage next to the tasks, pages and people a file belongs to. Upload it once, link it wherever you need it, and find it by a sentence on page 12.") +
      sec("Five files, or one.", "An attachment is a copy. The next change makes another one, and somebody has to remember which is which.", facing(
        { h: "Attached", inner: `<ul class="f-l">${[["Offer.pdf", "in the mail"], ["Offer_new.pdf", "in Downloads"], ["Offer_new (1).pdf", "in Downloads"], ["Offer_final_v2.pdf", "in the chat"], ["Offer_final_v3_really.pdf", "on the desktop"]].map(([n, w]) => `<li>${icon("page")}<strong>${n}</strong><span>${w}</span></li>`).join("")}</ul>`, foot: hand("which one did they sign?") },
        { h: "In Based", inner: `<p class="big1">${icon("page")}Offer.pdf</p><dl class="f-d">${fact("In a project", icon("board"), "Harbour Café website")}${fact("At a task", icon("tasks"), "Send the offer to Harbour Café")}${fact("In a page", icon("page"), "Kickoff notes")}${fact("At a person", icon("person"), "Priya Raman")}</dl>`, foot: "It exists once, and all four point to it." }), { cls: "flush" }) +
      split("The project has them together.", ["A project page gathers its tasks, files and people. Open the file there or in Drive, it is the same one.", "Agents can read files you allow them to read, for example to attach the offer to a reply."], shot("project", "Project page that gathers tasks, files and people", { crop: true })) +
      sec("How you find it again", "", thoughts([
        ["it said something about delivery...", "Search in PDFs", "Results name the file and the page, and Enter opens it there."],
        ["I had it open yesterday.", "Recent and starred", "The last 50 files, and the ones you marked."],
        ["I only need a quick look.", "Preview", "PDF, images, audio, video, text, code, and CSV as a table."],
        ["oh no, that folder!", "Trash", "Folders come back with everything that was in them."]]) + `<p class="cap">Folders go as deep as you like. Moving, renaming and starring have a key too.</p>`) +
      desk("The small print, in large.", "", plate([["100", "MB per file", "That is the limit for one upload."], ["1", "backup a day", "Files are part of the daily backup of your server."], ["0", "storage plans", "You have as much space as your server has disk."]])) +
      notYet([["Scanned PDFs", "Search needs text in the PDF. A scan without text isn't found.", "Let the scanner app recognise the text before you upload."], ["A folder on your desktop", "There is no sync folder like in Dropbox. Files live inside Based.", "Drag files in and out of the app or the browser."], ["Editing Office files", "You can preview and download them.", `Download, edit, upload. Or keep the file in Google Drive and let an <a href="/integrations/">agent work on it</a> there.`]]),
    faq: [["Can I connect Google Drive?", "Agents can work with files in Google Drive, Docs and Sheets when you connect the account. Based Drive itself is your own storage."], ["Can I share a file?", "Yes, through the page it is on, with a link or an invitation."]],
    next: [["/notes/", "Notes and docs", "Put a file into a page."], ["/self-hosting/", "Self-hosting", "Where the files are stored."], ["/integrations/", "Integrations", "Google Drive and other tools."]],
  },
  {
    path: "/mobile/", name: "iPhone and Watch", crumbs: P, date: D, app: true,
    title: "Based on iPhone and Apple Watch: ideas and approvals",
    description: "Look things up, record a thought and answer your agents from the phone or the wrist. The iPhone and Apple Watch apps are in internal testing.",
    body: open("Good ideas come on the tram.", "By the time you are at your desk they are gone. On the iPhone and the Apple Watch you say the thought, look something up or answer an agent. The apps are in internal testing and not on the App Store.") +
      stage(`<div class="phones" tabindex="0" role="group" aria-label="Three screens of the iPhone app">${phone("home", "Home on the iPhone with two approvals and today's agenda", "Home")}${phone("tasks", "Task list on the iPhone grouped by status", "Tasks")}${phone("calendar", "Calendar on the iPhone", "Calendar")}</div>`) +
      sec("Out there, and back at your desk", "", thoughts([
        ["we should ask the neighbours first", "A note with a title", "You said it, it was transcribed, and it lies with your ideas."],
        ["call the printer on Thursday", "A task for Thursday", "Quick note takes text and reads the date out of the sentence."],
        ["yes, send it", "The agent went on", "Requests arrive as a list with Allow and Deny."],
        ["what was the room number?", "Nothing to do", "You looked it up on the way. Pages, databases, mail and calendar work offline too."]], ["On the tram", "At your desk"])) +
      split("The watch asks twice.", ["A small screen makes mistakes easy, so Allow needs a second tap. The watch app runs on watchOS 10 or later, together with the iPhone app.", "For a thought you tap the complication once and speak. The iPhone takes it from there. What needs you is a list on the wrist."], watch()) +
      sec("Where it stands", "", status([["iPhone app", "Runs in a small internal test.", "working"], ["Apple Watch app", "Needs the paired iPhone.", "working"], ["Public TestFlight", "After the Mac beta is stable.", "open"], ["Android", "Use the web app in the browser until then.", "open"]])),
    faq: [["When can I get the iPhone app?", "I don't have a date. People on the waitlist hear about it first."], ["Does the phone need my server?", "Yes, to sync. What is already on the phone works offline."], ["Is there an iPad app?", "Not one made for the iPad yet. The web app works in Safari."]],
    next: [["/meetings/", "Meetings", "What happens with a voice note."], ["/agents/", "Agents", "Who is asking you."], ["/roadmap/", "Roadmap", "What comes next."]],
  },
  {
    path: "/integrations/", name: "Integrations", crumbs: P, date: D, app: true,
    title: "Integrations: mail, calendars, GitHub and AI models",
    description: "Everything Based connects to today: mail and calendar accounts, address books, GitHub, AI subscriptions, API keys, local models and MCP tools.",
    body: open("You already have a mailbox.", "And a calendar, and a model you pay for. Based connects to them from your own server, with your own sign-in, so nothing has to move before you start. This is the whole list.") +
      `<section class="band flush"><div class="wrap" data-filter><h2 class="sr">All integrations</h2><label class="sr" for="int-q">Filter integrations</label><input type="search" id="int-q" placeholder="Filter, for example Google">${[
        ["Mail", [["Gmail", "Google sign-in"], ["iCloud Mail", "App password"], ["Fastmail", "App password"], ["Infomaniak Mail", "Mailbox password"], ["Any IMAP and SMTP account", "Address and password"]]],
        ["Calendar and contacts", [["Google Calendar", "Read and write"], ["iCloud Calendar", "Read and write"], ["Fastmail Calendar", "Read and write"], ["Infomaniak Calendar", "Read and write"], ["Nextcloud and other CalDAV", "Read and write"], ["iCal links", "Read only"], ["Google Contacts", "Both ways"], ["iCloud Contacts", "Both ways"], ["Infomaniak Contacts", "Both ways"]]],
        ["AI models", [["Claude subscription", "Through Claude Code on your server"], ["ChatGPT subscription", "Through Codex on your server"], ["Anthropic, OpenAI, Gemini, Mistral", "API key"], ["xAI, DeepSeek, Groq, OpenRouter", "API key"], ["Ollama", "On your own machine"], ["Any compatible server", "Address and key"]]],
        ["Tools for agents", [["Google Drive, Docs, Sheets, Slides", "Google Workspace sign-in"], ["GitHub", "Issues, pull requests and checks"], ["Notion", "Read and write while you move"], ["Linear", "Remote MCP server"], ["Sentry, Vercel, Netlify", "Remote MCP server"], ["Stripe, Airtable, Canva", "Remote MCP server"], ["Supabase, Neon", "Remote MCP server"], ["Any MCP server", "Address, with sign-in if it needs one"]]],
        ["AI apps that work in Based", [["Claude Code and Claude Desktop", "Through the Based MCP server"], ["Codex and ChatGPT", "Through the Based MCP server"], ["Cursor", "Through the Based MCP server"]]],
      ].map(([h, l]) => `<div class="int" data-group><h3>${h}</h3><ul>${l.map(([n, t]) => `<li data-row>${n}<small>${t}</small></li>`).join("")}</ul></div>`).join("")}<p data-none hidden class="cap">Nothing with that name. If it has an MCP server you can connect it by address.</p></div></section>` +
      desk("What you hand over, and what you keep.", "", facing(
        { h: "You hand over", you: true, list: [["One sign-in per provider", "Gmail, Calendar and Contacts share one Google sign-in. iCloud needs one app password."], ["Tools, agent by agent", "You choose which agent gets which tool. A new connection isn't handed to all of them."]] },
        { h: "You keep", list: [["The keys", "Accounts are stored on your own server. API keys for chat can stay on the device."], ["The old address", "Your mail and calendar stay with your provider. Switch Based off and they are still there."]] })) +
      `<div class="wrap"><p class="cap" style="padding-bottom:40px">The names belong to their owners. A name here means that Based can connect to it, and nothing else.</p></div>`,
    faq: [["Is Slack connected?", "Not directly. If you use a Slack MCP server you can connect it as a tool for agents."], ["Can I connect my own API?", "Yes, by putting an MCP server in front of it."]],
    next: [["/mcp/", "MCP", "Both directions explained."], ["/mail/", "Mail", "What Based does with your accounts."], ["/agents/", "Agents", "Who uses the tools."]],
  },
];

