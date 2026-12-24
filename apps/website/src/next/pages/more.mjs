// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Pricing, hosting, import, keyboard, about, docs and legal. Docs and legal texts come from the existing sources
// (src/docs, src/legal, src/info), so there is one place to edit them.
import { readFileSync } from "node:fs";
import { dirname, join as path } from "node:path";
import { fileURLToPath } from "node:url";
import { GITHUB, SPONSORS, cols, esc, join, lines, open, sec, shot, split, status, table } from "../lib/html.mjs";
import { PRICE } from "../lib/facts.mjs";
import { invoice } from "../lib/paper.mjs";
import { fix, ring, strike, under } from "../lib/pen.mjs";
import { STATUS, flowScene } from "./home.mjs";
import { CHECKED, TOOK } from "./compare.mjs";

const SRC = path(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f) => readFileSync(path(SRC, f), "utf8");
/** Correct a sentence that was written for an older version. Fails when the source has changed. */
const patch = (html, pairs) => pairs.reduce((h, [a, b]) => { if (!h.includes(a)) throw new Error(`docs patch did not match: ${a.slice(0, 60)}`); return h.replace(a, b); }, html);
const D = "2026-12-24";
const R = [["/faq/", "Resources"]];
const prose = (html) => `<div class="wrap"><article class="prose" style="padding:36px 0 96px">${html}</article></div>`;
const kbd = (k) => k.split(" ").map((x) => `<kbd>${esc(x)}</kbd>`).join("");
const copy = (code) => `<div class="codebox"><pre tabindex="0"><code>${esc(code)}</code></pre><button type="button" class="ab" data-copy>Copy</button></div>`;

/* ---------- Pricing ---------- */
const BILL = [
  ["Notion Business", 20, "per seat, monthly billing", true], ["Linear Basic", 10, "per user, billed yearly", true], ["Superhuman Mail Starter", 25, "per member, billed yearly", true],
  ["Macro Pro", 40, "per seat, monthly billing"], ["AppFlowy Pro", 16, "per member, monthly billing"], ["Plane Pro", 8, "per seat, monthly billing"], ["Obsidian Sync", 5, "per person, monthly billing"],
];
const bill = `<div class="bill" data-bill><div>${BILL.map(([n, p, w, on]) => `<label class="row"><input type="checkbox" data-price="${p}"${on ? " checked" : ""}><span>${n}<small>$${p} ${w}</small></span><b data-line-price="${p}">$${p}</b></label>`).join("")}</div>
<div class="bill-r"><label for="people">For <span data-people>1 person</span></label><input type="range" id="people" name="people" min="1" max="20" value="1"><output data-sum aria-live="polite">$55</output><p>a month, <span data-year>$660 a year</span></p><p>Based Notes costs nothing. You pay for your server and your own model account. These tools do things Based doesn't, so read the <a href="/compare/">comparisons</a> before you cancel anything.</p></div></div>`;

const pricing = {
  path: "/pricing/", name: "Pricing", date: D, app: true,
  title: "Based Notes pricing: free for everyone, with every feature",
  description: "Based Notes is free for everyone, with every feature and no seat limit. Companies will pay for support and for their own licence. Those prices are coming soon.",
  body: open(`The bill comes to ${ring("$0")}.`, "Most work software charges per person and month, and the tools add up. Based Notes is free for everyone, with every feature. Companies will pay for support and for a licence of their own, and those prices are coming soon.", { btns: [["/beta/", "Join the waitlist", true], ["#calculator", "What do you pay today?"]], side: invoice() }) +
    `<section class="band flush"><div class="wrap"><h2 class="sr">Plans</h2><div class="plans">
<div><h3>Everyone</h3><p class="amt">$0</p><p class="per">Now, and after the beta. At home and at work.</p><ul><li>Every feature, no seat limit</li><li>Your own server, your backups</li><li>Your own model account</li><li>The code, under the AGPL</li></ul></div>
<div><h3>Support for companies</h3><p class="amt soon">Coming soon</p><p class="per">For when an answer has to come in time.</p><ul><li>Response times we agree on</li><li>Help with setup and updates</li><li>The same app as for everyone</li></ul><a class="btn" href="mailto:hello@basednotes.app?subject=Support">Tell me what you need</a></div>
<div><h3>Company licence</h3><p class="amt soon">Coming soon</p><p class="per">For companies that can't work with the AGPL.</p><ul><li>Terms for closed products</li><li>Agreed in writing with me</li></ul><a class="btn" href="mailto:hello@basednotes.app?subject=Licence">Ask about a licence</a></div>
</div></div></section>` +
    sec("What will not change", "", cols([["Export is free", "Everything out, at any time."], ["History is free", "Nobody pays to undo a mistake from last month."], ["No AI credits", "You use your own subscription, key or local model. Based doesn't sell tokens."], ["The code is open", "Companies that pay get the same app as you."]])) +
    sec("What do you pay today?", `List prices per month from the providers' own pages, checked on ${CHECKED}, without tax.`, bill, { id: "calculator" }) +
    sec("If you want to help now", `Based has no investors and sells no ads. You can <a href="${SPONSORS}">sponsor it on GitHub</a> from $3 a month or once. It is a donation, and you get nothing extra for it.`),
  faq: [["Is it free at work too?", "Yes. You may use it in a company without paying. Companies pay when they want support with agreed response times, or a licence without the duties of the AGPL."], ["When will the company prices be out?", `There is no date yet. They will stand on this page before anyone pays. Until then, write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a> and tell me what you need.`], ["Is there a hosted version?", PRICE.hosted], ["Do I need to buy AI separately?", "Only if you want agents. For yourself you can connect a Claude or ChatGPT subscription. A team needs an API key, its own contract with a provider, or a model on its own machine."], ["What does a server cost?", "Whatever your machine costs. The server itself needed about 100 MB of memory in my test, so a small VPS or a computer you already own is enough to start."]],
  next: [["/self-hosting/", "Self-hosting", "What a server needs, and what it costs you in work."], ["/guides/too-many-apps/", "Too many apps", "How to find out what the pile costs you."], ["/compare/", "Comparisons", "Which tool does what."]],
};

/* ---------- Hosting, security, MCP ---------- */
const hosting = {
  path: "/self-hosting/", name: "Self-hosting", crumbs: R, date: D, app: true,
  title: "Self-hosted workspace with Docker and your own data",
  description: "Run your workspace on your own server with Docker, reached over Tailscale or your own domain. What it needs, what it does and how backups work.",
  body: open(`Your office is on ${fix("someone else's", "your own")} computer.`, "Notes at one company, mail at another, client files at a third, each with its own terms. Based Notes is a self-hosted workspace: one Docker container holds your data, talks to your mail provider and runs your agents. A small VPS or a box at home is enough.", { btns: [["/docs/install/", "Install the server", true], [GITHUB, "Code on GitHub"]] }) +
    sec("Switch it on and off.", "What is connected decides what leaves your server.", flowScene(), { cls: "flush" }) +
    sec("Three commands", "With Tailscale, no port is open to the internet and there is no certificate to set up.", copy(`git clone https://github.com/elija-7580/Based && cd Based/deploy
cp .env.example .env    # address and token
docker compose up -d --build based backup`) + `<p class="cap">The <a href="/docs/install/">install page</a> explains each step, also for your own domain with Caddy.</p>`) +
    sec("What it needs", "", lines([["Machine", "Linux with Docker. Or Node 22 without Docker."], ["Memory", "About 100 MB for the server in my test. Agents and transcription need more while they run."], ["Disk", "The image is around 7 GB with the agent command line tools and 1.2 GB without them, plus your data."], ["Network", "Tailscale, or a domain with ports 80 and 443."], ["Time", "Updates are a git pull and a rebuild. You look after the machine yourself."]])) +
    sec("What runs there", "", cols([["Sync", "Every device keeps a full copy and catches up when it is online."], ["Agents", "Runs continue when your laptop is closed."], ["Mail and calendar", "The server talks to your accounts and nobody sits in between."], ["Backup", "Once a day, kept for 7 days, encrypted with age if you give it a key. Restore is one script."], ["Sharing", "Public links go through a separate port that lets nothing else through."], ["MCP", "Claude Code, Codex or Cursor reach your workspace with their own token."]])),
  faq: [["Can I use Based without a server?", "Yes, for pages and databases on one Mac. Sync, mail and agents that run in the background need the server."], ["Is it hard to set up?", "You need to be comfortable with a terminal. If you have run a Docker container before, you know what to do."], ["What happens if my server is down?", "Every device keeps working with its own copy and syncs later."], ["Can several people use one server?", "As guests. The server has one account, its owner, who invites others to single pages with their own rights. Guests reach neither the agents nor the mail. Accounts for several people are planned."]],
  next: [["/docs/", "Docs", "Install, connect, back up."], ["/security/", "Security", "What the server can see."], ["/guides/self-hosted-notion-alternatives/", "Self-hosted Notion alternatives", "Six of them, compared fairly."]],
};
const security = {
  path: "/security/", name: "Security", crumbs: R, date: D,
  title: "Security and privacy: what leaves your server",
  description: "Where Based stores your data, which connections leave your server, what agents may do on their own, and what is not encrypted. In plain words.",
  body: open("What leaves your server, and what doesn't.", "Based sends me nothing. Your devices talk to your server, and your server talks to the accounts you connect. This page also says what isn't protected.") +
    sec("Every connection", "", table(["Goes to", "When", "What"], [
      ["Your model provider", "An agent or the chat uses a cloud model", "The text of the request, with the pages, mails and tasks it needs"], ["Your mail provider", "You add an account", "IMAP and SMTP, directly"], ["Your calendar provider", "You add an account", "CalDAV, directly"],
      ["GitHub", "You connect a repository", "Issues, pull requests, comments you confirm"], ["Other tools", "You connect them and give an agent the right", "What the tool asks for"], ["Me", "Never", "No statistics, no crash reports. A problem report is a file you send yourself."]], { cmp: true }), { cls: "flush" }) +
    sec("What agents may do", "", cols([["Rights per agent", "You choose the areas and tools. A new tool isn't given to all of them."], ["A question before anything goes out", "Mail, deletion, changes on GitHub. An approval counts once, for exactly this step."], ["A trail", "Each run keeps its steps, and text by an agent is marked."], ["Undo", "Changes by an agent can be taken back, and page history has no end date."]])) +
    sec("What isn't protected", "You should know this before you move in.", lines([["No end-to-end encryption", "Your server can read the workspace, because mail, search and agents run there. Whoever has access to the machine has access to the data."], ["Live data isn't encrypted by Based", "Use an encrypted disk if the machine stands somewhere else. Backups can be encrypted with age."], ["The token is a key", "Anyone who has the main token can read and change everything. You can sign in with an account and turn the token off from outside."], ["No second factor, no company login", "You sign in with the token or with an email and a password. Single sign-on and an audit export don't exist yet."], ["No audit", "Nobody has reviewed the code from outside yet. It is public, so you can."]])) +
    sec("Report a problem", `Write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a>. Please don't open a public issue for something that puts people's data at risk.`),
  faq: [["Is my data used to train models?", "Not by Based. What your model provider does is in their terms for your account. With a local model the question doesn't come up."], ["Where is the waitlist stored?", `On a server in Germany. The <a href="/privacy/">privacy policy</a> has the details.`]],
  next: [["/self-hosting/", "Self-hosting", "Set it up on your own machine."], ["/agents/", "Agents", "Approvals in practice."], ["/compare/anytype/", "Based and Anytype", "If you need end-to-end encryption."]],
};
const CLIENTS = [
  ["claude-code", "Claude Code", "claude mcp add --scope user --transport http based https://based.example.com/mcp \\\n  --header \"Authorization: Bearer YOUR_TOKEN\""],
  ["claude-desktop", "Claude Desktop", `{
  "mcpServers": {
    "based": {
      "command": "based",
      "args": ["mcp"],
      "env": { "BASED_URL": "https://based.example.com", "BASED_TOKEN": "YOUR_TOKEN" }
    }
  }
}`],
  ["cursor", "Cursor", `{
  "mcpServers": {
    "based": {
      "url": "https://based.example.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}`],
  ["codex", "Codex", `[mcp_servers.based]
url = "https://based.example.com/mcp"
http_headers = { Authorization = "Bearer YOUR_TOKEN" }`],
  ["claude", "Claude app", "https://based.example.com/mcp", "In Claude, open Settings, Connectors, Add custom connector and paste this address. Your server shows its own sign-in page, you use your Based account and press Allow. No token to copy. Claude has to reach the server over HTTPS, so a server that only your private network sees won't work here."],
];
const CLIENT_CAP = "In the app, Settings, System, Connect AI apps fills in the address and makes a token for this client. You can revoke it there.";
const mcp = {
  path: "/mcp/", name: "MCP", crumbs: [["/workspace/", "Product"]], date: D, app: true,
  title: "MCP server for your notes, tasks, databases and mail",
  description: "Connect Claude Code, Claude Desktop, Codex or Cursor to your Based workspace over MCP. Around 70 tools, a preview before writing, and undo.",
  body: open(`You are not a ${strike("clipboard")}.`, "Pasting your notes into a chat and carrying the answer back is clerical work. Based has an MCP server, so Claude Code, Claude Desktop, Codex and Cursor read and write your pages, tasks, databases and mail themselves. Based agents can also use the MCP servers you connect.") +
    `<section class="band flush"><div class="wrap" data-choice><fieldset class="opts"><legend class="opts-l">Connect</legend>${CLIENTS.map(([id, n], i) => `<label class="opt"><input type="radio" name="client" value="${id}"${i ? "" : " checked"}>${n}</label>`).join("")}</fieldset>${CLIENTS.map(([id, , code, cap = CLIENT_CAP], i) => `<div data-panel="${id}"${i ? " hidden" : ""}>${copy(code)}<p class="cap">${cap}</p></div>`).join("")}</div></section>` +
    sec("Made for models that make mistakes", "", cols([["Preview first", "Writing tools take dry_run and answer with what would change."], ["Undo", "undo_last takes back the last change of that client."], ["One change, all or nothing", "A call either works completely or changes nothing."], ["Signed", "What a client writes carries its name."], ["Your yes still counts", "Sending a mail waits in your inbox, also when Claude Code asked for it."], ["Helpful errors", "A misspelt field gets a \"Did you mean\"."]])) +
    sec("Around 70 tools, 19 in the list", "A client loads the whole tool list into every conversation. Based shows the 17 most used and two that find and run the rest.", lines([["Pages", "Search, read, create, edit, move, comment, restore"], ["Databases", "Schema, query, add and change rows, views"], ["Tasks and projects", "Create, assign, change status, plans with dependencies"], ["Mail and calendar", "Search, read, draft, find free time. Sending asks you."], ["Memory", "Read and write what your agents should remember"]])) +
    sec("The other direction", "Add any MCP server by address and choose which agents may use its tools.", cols([["In the list", "GitHub, Notion, Linear, Sentry, Stripe, Airtable, Canva, Vercel, Supabase, Neon, Netlify", "/integrations/"], ["Your own", "Address, plus a sign-in or header if it needs one."]], true)),
  faq: [["Do I need a server for MCP?", "Not on one Mac. The client can start \"based mcp\" and talk to the app on the same machine."], ["Is there a read-only token?", "Not yet. A token can do what the workspace tools can do. Sending and deleting still ask."], ["Which transports are supported?", "stdio and Streamable HTTP. Over HTTP a client signs in with its own token, and the Claude app signs in with your Based account through OAuth."]],
  next: [["/agents/", "Agents", "The ones that live inside Based."], ["/docs/connect/", "Connect your devices", "Token, address, clients."], ["/integrations/", "Integrations", "Everything you can connect."]],
};

/* ---------- Keyboard ---------- */
const MAP = {
  Everywhere: { c: "Create", "/": "Search", "?": "Show shortcuts", g: "Go to: then H Home, I Inbox, T Tasks, D Calendar, M Mail, A Agents", s: "Split: then S or C", j: "Next in a list", k: "Previous in a list", e: "Mark as done", x: "Select" },
  Tasks: { n: "New task", s: "Change status", e: "Complete", w: "Assign to a person or an agent", j: "Next task", k: "Previous task", x: "Select", 1: "First view", 2: "Second view", 3: "Third view" },
  Mail: { j: "Next conversation", k: "Previous conversation", e: "Archive", r: "Reply", u: "Unread", l: "Flag", "#": "Trash", "/": "Search mail" },
  Calendar: { n: "New event", q: "Quick entry as a sentence", d: "Day", w: "Week", m: "Month", y: "Year", l: "List", h: "Hide the weekend", t: "Today", "[": "Back", "]": "Forward", "-": "Fewer days", "=": "More days" },
  Agents: { a: "Allow", d: "Deny", n: "Assign a task", r: "Retry a failed run", j: "Next run", k: "Previous run" },
};
const ROWS = ["1234567890-=", "qwertyuiop[]", "asdfghjkl", "zxcvbnm,./"];
const KEYS = [
  ["Everywhere", [["Search", "⌘K"], ["New", "⌘N"], ["New page", "⌥⌘N"], ["Chat", "⌘J"], ["Settings", "⌘,"], ["Show or hide the sidebar", "⌘\\"], ["Back and forward", "⌘[ ⌘]"], ["Light and dark", "⇧⌘L"], ["Link something", "⌥⌘L"], ["Share", "⌥⌘S"], ["New tab, close tab", "⌘T ⌘W"]]],
  ["Go to", [["Home", "G H"], ["Inbox", "G I"], ["Tasks", "G T"], ["Projects", "G R"], ["Calendar", "G D"], ["Mail", "G M"], ["Agents", "G A"], ["Library", "G L"], ["Drive", "G V"], ["People", "G U"], ["Calls", "G P"], ["Connections", "G O"], ["Trash", "G X"]]],
  ["Requests", [["Allow", "A"], ["Always allow", "⇧A"], ["Deny", "D"]]],
  ["Lists", [["Move", "J K"], ["Open", "↵"], ["Open beside", "⌥↵"], ["Done", "E"], ["Select", "X"]]],
  ["Tasks", [["New task", "N"], ["Status", "S"], ["Complete", "E"], ["Assign", "W"], ["Views", "1 … 9"]]],
  ["Mail", [["Archive", "E"], ["Reply", "R"], ["Unread", "U"], ["Flag", "L"], ["Trash", "#"]]],
  ["Calendar", [["New event", "N"], ["Quick entry", "Q"], ["Day, week, month, year", "D W M Y"], ["List", "L"], ["Weekend", "H"], ["More or fewer days", "+ -"], ["Today", "T"], ["Duplicate", "⌘D"]]],
];
const keyboard = {
  path: "/keyboard/", name: "Keyboard", crumbs: R, date: D,
  title: "Keyboard shortcuts for tasks, mail, calendar and agents",
  description: "Every keyboard shortcut in Based on one page: search, tasks, mail, calendar and agent approvals. Try them on the interactive keyboard, then filter.",
  body: open(`Keep your hands ${under("where they are")}.`, "The way to the mouse is short, and you take it all day. Based has keyboard shortcuts for tasks, mail, calendar and agent approvals. Hold ⌘ in the app and every button shows its key, so you learn them while you work.") +
    `<section class="band flush"><div class="wrap" data-keyboard><script type="application/json">${JSON.stringify(Object.fromEntries(Object.entries(MAP).map(([a, m]) => [a, Object.fromEntries(Object.entries(m).map(([k, v]) => [k === "?" ? "/" : k === "#" ? "3" : k, k === "?" ? "Search. With Shift: show shortcuts" : k === "#" ? "With Shift: trash" : v]))])))}</script><fieldset class="opts"><legend class="opts-l">Area</legend>${Object.keys(MAP).map((a, i) => `<label class="opt"><input type="radio" name="area" value="${a}"${i ? "" : " checked"}>${a}</label>`).join("")}</fieldset><div class="scene"><div class="kb">${ROWS.map((r) => `<div class="kb-r">${[...r].map((k) => `<button type="button" class="key" data-key="${k}"${k in MAP.Everywhere || k === "/" ? " data-on" : ""}>${k.toUpperCase()}</button>`).join("")}</div>`).join("")}</div><p class="kb-s" data-key-says aria-live="polite">Everywhere: press a key or point at one.</p></div></div></section>` +
    `<section class="band"><div class="wrap" data-filter><div class="head"><h2>The whole list</h2><p><label class="sr" for="key-q">Filter shortcuts</label><input type="search" id="key-q" placeholder="Filter, for example calendar"></p></div><div class="keys">${KEYS.map(([h, l]) => `<section data-group><h3>${h}</h3>${l.map(([n, k]) => `<p data-row>${n}<span class="sr"> ${h} </span><span>${kbd(k)}</span></p>`).join("")}</section>`).join("")}</div><p data-none hidden>No shortcut with that name.</p></div></section>`,
  faq: [["Do the shortcuts work on Windows and Linux?", "In the web app, yes. Use Ctrl where this page shows ⌘."], ["Can I change them?", "Not yet."]],
  next: [["/mail/", "Mail", "Try J, K and E in the demo."], ["/calendar/", "Calendar", "The sentence field."], ["/tasks/", "Tasks", "Move cards with the arrow keys."]],
};

/* ---------- Import ---------- */
const SOURCES = [
  ["Notion", "Export as HTML or Markdown and CSV, or connect the API.", "Pages, databases with types and colours, relations, views and most formulas. A second import updates the first one."],
  ["Obsidian", "Choose the vault as a folder or ZIP.", "Folders and notes become pages, links stay links. Canvas and Excalidraw drawings become boards."],
  ["Evernote", "Export notebooks as .enex.", "One database per notebook with tags, dates and source."],
  ["Apple Notes", "Export as HTML or Markdown, for example with the Shortcuts app.", "Notes become pages."],
  ["Google Keep", "Google Takeout as ZIP.", "A database with labels, dates, pinned and archived."],
  ["Logseq", "The graph as a folder or ZIP.", "Pages and journals, namespaces and task marks."],
  ["Roam Research", "Export as JSON.", "Pages with blocks, links as mentions."],
  ["Bear", "Markdown, TextBundle or a Bear backup.", "Notes become pages with their files."],
  ["Joplin", "Export as .jex or a RAW folder.", "Notebooks and notes with files and links between notes."],
  ["Simplenote", "Export as ZIP.", "A database with tags and dates."],
  ["Standard Notes", "A decrypted backup.", "A database with tags and dates. Encrypted backups can't be read."],
  ["ChatGPT and Claude", "The data export as ZIP.", "A database with one row per conversation. Claude project documents become pages."],
  ["Word and OPML", ".docx or .opml", "A page, or an outline."],
  ["CSV and JSON", ".csv, .json or .jsonl", "A database. Types are guessed from the values."],
  ["Markdown and text", "Files, a folder or a ZIP.", "Pages. Folders become pages with subpages."],
];
const slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, "-");
const imports = {
  path: "/import/", name: "Import", crumbs: R, date: D, app: true,
  title: "Import from Notion, Obsidian, Evernote and 12 more",
  description: "Bring notes and databases into Based from Notion, Obsidian, Evernote, Apple Notes, Google Keep, Logseq, Roam, Bear, Joplin, CSV and Markdown files.",
  body: open(`Nobody ${under("likes")} moving.`, "So Based carries the boxes. Import from Notion, Obsidian, Evernote and 12 other sources: drop in a file, a folder or a ZIP, and it finds out where it came from. Afterwards a report says what came over and what didn't.") +
    `<section class="band flush"><div class="wrap" data-choice><fieldset class="opts"><legend class="opts-l">I come from</legend>${SOURCES.map(([n], i) => `<label class="opt"><input type="radio" name="source" value="${slug(n)}"${i ? "" : " checked"}>${n}</label>`).join("")}</fieldset>${SOURCES.map(([n, how, what], i) => `<div data-panel="${slug(n)}"${i ? " hidden" : ""}>${lines([[`Get it out of ${n}`, how], ["In Based", what]])}</div>`).join("")}</div></section>` +
    sec("Everything at a glance", "", table(["From", "File", "Becomes"], SOURCES, { cmp: true })) +
    sec("What stays behind", "", lines([["OneNote and Apple Pages", "Their files can't be read. Export to Word or HTML first."], ["Comments with replies", "Text comes over where the export has it, the discussion as such doesn't."], ["Automations and buttons", "The column stays, the action doesn't."], ["Rights and people", "Assign people again after the import."]])),
  faq: [["Does the import change my old app?", "No. It reads files or the API. Nothing is written back."], ["How large may it be?", "A test with 20,000 simulated Notion pages needed about 4 minutes for the structure over the API. Your export will differ, because real pages have files."], ["Can I leave again?", "Yes. Export as Markdown with normal file names, CSV per database, or a lossless archive."]],
  next: [["/leaving-notion/", "Leaving Notion", "The most common move, in detail."], ["/compare/obsidian/", "Based and Obsidian", "Before you move a vault."], ["/databases/", "Databases", "What you can do with the rows."]],
};
const leaving = {
  path: "/leaving-notion/", name: "Leaving Notion", crumbs: R, date: D, article: true,
  title: "How to migrate from Notion to your own server",
  description: "Migrate from Notion step by step: export or API, what comes over, what needs a second look, and how to keep both in step while you try it.",
  body: open(`Leaving Notion, ${under("step by step")}.`, "Years of pages keep you where you are, and one wrong click could cost them. So try the move without burning anything: Notion stays as it is, and you can import again as often as you like until you are sure.") +
    sec("The move", "", lines([["1. Export from Notion", "Settings, Export all workspace content, format HTML, with subpages. Notion sends you a ZIP."], ["2. Optional: connect the API", "Create an integration in Notion and share your pages with it. This brings views and formulas and finds pages that are missing in the ZIP."], ["3. Choose both in Based", "The structure is there after a few minutes, and you can work while the content follows. Pages you open come first."], ["4. Read the report", "It names every page and column that needs a look. Copy it if you want to go through it later."], ["5. Update until you switch", "\"Update from Notion\" brings in what changed since the last time. What you changed in Based wins."]]), { cls: "flush" }) +
    sec("What comes over", "From the tests in the repository, with a sample workspace that uses every property type.", table(["In Notion", "In Based", "Check"], [
      ["Pages and subpages", "Pages in the same tree", "The order of the top pages"], ["Databases and views", "Databases with their views", "Filters of linked views"], ["Select, status, dates, numbers", "The same, with colours and groups", "Time zones written into single cells are dropped"],
      ["Relations and rollups", "The same, in both directions", "A relation to a page you didn't share stays open"], ["Formulas", "Most as formulas, the rest as values", "The report lists the ones that became values"], ["Files and images", "Downloaded to your server", "Links to outside files stay links"],
      ["People", "Names", "Assign them again"], ["Synced blocks", "The text", "They are no longer connected"], ["Comments and templates", "Not as such", "Save important discussions, create templates again"], ["Buttons and automations", "Not as such", "Set up a routine where you need one"]], { cmp: true })) +
    split("Afterwards it looks familiar.", ["Same tree, same tables, same slash menu. ⌘K finds pages, and your databases open with the views you built.", "What is new sits next to it: mail, calendar and agents that can work with your old notes."], shot("database", "Imported database as a table in Based", { crop: true }), { link: ["/compare/notion/", "Based and Notion compared"] }) +
    sec("Before you cancel Notion", "", cols([["Keep the ZIP", "Store the original export somewhere safe. It is your proof if something is missing."], ["Compare three databases", "Take the ones with the most formulas and look at sums and dates."], ["Work in both for two weeks", "Then update a last time and stop writing in Notion."]])),
  faq: [["How long does it take?", "The export depends on Notion and can take hours for a big workspace. The import takes minutes for the structure. The content follows in the background."], ["Can I go back to Notion?", "Yes. Export from Based as Markdown and CSV and import that in Notion. Relations and views are lost on that way."], ["Does Based delete anything in Notion?", "No. It only reads."], ["Is a second import a mess of duplicates?", "No. Pages keep their Notion ID, so the second import updates the first."]],
  next: [["/compare/notion/", "Based and Notion", "What you gain and what you give up."], ["/import/", "Other sources", "Obsidian, Evernote and more."], ["/beta/", "Private beta", "You need an invitation to start."]],
};

/* ---------- About ---------- */
const beta = {
  path: "/beta/", name: "Private beta", date: D, end: false,
  title: "Join the waitlist for the private beta of Based",
  description: "Based is in a private beta for Mac and the web. Join the waitlist and I will write when there is room. Free, no card, unsubscribe any time.",
  body: `<div class="desk desk-h"><div class="wrap page-h"><h1>Join the waitlist.</h1><div><p class="lead">I invite people in small groups, so I can fix what they find before the next group comes. You get one mail when it is your turn.</p>${join({ id: "waitlist" })}</div></div></div>` +
    sec("Is it for you?", "", `<div class="verdict"><div data-yes><h3>A good fit</h3><ul><li>You have a Mac with macOS 13 or later, or you use the web app</li><li>You can run a Docker container, or want to learn it</li><li>You write to me when something breaks</li></ul></div><div><h3>Better wait</h3><ul><li>You need an app for Windows, Android or the App Store today</li><li>Your team depends on it from day one</li><li>You can't keep a second copy of your data</li></ul></div></div>`, { cls: "flush" }) +
    sec("What you get", "", status(STATUS)) +
    sec("What I ask for", "", cols([["Tell me what breaks", "Help, Report a Problem in the app makes a file. It contains no text from your pages unless you tick the box."], ["Keep your old app for now", "It is a beta. Work with it, and keep a copy of what you can't lose."], ["Be blunt", "\"I don't get this screen\" helps more than a feature list."]])),
  faq: [["When does the next group start?", "There is no fixed date. It depends on what the current group finds."], ["What does it cost?", "Nothing."], ["What do you do with my address?", `I write when the beta opens for you, and that is all. Details are in the <a href="/privacy/">privacy policy</a>.`]],
};
const inspirations = {
  path: "/inspirations/", name: "Inspirations", crumbs: R, date: D,
  title: "Inspirations: the products Based learned from",
  description: "Notion, Macro, Linear, Things, Multica, Plane, AppFlowy, Anytype, Obsidian, Superhuman and BusyCal: what Based learned from each, by name.",
  body: open(`${under("Almost")} nothing here was my idea.`, "Based learned from Notion, Macro, Linear, Multica and others. Their good ideas come together in one place, and I would rather name them than pretend.") +
    sec("What came from where", "", `<ul class="big-list">${[...TOOK, ["Orca", "How to follow up on a run, leave a note on the result and see what is new.", "https://github.com/stablyai/orca"], ["Apple Mail", "A mail is a page you read, with as little around it as possible."], ["Odysseus", "Chat with sources, projects and models you can swap.", "https://github.com/odysseus-dev/odysseus"]].map(([n, t, h]) => `<li><strong>${n}</strong><p>${t}</p>${h ? `<a href="${h}">${h.startsWith("/") ? "Compare" : "GitHub"}</a>` : ""}</li>`).join("")}</ul>`, { cls: "flush" }) +
    sec("Ideas and code are different things.", `Ideas are free to learn from. Where Based uses code from another project, the licence allows it and the source says where it came from. Based itself is under the <a href="${GITHUB}">AGPL-3.0</a>.`, `<p class="cap" style="margin:0">The names belong to their owners. None of these projects is affiliated with Based or has approved this page.</p>`),
  next: [["/compare/", "Comparisons", "Based next to eleven of them."], ["/manifesto/", "Manifesto", "What I care about."], ["/roadmap/", "Roadmap", "What comes next."]],
};
const roadmap = {
  path: "/roadmap/", name: "Roadmap", crumbs: R, date: D,
  title: "Roadmap: what works today and what comes next",
  description: "What Based can do today, what is in testing and what is planned: accounts for several people, iPhone, automations, Windows. Updated December 2026.",
  body: open("What works, and what comes next.", "No dates, because I would get them wrong. The order is honest: things further up come first.", { btns: [[`${GITHUB}/issues`, "Suggest something", true]] }) +
    sec("Works today", "In the private beta.", status([["Pages and databases", "Block editor, ten views, relations, formulas, history", "done"], ["Tasks and projects", "Board, Gantt, milestones, GitHub issues", "done"], ["Mail and calendar", "IMAP, Google, iCloud, CalDAV", "done"], ["Agents", "Runs on the server, approvals, squads, plans, routines", "done"], ["Import", "Notion and 14 other sources", "done"], ["MCP", "Both directions", "done"], ["Mac app, web app, server", "Docker, backups, sharing", "done"]]), { cls: "flush" }) +
    sec("In testing", "", status([["iPhone app", "Internal test", "working"], ["Apple Watch app", "Together with the iPhone app", "working"], ["Editing the same line together", "A switch in the settings", "working"], ["Computer sound in calls", "Works in tests, needs more real calls", "working"]])) +
    sec("Planned", "", status([["Accounts for several people", "With roles and a company login. Today one server has one account and guests", "open"], ["Support and licences for companies", "Prices will stand on the pricing page", "open"], ["Public TestFlight", "After the Mac beta is stable", "open"], ["Database automations", "When a field changes, do something", "open"], ["Read-only tokens for AI apps", "So a client can look but not write", "open"], ["Apps for Windows, Linux and Android", "The web app works there today", "open"]])),
  next: [["/beta/", "Private beta", "Try what works."], ["/pricing/", "Pricing", "Free for everyone. Companies pay for help."], ["/manifesto/", "Manifesto", "Why I build this."]],
};
const manifesto = {
  path: "/manifesto/", name: "Manifesto", crumbs: R, date: D, article: true,
  title: "The Based manifesto: rebuilding knowledge work",
  description: "Five principles behind Based: your data is yours, safety isn't a pricing tier, agents sign their work, your AI and your keys, built in the open.",
  body: open("We are rebuilding knowledge work.", "Starting with what Notion got right. Notes, docs and databases belong together. They also belong on your own devices, open and fast, and ready for agents that work for you without working behind your back.", { btns: [] }) +
    sec("Principles", "", `<ul class="big-list">${[["You own your data. Full stop.", "Your workspace lives on your devices and opens instantly, even on a plane. Nothing gets deleted behind your back. Your data survives any company, including ours."], ["Safety is not a pricing tier.", "Version history, offline access and backups are basic rights for your own writing. Nobody should pay extra to undo a mistake from last month."], ["Agents sign their work.", "AI is welcome here, on your terms. It works on a leash you choose, and what it writes is marked with where it came from."], ["Your AI, your keys.", "You already pay for a model. Based connects to it instead of selling you a second one, and never hides which model did what."], ["Built in Europe, in the open.", "Made in Vienna, licensed under the AGPL, with the code in public."]].map(([h, p], i) => `<li style="grid-template-columns:56px minmax(0,4fr) minmax(0,6fr)"><span>${i + 1}</span><strong>${h}</strong><p>${p}</p></li>`).join("")}</ul>`, { cls: "flush" }) +
    sec("One human. A night shift.", "Based is built by Elija in Vienna, together with the same kind of agents Based gives you.", cols([["During the day", "An agent plans with me and writes specs and decisions into the backlog."], ["At night", "Agents pick up what is marked as ready, write the code and run the tests."], ["In the morning", "I look at every screen on my Mac. If an agent workflow is annoying, I notice first."]])),
  next: [["/inspirations/", "Inspirations", "The products behind the ideas."], ["/roadmap/", "Roadmap", "Where it stands."], ["/security/", "Security", "The first principle in practice."]],
};
const ALL = [
  ["What is Based Notes?", `Based Notes, Based for short, is one open source app for tasks, mail, calendar, notes, databases, files and contacts, with AI agents that work in it. It runs on your own server and your own devices. The <a href="/workspace/">overview</a> shows all parts.`],
  ["Is it free?", `Yes, for everyone and with every feature, during the beta and after it. Companies can pay for support and for a licence of their own. Those prices are coming soon, see <a href="/pricing/">Pricing</a>.`],
  ["Is there a hosted version?", PRICE.hosted],
  ["How is Based funded?", `By donations today, and later by companies that pay for support or a licence. There are no investors and no ads. You can <a href="${SPONSORS}">sponsor Based on GitHub</a> from $3 a month or once, and sponsors get nothing extra.`],
  ["Where is my data stored?", `On your devices and on your own server. Nothing is stored with me. <a href="/security/">Security</a> lists every connection.`],
  ["Do I need a server?", "For one Mac with pages and databases, no. For sync, mail, the web app and agents that run in the background, yes."],
  ["Do I need AI?", "No. Everything except the agents and the AI buttons works without a model."],
  ["Which AI models work?", "For yourself, Claude and ChatGPT subscriptions. Also API keys from eight providers and local models through Ollama, which is what a team needs."],
  ["Can agents do something I don't want?", `They ask before they send, delete or change something outside Based. You also choose which tools each agent has. <a href="/agents/">More on agents</a>`],
  ["Can I import from Notion?", `Yes, with databases, relations, views and most formulas. <a href="/leaving-notion/">Leaving Notion</a> has the steps and the limits.`],
  ["Which devices are supported?", `Mac with macOS 13 or later and the web app in any current browser. iPhone and Apple Watch are in internal testing.`],
  ["Can I use it with a team?", "A small one, with limits. The server has one account, and you invite others as guests to the pages you share. Guests reach neither the agents nor the mail. Accounts for several people are planned."],
  ["Is it end-to-end encrypted?", `No. Your own server can read the workspace, because mail, search and agents run there. Backups can be encrypted.`],
  ["Is Based open source?", `Yes, under the GNU AGPL v3. The code is on <a href="${GITHUB}">GitHub</a>.`],
  ["How do I join the beta?", `Put your address on the <a href="/beta/">waitlist</a>. I invite people in small groups.`],
  ["How do I report a problem?", `In the app with Help, Report a Problem, or by mail to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a>. Reports contain no page text unless you tick the box.`],
];
const questions = {
  path: "/faq/", name: "Questions", crumbs: undefined, date: D, faq: ALL,
  title: "Questions about Based: price, data, AI and import",
  description: "Short answers about Based: what it costs, where your data is stored, whether you need a server or AI, how the Notion import works and who builds it.",
  body: open("Questions.", `Short answers. If yours is missing, write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a>.`, { btns: [] }) + `<section class="band flush"><div class="wrap"><h2 class="sr">All answers</h2><div class="faq">${ALL.map(([q, a], i) => `<details${i ? "" : " open"}><summary><h3>${q}</h3></summary><div><p>${a}</p></div></details>`).join("")}</div></div></section>`,
  next: [["/workspace/", "Overview", "All parts of the app."], ["/compare/", "Comparisons", "Next to the tools you know."], ["/docs/", "Docs", "Run your own server."]],
};

/* ---------- Docs, legal, download, 404 ---------- */
const DOCS = [
  ["index", "/docs/", "Overview", "Run your own Based server: overview of the docs", "What the Based server does, what has been tested on a real machine and what is still missing. Start here before you install it on your own server."],
  ["install", "/docs/install/", "Install", "Install the Based server with Docker and Tailscale", "Install the Based server with Docker and reach it over Tailscale or your own domain. Step by step, with HTTPS, share links and disk space."],
  ["connect", "/docs/connect/", "Connect", "Connect your devices and AI apps to a Based server", "Connect the Mac app, a second device, Claude Code and other MCP clients to your own Based server, with the address and token from your setup."],
  ["agents", "/docs/agents/", "Agents", "Run agents on your server with your own AI plan", "Agent runs while the app is closed: sign in with a Claude or ChatGPT plan, use an API key or your own model server, and know the limits."],
  ["backups", "/docs/backups/", "Backups and updates", "Back up, restore and update your Based server", "What the daily backup of a Based server contains, how to copy it off the machine, how to restore a day, how to update and which settings exist."],
];
/** Sentences from 11 December that the main version has overtaken. */
const FIX = {
  index: [["<li>One owner per server. Whoever has the token can read and change everything. There are no user accounts.</li>\n<li>No web app. The server does not serve Based in the browser, you use the apps.</li>\n<li>Agents that run on the server only get the workspace tools. Their MCP connections stay in the app.</li>\n", "<li>One owner per server. Whoever has the main token can read and change everything. Once you have made an account you can turn the token off from outside.</li>\n<li>The web app is a separate folder of static files. You put it behind your own web server or Tailscale.</li>\n"]],
  connect: [["The token gives full access. A read-only token for AI clients does not exist yet.", "Give each client its own token under <strong>Settings → System → Connect AI apps</strong>, so you can revoke one without touching the others. A read-only token does not exist yet."]],
  agents: [["<li>Nobody is there to approve things. A step that would ask you first is declined, so give these agents a mode that fits.</li>", "<li>A step that needs your yes waits in the inbox. The approval is good for 24 hours and for exactly this one step.</li>"]],
};
const clean = (h) => h.replaceAll("<pre>", '<pre tabindex="0">').replaceAll(" → ", ", then ").replaceAll(" · ", ", ").replaceAll('href="/faq"', 'href="/faq/"').replaceAll('href="/privacy"', 'href="/privacy/"').replaceAll('href="/imprint"', 'href="/imprint/"').replaceAll("/#waitlist", "/beta/");
const docs = DOCS.map(([f, p, name, title, description], i) => ({
  path: p, name, crumbs: i ? [["/docs/", "Docs"]] : undefined, date: D, article: true, title, description, end: false,
  body: `<div class="wrap doc-grid"><nav class="side-n" aria-label="Docs">${DOCS.map(([, h, n]) => `<a href="${h}"${h === p ? ' aria-current="page"' : ""}>${n}</a>`).join("")}</nav><article class="prose">${clean(patch(read(`docs/${f}.html`), FIX[f] ?? []))}</article></div>`,
}));
const legal = [
  { path: "/imprint/", name: "Imprint", date: "2026-11-17", end: false, title: "Imprint and media disclosure for basednotes.app", description: "Who is behind Based: media owner, contact and the disclosure required by Austrian media law, plus licence, links and trademark notes.", body: prose(clean(read("legal/imprint.html"))) },
  { path: "/privacy/", name: "Privacy", date: "2026-11-17", end: false, title: "Privacy policy for basednotes.app and the waitlist", description: "How basednotes.app handles your data: no cookies, no ads, no scripts from other companies. Waitlist addresses stay on our own server in Germany.", body: prose(clean(read("legal/privacy.html"))) },
  { path: "/download/", name: "Download", date: D, end: false, index: false, title: "Download the Based beta for Mac with your invitation", description: "Download the Based beta for macOS with the personal link from your invitation, install it, and send feedback when something doesn't work right.", body: prose(clean(read("info/download.html"))) },
  { path: "/404.html", name: "Not found", date: D, end: false, index: false, title: "This page doesn't exist, but these ones on Based do", description: "The address doesn't lead anywhere on basednotes.app. Go back to the home page, look at the product overview, or read the docs for your own server.", body: open(`This page was ${strike("crossed out")}.`, "The address is wrong or the page moved.", { btns: [["/", "Home", true], ["/workspace/", "Overview"], ["/docs/", "Docs"]] }) },
];
export const more = [pricing, hosting, security, mcp, keyboard, imports, leaving, beta, inspirations, roadmap, manifesto, questions, ...docs, ...legal];
