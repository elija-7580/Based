// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Comparison pages. Facts about other products come from their own pages (listed under `sources`), looked up on the
// day in CHECKED. If something can't be found there, it isn't on the page. No partnership, no invented numbers.
import { demo, open, sec, table } from "../lib/html.mjs";
import { desk, facing, matrix } from "../lib/pairs.mjs";
import { PRICE } from "../lib/facts.mjs";
import { crossout } from "../lib/paper.mjs";

export const CHECKED = "24 December 2026";
const D = "2026-12-24";
const OURS = { price: PRICE.line, host: "Your own server with Docker. There is no hosted version.", offline: "Every device holds all pages and databases, with rows, views and formulas. Files are fetched when you open them.", licence: "AGPL-3.0, the whole app.", agents: "Agents on your server that work on mail, tasks, pages and calendar, and ask before they send or delete.", ai: "Your Claude or ChatGPT subscription, an API key or a local model. Based sells no credits.", maturity: "A private beta by one person. Expect rough edges." };

const C = [
  {
    id: "notion", name: "Notion", date: "2026-12-28", title: "Based vs Notion: a self-hosted, open source alternative",
    description: "How Based differs from Notion: hosting, offline use, AI cost, history and export. With sources, prices and the cases where Notion is the better choice.",
    h1: "Based and Notion", lead: "Notion showed that notes, documents and databases belong together, and Based copies that idea openly. The difference is where your data lives, how the AI is paid for and how much mail and calendar sit in the same app.",
    rows: [
      ["Hosting", "Notion's cloud.", OURS.host],
      ["Offline", "Desktop and mobile apps, for pages you mark. Databases bring the first 50 rows of the first view.", OURS.offline],
      ["Page history", "7 days on Free, 30 on Plus, 90 on Business, longer on Enterprise.", "No end date. After a day one version per hour is kept, after a week one per day, after 90 days one per week."],
      ["AI", "Included in Business and Enterprise with a monthly credit allowance per seat. More credits cost $10 per 1,000.", OURS.ai],
      ["Export", "HTML, Markdown and CSV. Notion says you can't instantly recreate a workspace from its export.", "Markdown, HTML, PDF, Word, CSV, and a lossless archive that Based reads back."],
      ["Source code", "Closed.", OURS.licence],
      ["Teams and integrations", "Made for teams of any size, with a large gallery of integrations and templates.", "Sharing with rights per page. Few integrations and no template gallery."],
      ["Price", "Free, Plus $10, Business $20 per seat and month with monthly billing. Enterprise on request.", OURS.price]],
    heard: [40, ["bugs", 16, "A beta. Expect bugs here too."], ["redesign", 11, "Based still changes a lot from month to month, so this can happen to you here as well."], ["ai", 8, "The AI features are off until you switch them on, on each device."], ["price", 7, "Free, with every feature."], ["phone", 5, "The iPhone app isn't out yet. Notion is ahead here."]],
    them: ["You work with many people who have to start today", "You need the template gallery or an integration Based doesn't have", "Nobody wants to look after a server"],
    us: ["Your data should be on your own machine", "You need all rows of a database without internet", "You already pay for Claude or ChatGPT and don't want to pay for AI twice", "Mail, calendar and tasks should live next to your notes"],
    took: "Blocks, the slash menu, databases with relations and views, and the feeling that a page can become anything.",
    move: `Export your workspace as HTML or connect the Notion API. Pages, databases, relations, views and most formulas come over, and a second import updates the first one. <a href="/leaving-notion/">Leaving Notion</a> lists what to check.`,
    faq: [["Is Based a Notion clone?", "For pages and databases it is close on purpose. Mail, calendar, tasks and the agents that ask first are where it goes its own way."], ["Can I use Notion and Based at the same time?", "Yes. \"Update from Notion\" brings in what changed since the last import. Changes don't go back to Notion."], ["Is Based faster than Notion?", "Queries run on your device instead of a server, and the tests cover 100,000 rows. I haven't published a benchmark against Notion, so I don't claim a number."]],
    sources: [["https://www.notion.com/pricing", "notion.com/pricing"], ["https://www.notion.com/help/use-pages-offline", "Notion help: use pages offline"], ["https://www.notion.com/help/back-up-your-data", "Notion help: back up your data"], ["https://www.notion.com/help/buy-and-track-notion-credits-for-custom-agents", "Notion help: credits for custom agents"]],
    next: [["/leaving-notion/", "Leaving Notion", "The move, step by step."], ["/databases/", "Databases", "Ten views on the same rows."], ["/compare/anytype/", "Based and Anytype", "Another local-first workspace."]],
  },
  {
    id: "macro", name: "Macro", date: "2026-12-29", title: "Based vs Macro: two open source all-in-one workspaces",
    description: "Macro and Based both put mail, tasks, docs and agents in one open source app. Compare hosting, mail accounts, prices and maturity, with sources.",
    h1: "Based and Macro", lead: "Macro is the closest direct comparison to Based. Both aim to replace separate work apps with a shared context for people and agents. Macro already supports teams and a commercial cloud product. Based starts with personal work and your own infrastructure, then aims to grow into a company workspace.",
    rows: [
      ["Hosting", "Macro's cloud. You can host it yourself for personal use, evaluation and internal teams. Production use in a company needs a commercial plan.", OURS.host],
      ["Mail accounts", "Google. Microsoft is listed on the mail page, and as coming soon with IMAP on the pricing page.", "Gmail, iCloud, Fastmail, Infomaniak and any IMAP account. No modern Microsoft sign-in."],
      ["Company needs", "Single sign-on, a signed data processing agreement and hybrid hosting in the Business plan.", "Company login through OpenID Connect, new and not yet used by a real company. No data processing agreement."],
      ["Calendar", "Google and Microsoft.", "Google, iCloud, Fastmail, Infomaniak and any CalDAV calendar."],
      ["Modules", "Mail, chat, tasks, docs, databases, calendar, CRM, calls, canvas, sheets, forms, drive, automations.", "Mail, tasks, docs, databases, calendar, CRM, meetings, whiteboard, forms, drive, agents, routines."],
      ["CRM", "Automatically creates company and contact records from connected team mail, with deals, pipelines and customer context.", "Contacts, companies, timelines, deal stages, weighted forecasts and follow-ups. Team-wide connection and permission work is planned."],
      ["Who it is for", "Individuals and teams, with workplace permissions and separate commercial plans.", "Personal work, freelancers and founders today; small-team features are in testing. Larger company rollouts are a goal, not a release promise."],
      ["Team chat", "Yes.", "Chat with agents. No channels for people."],
      ["Apps", "Web, desktop and iOS. Android is announced.", "Web and Mac. iPhone and Apple Watch in testing."],
      ["Models", "Part of the plans.", OURS.ai],
      ["Source code", "AGPL-3.0, open since May 2026.", OURS.licence],
      ["Price", "Free with limits, Pro $40 per seat and month, Business $80 with yearly billing, Max $200 with yearly billing.", OURS.price]],
    them: ["You want a finished product with support", "Your company needs single sign-on and a contract today", "Your team needs channels for people in the same app"],
    us: ["You want to start with a private workspace and use only the areas you need", "You want to run it yourself and keep your data exportable", "You use iCloud, Fastmail or your own mail provider", "You want to use the AI subscription you already have"],
    took: "The structure: one sidebar for every area, and mail, tasks, files, calls and contacts as equal parts of one workspace. I read the open code to understand it and rebuilt the structure.",
    move: "There is no importer for Macro. Tasks and tables come over as CSV, documents as Markdown or Word, and mail stays with your provider anyway.",
    faq: [["Does Based use code from Macro?", "The structure is rebuilt from what I learned reading it. Both projects are under the AGPL, and origins are noted in the source where something was taken from another project."], ["Which one is more finished?", "Macro. It has a company, a cloud and paying plans. Based is a private beta."]],
    sources: [["https://macro.com/pricing", "macro.com/pricing"], ["https://macro.com/email", "macro.com/email"], ["https://macro.com/crm", "macro.com/crm"], ["https://github.com/macro-inc/macro", "github.com/macro-inc/macro"]],
    next: [["/crm/", "People and CRM", "How personal contacts and business relationships fit together."], ["/self-hosting/", "Self-hosting", "What you need for your own server."], ["/roadmap/", "Roadmap", "What needs to work before broader company use."]],
  },
  {
    id: "linear", name: "Linear", title: "Based vs Linear: self-hosted tasks, docs and agents",
    description: "Linear is the sharper issue tracker for product teams. Based adds mail, calendar, notes and self-hosting. Compare both, with prices and sources.",
    h1: "Based and Linear", lead: "Linear is an issue tracker for product teams, and a very good one. Based borrows how quick it feels and puts tasks next to mail, calendar, notes and databases, on a server you own.",
    rows: [
      ["Made for", "Product and engineering teams.", "One person or a small team with mixed work."],
      ["Tracker", "Issues, cycles, projects, initiatives, triage.", "Tasks, projects, milestones, Gantt with dependencies. No cycles."],
      ["GitHub", "Links issues with branches and pull requests.", "GitHub issues are tasks, with pull requests, checks, labels and comments."],
      ["Documents and databases", "Documents.", "Documents and databases with ten views."],
      ["Mail and calendar", "Mail as a way to create issues.", "A full mail app and calendar."],
      ["Agents", "Its own agent and agents from partners, MCP on all plans.", OURS.agents],
      ["Hosting", "Linear's cloud.", OURS.host],
      ["Price", "Free for 250 issues, Basic $10, Business $16 per user and month with yearly billing.", OURS.price]],
    them: ["You run a software team with cycles and triage", "You need many integrations with developer tools", "You want something polished that everyone knows"],
    us: ["Your tasks come from mails and calls more often than from bug reports", "You need the tracker on your own server", "You want tasks and notes in the same database"],
    took: "Speed, and one key per action that the button can tell you.",
    move: "Export your issues as CSV in Linear and import the file. Titles, status, priority, dates and labels become properties.",
    faq: [["Can Based connect to Linear?", "Agents can work with Linear through its MCP server. A two-way sync of issues exists only for GitHub."], ["Does Based have cycles?", "No. Projects with milestones and dates are the closest thing."]],
    sources: [["https://linear.app/pricing", "linear.app/pricing"], ["https://linear.app/docs", "linear.app/docs"]],
    next: [["/tasks/", "Tasks and projects", "Everything the tracker does."], ["/compare/plane/", "Based and Plane", "Self-hosted trackers."], ["/keyboard/", "Keyboard", "All keys on one page."]],
  },
  {
    id: "multica", name: "Multica", title: "Based vs Multica: agents for office work or for code",
    description: "Multica manages coding agents for software teams. Based agents work on mail, calendar, tasks and notes. Compare licence, hosting and approvals.",
    h1: "Based and Multica", lead: "Both treat agents as colleagues you assign work to. Multica does it for software teams and coding agents. Based does it for the work around it: mail, meetings, research, documents.",
    rows: [
      ["Made for", "Software teams that run coding agents.", "People who want help with mail, tasks, research and notes."],
      ["Agents", "Works with 31 coding command line tools, on your machines.", "Runs through Claude or ChatGPT subscriptions, API keys or local models."],
      ["Working together", "Squads, skills and autopilots.", "Squads with a lead, plans with dependencies, routines, memory you can edit."],
      ["Mail, calendar, notes, databases", "Not part of it.", "All in the same app."],
      ["Approvals", "Agents report back on the issue.", "Anything that sends or deletes waits for Allow or Deny, also on the phone (in testing)."],
      ["Hosting", "Cloud, or yourself with Docker or Helm.", OURS.host],
      ["Licence", "Its own licence, based on Apache 2.0 with extra conditions for hosting, embedding and branding.", OURS.licence]],
    them: ["Your tasks are code, and the result is a pull request", "Several developers share runtimes and agents", "You want many coding tools side by side"],
    us: ["Your tasks are mails, offers, research and planning", "You want the agent's context, your notes and mail, in the same place", "You want a licence without extra conditions"],
    took: "Squads, the board with runs, and assigning a task to an agent in the same field as to a person.",
    move: "There is nothing to import. If you use GitHub issues with Multica, connect the same repository and they appear as tasks.",
    faq: [["Can I use both?", "Yes. Let Multica handle the code and connect your coding agents to Based through MCP, so they can read your notes and tasks."], ["Can Based run coding agents?", "The server has a coding area for Claude Code, Codex, Gemini CLI and OpenCode in one folder. It isn't the main purpose."]],
    sources: [["https://github.com/multica-ai/multica", "github.com/multica-ai/multica"]],
    next: [["/agents/", "Agents", "How Based agents work."], ["/mcp/", "MCP", "Connect a coding agent."], ["/compare/linear/", "Based and Linear", "The tracker side."]],
  },
  {
    id: "plane", name: "Plane", title: "Based vs Plane: two self-hosted project trackers",
    description: "Plane is a self-hosted tracker for teams with cycles and modules. Based adds mail, calendar, databases and agents. Compare both, with sources.",
    h1: "Based and Plane", lead: "Plane is the open source project tracker many teams pick instead of Jira or Linear. Based is a workspace that has a tracker in it.",
    rows: [
      ["Made for", "Teams that plan software or projects.", "One person or a small team with mixed work."],
      ["Tracker", "Projects, cycles, modules, pages and five layouts.", "Projects, milestones, Gantt with dependencies, list, board, calendar."],
      ["Beyond tasks", "Pages, wiki.", "Mail, calendar, databases, meetings, files, contacts."],
      ["AI", "AI credits and agents from the Pro plan in the cloud.", OURS.ai],
      ["Hosting", "Plane's cloud, or yourself.", OURS.host],
      ["Licence", "Community Edition under AGPL-3.0, without a user limit. More features in paid editions.", OURS.licence],
      ["Price", "Free for up to 12 users, Pro $8, Business $15 per seat and month with monthly billing.", OURS.price]],
    them: ["You plan with a team and need cycles and modules", "You want a self-hosted tracker that has been used by many teams", "You need commercial support"],
    us: ["You want the tracker to know your mails and meetings", "You need databases and documents next to tasks", "You want to hand tasks to agents on your own server"],
    took: "The idea of a home page that greets you with your work for today, and how a project gathers its pages.",
    move: "Export work items as CSV in Plane and import the file as a database or into your tasks.",
    faq: [["Is Based a replacement for Plane in a big team?", "No. Based is a beta made by one person, and cycles, modules and reports are missing."], ["Do both run in Docker?", "Yes. Based is one server process plus a backup service, with Caddy if you use your own domain."]],
    sources: [["https://plane.so/pricing", "plane.so/pricing"], ["https://plane.so/open-source", "plane.so/open-source"]],
    next: [["/tasks/", "Tasks and projects", "The tracker in Based."], ["/self-hosting/", "Self-hosting", "Memory, disk and network."], ["/compare/linear/", "Based and Linear", "The polished cloud tracker."]],
  },
  {
    id: "appflowy", name: "AppFlowy", title: "Based vs AppFlowy: self-hosted Notion alternatives",
    description: "AppFlowy and Based are both self-hosted alternatives to Notion. Compare what the server licence allows, databases, agents, mail and price.",
    h1: "Based and AppFlowy", lead: "AppFlowy is one of the best known open alternatives to Notion. Based covers the same pages and databases and adds mail, calendar, tasks and agents.",
    rows: [
      ["Pages and databases", "Yes, with grid, board and calendar among the views.", "Yes, with ten views, relations, rollups and formulas."],
      ["Mail and calendar accounts", "Not part of it.", "A mail app and a calendar with Google, iCloud and CalDAV."],
      ["AI", "Built in, with limits per plan.", OURS.ai],
      ["Self-hosting", "The current server comes from a commercial code base. The free self-hosted tier has one user seat and up to 3 guest editors.", "The whole server is under the AGPL, without a seat limit."],
      ["Apps", "Desktop, web and mobile.", "Web and Mac. iPhone in testing."],
      ["Price", "Free for one owner with 100 MB, Pro $12 per member and month billed yearly, $16 monthly.", OURS.price]],
    them: ["You need apps for Windows, Linux and Android today", "You want pages and databases and nothing else", "You prefer a project with a company behind it"],
    us: ["You want to host for several people without a seat licence", "You need mail and calendar in the same place", "You want agents that take over tasks"],
    took: "AI in the editor that shows before and after, so you accept a change and don't have to search for it.",
    move: "Export from AppFlowy as Markdown and CSV and import the folder. Folders become pages.",
    faq: [["Is AppFlowy still open source?", "The app's code is public. The repository of the AGPL cloud server is archived, and the current self-hosted server comes from a closed commercial code base, according to AppFlowy's own repository."], ["Does Based have a mobile app?", "An iPhone app is in internal testing. On Android you use the web app."]],
    sources: [["https://appflowy.com/pricing", "appflowy.com/pricing"], ["https://github.com/AppFlowy-IO/AppFlowy-Cloud", "github.com/AppFlowy-IO/AppFlowy-Cloud"]],
    next: [["/databases/", "Databases", "Views, relations, formulas."], ["/compare/anytype/", "Based and Anytype", "Local-first, a different way."], ["/import/", "Import", "Markdown and CSV."]],
  },
  {
    id: "anytype", name: "Anytype", title: "Based vs Anytype: local-first workspaces compared",
    description: "Anytype syncs peer to peer with end-to-end encryption. Based syncs through your own server so agents can work. Compare both, with sources.",
    h1: "Based and Anytype", lead: "Both keep a full copy on your device and work offline. Anytype encrypts everything so that nobody in between can read it. Based lets your own server read it, because agents, mail and search run there.",
    rows: [
      ["Sync", "Peer to peer and through nodes, with end-to-end encryption.", "Through your own server. The data on that server isn't end-to-end encrypted."],
      ["Structure", "Objects with types and relations.", "Pages, databases, tasks, people, files and events that link to each other."],
      ["Mail and calendar accounts", "Not part of it.", "Yes."],
      ["AI and agents", "Open API and an MCP server for outside tools.", OURS.agents],
      ["Licence", "Code is public under the Any Source Available License.", OURS.licence],
      ["Price", "Free to start, paid memberships. Business is listed at €20 per editor and month.", OURS.price]],
    them: ["Nobody but you may be able to read the data, a server included", "You don't want to run anything yourself", "You like thinking in objects and types"],
    us: ["You want agents to work while your devices are asleep", "You need mail, calendar and tasks in the same app", "You want an open source licence in the strict sense"],
    took: "Every object can link to every other object, and the device has everything.",
    move: "Export from Anytype as Markdown and import the folder.",
    faq: [["Is Based end-to-end encrypted?", "No. Your server can read the workspace, because agents and mail need that. Backups can be encrypted with age. If you need end-to-end encryption, Anytype is the better choice."], ["Is Anytype open source?", "Its code is public. The Any Source Available License restricts commercial use, so it doesn't meet the usual definition of open source."]],
    sources: [["https://github.com/anyproto/anytype-ts", "github.com/anyproto/anytype-ts"], ["https://business.anytype.io", "business.anytype.io"], ["https://doc.anytype.io", "doc.anytype.io"]],
    next: [["/security/", "Security", "What the server can read."], ["/compare/obsidian/", "Based and Obsidian", "Files on your disk."], ["/notes/", "Notes and docs", "The editor."]],
  },
  {
    id: "obsidian", name: "Obsidian", title: "Based vs Obsidian: a workspace or a folder of files",
    description: "Obsidian keeps Markdown files on your disk. Based keeps a database with tasks, mail and calendar. Compare both and see what an import brings.",
    h1: "Based and Obsidian", lead: "Obsidian is an editor for a folder of Markdown files, with plugins for everything else. Based is a workspace with a database underneath, and the rest is built in.",
    rows: [
      ["Storage", "Markdown files in a folder on your disk.", "A database on your device and your server. Export to Markdown any time."],
      ["Databases", "Bases: table, list, cards, kanban and map over your files.", "Ten views, relations, rollups and formulas over 100,000 rows."],
      ["Tasks, mail, calendar", "Through community plugins.", "Built in."],
      ["Plugins", "A very large choice.", "None."],
      ["Sync", "Obsidian Sync with end-to-end encryption, $4 per month billed yearly or $5 monthly. Or any file sync.", "Through your own server."],
      ["Agents", "Through plugins, or tools that read the folder.", OURS.agents],
      ["Source code", "Closed, with an open file format.", OURS.licence],
      ["Price", "The app is free. The commercial licence is optional at $50 per user and year.", OURS.price]],
    them: ["You want plain files that any editor can open", "You enjoy building your own setup with plugins", "You need apps for every platform today"],
    us: ["You want databases, tasks and mail without choosing plugins", "You want to share pages with rights", "You want agents that work with all of it"],
    took: "Backlinks and the graph.",
    move: "Choose your vault as a folder or ZIP. Folders and notes become pages, links stay links, and Canvas and Excalidraw drawings become boards.",
    faq: [["Do I lose my Markdown files?", "No. The import copies them, and the vault stays as it is. You can export everything as Markdown with normal file names later."], ["Do Obsidian plugins work in Based?", "No."]],
    sources: [["https://obsidian.md/pricing", "obsidian.md/pricing"], ["https://obsidian.md/help/bases", "obsidian.md/help/bases"]],
    next: [["/import/", "Import", "What comes over from a vault."], ["/notes/", "Notes and docs", "Links, history, blocks."], ["/compare/notion/", "Based and Notion", "The other end of the scale."]],
  },
  {
    id: "superhuman", name: "Superhuman Mail", date: "2026-12-28", title: "Based vs Superhuman Mail: fast email, any account",
    description: "Superhuman is the faster mail client for Gmail and Microsoft 365. Based works with any IMAP account on your own server. Compared, with sources.",
    h1: "Based and Superhuman Mail", lead: "Superhuman made mail from the keyboard popular, and it is still better at it. Based gives you the same basic moves with any account, next to your tasks and calendar.",
    rows: [
      ["Accounts", "Gmail and Microsoft 365.", "Gmail, iCloud, Fastmail, Infomaniak and any IMAP account. No modern Microsoft sign-in."],
      ["Keyboard", "Every action, with a trainer built in.", "Every common action, with the key shown next to it."],
      ["Later", "Send later, remind me, undo send.", "Send later, remind me, undo send."],
      ["Teams", "Shared conversations, read statuses, snippets.", "Tasks and people linked to a mail. No read statuses."],
      ["AI", "Drafts and summaries in the plans.", "Agents draft a reply with context from your notes and calendar, and ask before sending."],
      ["Where mail is processed", "Superhuman's cloud.", "Your own server."],
      ["Price", "Starter $25, Business $33 per member and month, billed yearly.", OURS.price]],
    heard: [33, ["bugs", 13, "A beta. Expect bugs here too."], ["redesign", 13, "Based still changes a lot from month to month, so this can happen to you here as well."], ["price", 5, "Free. The mail part has no paid plan."], ["ai", 4, "The AI features are off until you switch them on. Mail works without them."]],
    them: ["Mail is most of your day and every second counts", "You use Microsoft 365", "You want a polished phone app today"],
    us: ["Your mail isn't at Google or Microsoft", "A mail should become a task without copying it", "You don't want another company to read your mail"],
    took: "One key to finish a mail, and that the next one opens by itself.",
    move: "Nothing to move. Connect the same mailbox and your mail is there.",
    faq: [["Does Based track whether a mail was read?", "No."], ["Can I try the mail part without a server?", "You need the Based server, because it fetches and sends the mail."]],
    sources: [["https://superhuman.com/plans/mail", "superhuman.com/plans/mail"], ["https://help.superhuman.com", "help.superhuman.com, managing accounts"]],
    next: [["/mail/", "Mail", "Try J, K and E."], ["/compare/macro/", "Based and Macro", "Mail plus everything else."], ["/keyboard/", "Keyboard", "All mail keys."]],
  },
  {
    id: "busycal", name: "BusyCal", title: "Based vs BusyCal: a Mac calendar or a workspace",
    description: "BusyCal is a mature calendar for Mac and iPhone. Based has a calendar with sentence entry next to tasks and notes. Compare both, with sources.",
    h1: "Based and BusyCal", lead: "BusyCal is a calendar app that has grown for many years. The calendar in Based learned a lot from it and is one part of a bigger app.",
    rows: [
      ["Entry", "Natural language quick entry.", "Natural language quick entry, English and German."],
      ["Accounts", "iCloud, Google, Microsoft 365, Exchange and CalDAV.", "iCloud, Google, Fastmail, Infomaniak and CalDAV. No Exchange."],
      ["In the calendar", "Tasks, weather, moon phases, a countdown in the menu bar.", "Tasks from any database, notes and recordings linked to events."],
      ["Beyond the calendar", "Not part of it.", "Mail, tasks, notes, databases, agents."],
      ["Platforms", "Mac and iPhone.", "Web and Mac. iPhone in testing."],
      ["Price", "$49.99 once for the Mac with 18 months of updates, $9.99 once for iPhone and iPad.", OURS.price]],
    them: ["You want the most complete calendar for the Mac", "You use Exchange or Microsoft 365", "You prefer to pay once for one good app"],
    us: ["You want events, tasks and notes to know each other", "An agent should find a free slot and prepare the meeting", "You also want the calendar in the browser"],
    took: "Quick entry as a sentence, calendar sets, and plus and minus to show more or fewer days.",
    move: "Connect the same accounts. Your events are there, and BusyCal can stay installed next to it.",
    faq: [["Can both apps use the same calendar?", "Yes. Both read and write your iCloud, Google or CalDAV account."], ["Does Based show the weather?", "No."]],
    sources: [["https://www.busymac.com/busycal/", "busymac.com"], ["https://www.busymac.com/buy", "busymac.com/buy"]],
    next: [["/calendar/", "Calendar", "Try the sentence field."], ["/compare/things/", "Based and Things", "Tasks for one person."], ["/meetings/", "Meetings", "From the event to the transcript."]],
  },
  {
    id: "things", name: "Things", date: "2026-12-28", title: "Based vs Things 3: personal to-dos or shared work",
    description: "Things 3 is a calm to-do app for Apple devices. Based has tasks you can share, group and hand to AI agents. Compare both honestly, with sources.",
    h1: "Based and Things", lead: "Things is a to-do app for one person, and hard to beat at that. Tasks in Based are rows in a database that people and agents share.",
    rows: [
      ["Made for", "Your own to-dos.", "Your own tasks, and work with others."],
      ["Structure", "Today, Upcoming, areas, projects, headings.", "Projects, status, priority, dependencies and any field you add."],
      ["Working together", "The product page describes none.", "Assign to people, agents or squads."],
      ["Platforms", "Mac, iPhone, iPad, Watch and Vision, each bought separately.", "Web and Mac. iPhone and Watch in testing."],
      ["Sync", "Things Cloud, free.", "Through your own server."],
      ["Outside tools", "MCP support.", "MCP in both directions, mail, calendar and GitHub built in."],
      ["Price", "$49.99 once for the Mac.", OURS.price]],
    heard: [23, ["feature", 11, "Your own fields, views and shared lists are there. A calm app for one person is what Things does better."], ["price", 7, "Free, on every device."]],
    them: ["You only want to manage your own day", "You live on Apple devices and care about every detail", "You don't want a server"],
    us: ["Tasks come from mail, calls and GitHub", "Somebody else, or an agent, does part of them", "You need your own fields and views"],
    took: "Calm. Few colours, much space, and a today list that isn't a dashboard.",
    move: "Copy a project from Things as text and paste it into a page. For many tasks, a CSV file is the faster way in.",
    faq: [["Is Based too much for a simple to-do list?", "Possibly. If a list for today is all you need, Things is the nicer app."], ["Does Based run on the Apple Watch?", "An app is in internal testing. It records a thought and shows what needs you."]],
    sources: [["https://apps.apple.com/app/things-3/id904280696", "Things 3 on the Mac App Store"], ["https://culturedcode.com/things/", "culturedcode.com/things"]],
    next: [["/tasks/", "Tasks and projects", "What a task can do in Based."], ["/mobile/", "iPhone and Watch", "Where the apps stand."], ["/compare/busycal/", "Based and BusyCal", "The calendar next to it."]],
  },
  {
    id: "evernote", name: "Evernote", date: "2026-12-28", checked: "28 December 2026", title: "Based vs Evernote: an alternative without note limits",
    description: "Evernote's free plan ends at 50 notes and Starter at 1,000. Compare prices, limits, AI and export with Based, and see how .enex files come over.",
    h1: "Based and Evernote", lead: "Evernote is a finished notes app for every platform, and the most common complaint in its bad reviews is the price. Based is free and has no limit for notes, but it is a beta, and for a second device you run your own server.",
    rows: [
      ["Limits", "Free: 50 notes, 1 notebook, 1 device. Starter: 1,000 notes, 20 notebooks, 3 devices. Advanced: no limit.", "None for notes, databases or devices. A single file can have up to 100 MB."],
      ["What it holds", "Notes, notebooks, spaces, tags, tasks and a calendar.", "Pages, databases with ten views, tasks, mail, calendar, files and contacts."],
      ["Capture", "Web clipper, meeting recorder, mail into Evernote.", "Notes, recordings with transcript, forms, quick entry. No web clipper."],
      ["AI", "Assistant, semantic search and meeting recorder, on by default. Each can be turned off.", "Off by default. Then your own Claude or ChatGPT subscription, a key or a local model."],
      ["Offline", "Offline notes in every plan.", OURS.offline],
      ["Export", "ENEX, HTML or PDF from the desktop app, 100 notes or one whole notebook at a time. Also in the free plan.", "Markdown, HTML, PDF, Word, CSV, and a lossless archive that Based reads back."],
      ["Platforms", "iOS, Android, web, Windows and Mac.", "Web and Mac. iPhone in testing."],
      ["Hosting", "Evernote's servers.", OURS.host],
      ["Price", "Free. Starter $14.99 a month or $99 a year, Advanced $24.99 a month or $249.99 a year.", OURS.price]],
    heard: [40, ["price", 25, "Free, with every feature and without a limit for notes."], ["bugs", 9, "A beta. Expect bugs here too."], ["phone", 5, "The iPhone app isn't out yet. Evernote is ahead here."], ["sync", 4, "Every device keeps its own full copy of the pages, and the server makes daily backups."]],
    them: ["You need Windows, Android and iPhone apps today", "You clip a lot of web pages", "You don't want to look after a server"],
    us: ["You have more than 1,000 notes and don't want to pay for each step up", "Your notes should have fields, views and relations", "The AI should stay off until you say so"],
    better: "Evernote runs on iPhone, Android, Windows and Mac, and its web clipper has no match in Based.",
    move: `In the Evernote desktop app, right-click a notebook, choose Export and take ENEX. Drop the file into Based. Each notebook becomes a database with tags, dates and source, and pictures, PDFs and to-dos stay in the notes. Encrypted passages stay locked and are marked. <a href="/import/">Import</a> has the details.`,
    faq: [["What happens to my notes if I stop paying Evernote?", "According to Evernote you can still view, edit, share and export them above the free limit. You can't create new ones until you are back under 50 notes."], ["Can I export from Evernote without a paid plan?", "Yes, as ENEX, HTML or PDF, in the desktop app for Mac or Windows."], ["Is Based a free Evernote alternative?", "It is free, and it reads Evernote's export. It isn't open to everyone yet, and it has no web clipper and no app for Windows or Android."]],
    sources: [["https://evernote.com/compare-plans", "evernote.com/compare-plans"], ["https://help.evernote.com/hc/en-us/articles/46317642175763", "Evernote help: plans and prices"], ["https://help.evernote.com/hc/en-us/articles/23565231682323", "Evernote help: limits of the free plan"], ["https://help.evernote.com/hc/articles/209005557", "Evernote help: export notes"], ["https://help.evernote.com/hc/en-us/articles/45353174499475", "Evernote help: AI features"]],
    next: [["/notes/", "Notes and docs", "The editor, links and history."], ["/import/", "Import", "Evernote and 14 other sources."], ["/guides/apps-without-subscription/", "Apps without a subscription", "Six of them, with prices."]],
  },
  {
    id: "fantastical", name: "Fantastical", prices: "Prices in euros, as its page shows them in Europe.", date: "2026-12-28", checked: "28 December 2026", title: "Based vs Fantastical: a calendar without a subscription",
    description: "Fantastical is the more polished calendar, with most extras in a subscription. Based has a free calendar next to mail and tasks. Compared, with sources.",
    h1: "Based and Fantastical", lead: "Fantastical is the more polished calendar, on more devices and with more accounts. The most common complaint in its bad reviews is the price. The calendar in Based is free and sits next to your mail, tasks and notes.",
    rows: [
      ["Entry", "Natural language, in several languages.", "Natural language, English and German."],
      ["Accounts", "iCloud, Google, Exchange, Microsoft 365 and CalDAV.", "iCloud, Google, Fastmail, Infomaniak and CalDAV. No Exchange."],
      ["Tasks", "iCloud Reminders, Todoist and Google Tasks.", "Tasks from any Based database, and GitHub issues."],
      ["Finding a time", "Openings and Proposals, in Premium.", "A booking link with the times you are free, or an agent that suggests one by mail and asks you before it sends."],
      ["In the free plan", "Calendar, tasks and three days of weather.", "Everything. There is no paid plan for people."],
      ["Beyond the calendar", "Cardhop for contacts, in the same subscription.", "Mail, tasks, notes, databases, contacts, agents."],
      ["Platforms", "Mac, iPhone, iPad, Watch, Vision Pro and Windows.", "Web and Mac. iPhone in testing."],
      ["Price", "Free, or Premium at €5.84 a month with yearly billing. Family €8.34 for up to five people.", OURS.price]],
    heard: [36, ["price", 16, "Free. The calendar has no paid part."], ["bugs", 9, "A beta. Expect bugs here too."], ["redesign", 6, "Based still changes a lot from month to month, so this can happen to you here as well."]],
    them: ["You use Exchange or Microsoft 365", "You need the calendar on your phone, watch and Windows PC today", "You plan meetings with polls, or a team shares one booking page"],
    us: ["You don't want a subscription for a calendar", "Events, mails and tasks should know each other", "You want the calendar in the browser too"],
    better: "Fantastical is on every Apple device and on Windows, and it knows Exchange. It has had many years to get the details right.",
    move: "Connect the same iCloud, Google or CalDAV account in Based. Your events are there, and Fantastical can stay installed next to it.",
    faq: [["Can I use Fantastical without a subscription?", "Yes. The free plan has the calendar, tasks and a short weather forecast. Flexibits lists scheduling and the other extras under Premium."], ["Is there a calendar like Fantastical that you buy once?", `<a href="/compare/busycal/">BusyCal</a> costs $49.99 once for the Mac, with 18 months of updates.`], ["Does Based have a booking page?", "Yes. You share your free times as a link or as text, and a booking lands in your calendar. It doesn't send a confirmation mail by itself yet."]],
    sources: [["https://flexibits.com/pricing", "flexibits.com/pricing"], ["https://flexibits.com/fantastical/help/getting-started", "Fantastical help: getting started"], ["https://apps.apple.com/gb/app/id975937182", "Fantastical in the Mac App Store"]],
    next: [["/calendar/", "Calendar", "Try the sentence field."], ["/compare/busycal/", "Based and BusyCal", "The calendar you buy once."], ["/guides/apps-without-subscription/", "Apps without a subscription", "Six of them, with prices."]],
  },
];

/** Where each product lives, for the structured data. */
const SITE_OF = {
  notion: "https://www.notion.com/", macro: "https://macro.com/", linear: "https://linear.app/", multica: "https://github.com/multica-ai/multica", plane: "https://plane.so/", appflowy: "https://appflowy.com/",
  anytype: "https://anytype.io/", obsidian: "https://obsidian.md/", superhuman: "https://superhuman.com/", busycal: "https://www.busymac.com/busycal/", things: "https://culturedcode.com/things/", evernote: "https://evernote.com/", fantastical: "https://flexibits.com/fantastical",
};

/** The part of the demo that shows what the comparison is about. */
const TRY = {
  notion: ["database", "", "Switch the views. The rows stay the same."], macro: ["home", "", "Allow a request, open Mail, turn a mail into a task."], linear: ["tasks", "list", "Complete a task, or switch to the board and drag one."],
  multica: ["agents", "", "Press Allow, or Y, and watch the run move."], plane: ["tasks", "gantt", "Keys 1, 2 and 3 switch the view."], appflowy: ["database", "gallery", "Switch the views. The rows stay the same."],
  anytype: ["page", "", "Click into the empty line and type / for blocks."], obsidian: ["page", "", "Click into the empty line and type / for blocks."], superhuman: ["mail", "", "J and K move, E archives. Search with from:lena."],
  busycal: ["calendar", "", "Type \"Dinner with Mara Friday 7pm\" and press Enter."], things: ["tasks", "list", "Click a circle to complete a task."],
  evernote: ["page", "", "Click into the empty line and type / for blocks."], fantastical: ["calendar", "", "Type \"Dinner with Mara Friday 7pm\" and press Enter."],
};
const tryIt = (c) => { const [s, view, line] = TRY[c.id]; return sec("Try this part of Based", line, `<div>${demo(s, { bare: s !== "home", view, short: s !== "home" && s !== "calendar" && s !== "mail", label: `Based demo next to ${c.name}, sample data` })}</div>`); };
/** What the newest one- and two-star reviews in the App Store are about: [how many were read, ...[topic, count, where Based stands]].
 *  Counts from the reading of 27 December 2026; no review is quoted. Only for apps with at least 20 reviews. */
const TOPIC = { price: "Price and subscription", bugs: "Bugs and crashes", redesign: "An update made it worse", ai: "AI nobody asked for", phone: "The phone app does less", sync: "Sync, lost data, notifications", feature: "One feature is missing" };
const heard = ({ name, heard: h }) => h ? sec(`What unhappy ${name} users write`, `Counted in ${h[0]} App Store reviews with one or two stars, from the 12 months before 27 December 2026. They show what annoys people and say nothing about how many are happy.`, table(["Complaint", "Reviews", "Where Based stands"], h.slice(1).map(([t, n, b]) => [TOPIC[t], `${n} of ${h[0]}`, b]), { cmp: true }) + `<p class="cap">An AI model read and sorted the reviews. <a href="/guides/app-complaints/">How they were counted, and the result for all 19 apps.</a></p>`) : "";
const list = (l) => `<ul>${l.map((x) => `<li>${x}</li>`).join("")}</ul>`;
export const compare = [
  {
    path: "/compare/", name: "Compare", date: "2026-12-28", title: "Based compared with Notion, Macro, Linear and others",
    description: "Thirteen honest comparisons, from Notion, Evernote and Obsidian to Linear, Superhuman and Fantastical, with prices, limits and sources.",
    body: open("Based next to the apps you know.", "Based took something from most of these. Every page says where the other one is better and links to where the facts come from.") +
      sec("What do you use today?", "Cross it out and read where its work would go.", crossout()) +
      desk("The short version", `One reason for each side. Facts checked between ${CHECKED} and 28 December 2026.`, matrix(["", "Take the other one if", "Take Based if"], C.map((c) => [`<a href="/compare/${c.id}/">${c.name}</a>`, `${c.them[0]}.`, `${c.us[0]}.`]))),
    faq: [["Are you affiliated with any of these products?", "No. The names belong to their owners, and nobody paid for or approved these pages."], ["Something is wrong or out of date. What now?", `Write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a> with a link and I will correct it.`]],
    next: [["/inspirations/", "Inspirations", "What I learned from whom."], ["/import/", "Import", "How to bring your data."], ["/pricing/", "Pricing", "What the tools cost together."]],
  },
  ...C.map((c) => ({
    path: `/compare/${c.id}/`, name: c.name, crumbs: [["/compare/", "Compare"]], date: c.date ?? D, article: true, about: { name: c.name, url: SITE_OF[c.id] }, title: c.title, description: c.description,
    body: open(c.h1, c.lead) +
      sec("Side by side", `Facts about ${c.name} are from its own pages, checked on ${c.checked ?? CHECKED}. ${c.prices ?? "Prices without tax."}`, table(["", c.name, "Based"], c.rows, { cls: "vs" }), { cls: "flush" }) +
      sec("Which one fits", "", `<div class="verdict"><div><h3>Take ${c.name} if</h3>${list(c.them)}</div><div data-yes><h3>Take Based if</h3>${list(c.us)}</div></div><p class="cap">${OURS.maturity}</p>`) + heard(c) + tryIt(c) +
      desk("Between the two", "", facing(c.took ? { h: "What I took", inner: `<p>${c.took}</p>`, foot: `Thank you, ${c.name}.` } : { h: `What ${c.name} does better`, inner: `<p>${c.better}</p>` }, { h: "If you move", inner: `<p>${c.move}</p>` })) +
      `<section class="band part"><div class="wrap"><h2>Sources</h2><ul class="src">${c.sources.map(([h, t]) => `<li><a href="${h}" rel="noopener">${t}</a></li>`).join("")}<li>${c.name} is a trademark or product name of its owner. Based is not affiliated with it.</li></ul></div></section>`,
    faq: c.faq, next: c.next,
  })),
];
export const TOOK = C.filter((c) => c.took).map((c) => [c.name, c.took, `/compare/${c.id}/`]);
