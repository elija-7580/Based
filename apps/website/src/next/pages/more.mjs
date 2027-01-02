// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Pricing, hosting, import, keyboard, about, docs and legal. Docs and legal texts come from the existing sources
// (src/docs, src/legal, src/info), so there is one place to edit them.
import { readFileSync } from "node:fs";
import { dirname, join as path } from "node:path";
import { fileURLToPath } from "node:url";
import { GITHUB, SPONSORS, esc, faq, join, lines, open, sec, shot, split, status, table } from "../lib/html.mjs";
import { chip, desk, facing, gaps, keys, lanes, matrix, pen, plate, relay, sheet, shifts, side, tiles, typed } from "../lib/pairs.mjs";
import { FACTS, PRICE } from "../lib/facts.mjs";
import { KEYS, MAP, ROWS } from "../lib/keys.mjs";
import { invoice } from "../lib/paper.mjs";
import { fix, ring, strike, under } from "../lib/pen.mjs";
import { STATUS, flowScene } from "./home.mjs";
import { CHECKED, TOOK } from "./compare.mjs";

const SRC = path(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f) => readFileSync(path(SRC, f), "utf8");
const D = "2026-12-24";
const R = [["/faq/", "Resources"]];
const prose = (html) => `<div class="wrap"><article class="prose" style="padding:36px 0 96px">${html}</article></div>`;
const kbd = (k) => k.split(" ").map((x) => `<kbd>${esc(x)}</kbd>`).join("");
const copy = (code) => `<div class="codebox"><pre tabindex="0"><code>${esc(code)}</code></pre><button type="button" class="ab" data-copy>Copy</button></div>`;

/* ---------- Pricing ---------- */
const BILL = [
  ["Notion Business", 20, "monthly"], ["Linear Basic", 10, "yearly"], ["Superhuman Mail Starter", 25, "yearly"],
  ["Macro Pro", 40, "monthly"], ["AppFlowy Pro", 16, "monthly"], ["Plane Pro", 8, "monthly"], ["Obsidian Sync", 5, "monthly"],
];
const examples = {
  "Startup": ["Notion Business", "Linear Basic"],
  "Power User": ["Notion Business", "Linear Basic", "Superhuman Mail Starter"],
  "Open-Source Team": ["AppFlowy Pro", "Plane Pro"],
};
const initialBill = BILL.reduce((total, [name, price]) => total + (examples.Startup.includes(name) ? price : 0), 0);
const bill = `<div class="bill" data-bill><div>
<div class="bill-examples" role="group" aria-label="Example tool combinations">${Object.entries(examples).map(([label, tools]) =>
  `<button type="button" class="btn" data-example="${tools.join("|")}" aria-pressed="${label === "Startup"}">${label}</button>`).join("")}</div>
${BILL.map(([name, price, billing]) => {
  const on = examples.Startup.includes(name);
  return `<div class="row"><label><input type="checkbox" value="${name}" data-price="${price}"${on ? " checked" : ""}><span>${name}<small>$${price} per seat/month, billed ${billing}</small></span></label>
<label class="seats">Seats<input type="number" min="1" step="1" value="1" inputmode="numeric" aria-label="Seats for ${name}"${on ? "" : " disabled"}></label>
<b data-line-price>${on ? `$${price}` : ""}</b></div>`;
}).join("")}</div>
<div class="bill-r"><h3>Selected subscriptions</h3><output data-sum>$${initialBill}</output><p>a month, <span data-year>$${initialBill * 12} a year</span></p>
<p>Based Notes is free. Your actual savings depend on which subscriptions you cancel and what you pay for your server and AI. <a href="/compare/">Compare features</a> before you switch.</p>
<p><small>Monthly list prices before tax, checked on ${CHECKED}.</small></p></div></div>`;

const pricing = {
  path: "/pricing/", name: "Pricing", date: D, app: true,
  title: "Based Notes pricing: free for everyone, with every feature",
  description: "Based Notes is free for everyone, with every feature and no seat limit. Companies will pay for support and for their own licence. Those prices are coming soon.",
  body: open(`The bill comes to ${ring("$0")}.`, "Most work software charges per person and month, and the tools add up. Based Notes is free for everyone, with every feature. Companies will pay for support and for a licence of their own, and those prices are coming soon.", { btns: [["/beta/", "Join the waitlist", true], ["#calculator", "Estimate savings"]], side: invoice() }) +
    `<section class="band flush"><div class="wrap"><h2 class="sr">Plans</h2><div class="plans">
<div><h3>Everyone</h3><p class="amt">$0</p><p class="per">Now, and after the beta. At home and at work.</p><ul><li>Every feature, no seat limit. Mail and agents exist once per server, for the owner and admins.</li><li>Your own server, your backups</li><li>Your own model account</li><li>The code, under the AGPL</li></ul></div>
<div><h3>Support for companies</h3><p class="amt soon">Coming soon</p><p class="per">For when an answer has to come in time.</p><ul><li>Response times we agree on</li><li>Help with setup and updates</li><li>The same app as for everyone</li></ul><a class="btn" href="mailto:hello@basednotes.app?subject=Support">Tell me what you need</a></div>
<div><h3>Company licence</h3><p class="amt soon">Coming soon</p><p class="per">For companies that can't work with the AGPL.</p><ul><li>Terms for closed products</li><li>Agreed in writing with me</li></ul><a class="btn" href="mailto:hello@basednotes.app?subject=Licence">Ask about a licence</a></div>
</div></div></section>` +
    desk("What will not change", `Prices and limits of the others are from their own pages, checked on ${CHECKED}. What it says about Based Notes is a promise.`, matrix(["", "Elsewhere", "Based Notes"], [
      ["Page history", "At Notion 7 days on Free, 30 on Plus, 90 on Business.", "No end date. Old versions thin out to one per day, and after 90 days to one per week."],
      ["AI", "At Notion an allowance per seat, then $10 per 1,000 credits.", "Your own subscription, key or local model. No credits."],
      ["One more person", "$10 a month at Linear, $20 at Notion Business, $40 at Macro Pro.", "Nothing."],
      ["The code", "Notion, Linear and Superhuman keep theirs closed.", "Public, under the AGPL. Companies that pay get the same app as you."]], { foot: "Export is free as well. Everything out, at any time.", sign: true })) +
    sec("What could you save with Based?", "Select the tools your team currently pays for. Adjust the number of seats for each tool.", bill, { id: "calculator" }) +
    sec("If you want to help now", `Based has no investors and sells no ads. You can <a href="${SPONSORS}">sponsor it on GitHub</a> from $3 a month or once. It is a donation, and you get nothing extra for it.`),
  faq: [["Is it free at work too?", "Yes. You may use it in a company without paying. Companies pay when they want support with agreed response times, or a licence without the duties of the AGPL."], ["When will the company prices be out?", `There is no date yet. They will stand on this page before anyone pays. Until then, write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a> and tell me what you need.`], ["Is there a hosted version?", PRICE.hosted], ["Do I need to buy AI separately?", "Only if you want agents. For yourself you can connect a Claude or ChatGPT subscription. A team needs an API key, its own contract with a provider, or a model on its own machine."], ["What does a server cost?", "Whatever your machine costs. The server itself needed about 100 MB of memory in my test, so a small VPS or a computer you already own is enough to start."]],
  next: [["/self-hosting/", "Self-hosting", "What a server needs, and what it costs you in work."], ["/guides/too-many-apps/", "Too many apps", "How to find out what the pile costs you."], ["/compare/", "Comparisons", "Which tool does what."]],
};

/* ---------- Hosting, security, MCP ---------- */
const hosting = {
  path: "/self-hosting/", name: "Self-hosting", crumbs: R, date: "2026-12-25", app: true,
  title: "Self-hosted workspace with Docker and your own data",
  description: "Run your workspace on your own server with Docker, reached over Tailscale or your own domain. What it needs, what it does and how backups work.",
  body: open(`Your office is on ${fix("someone else's", "your own")} computer.`, "Notes at one company, mail at another, client files at a third, each with its own terms. Based Notes is a self-hosted workspace: one Docker container holds your data, talks to your mail provider and runs your agents. A small VPS or a box at home is enough.", { btns: [["/docs/install/", "Install the server", true], [GITHUB, "Code on GitHub"]] }) +
    sec("Switch it on and off.", "What is connected decides what leaves your server.", flowScene(), { cls: "flush" }) +
    sec("Five commands", "With Tailscale, no port is open to the internet and there is no certificate to set up.", copy(`git clone https://github.com/elija-7580/Based && cd Based/deploy
cp .env.example .env
nano .env    # your address, and a token from: openssl rand -hex 32
docker compose up -d --build based backup
sudo tailscale serve --bg --https=443 http://127.0.0.1:8787`) + `<p class="cap">The <a href="/docs/install/">install page</a> explains each step, also for your own domain with Caddy.</p>`) +
    desk("What it needs", "A Linux machine with Docker, or Node 22 without Docker. Your data comes on top.", plate([["100", "MB of memory", "For the server in my test. Agents and transcription need more while they run."], ["1.2", "GB image", "Around 7 GB if the command line tools for agents are in it."], ["0", "open ports", "With Tailscale. With your own domain it is two, 80 and 443."], ["2", "steps for an update", "A git pull and a rebuild."]])) +
    sec("Who does what", "The server takes the night shift. Looking after the machine stays with you.", facing(
      { h: "The server", list: [["Sync", "Every device keeps a full copy and catches up when it is online."], ["Agents and mail", "Runs go on when your laptop is closed. It talks to your accounts directly."], ["Backup", "Once a day, kept for 7 days, encrypted with age if you give it a key. Without a key it leaves out mail, calendar and contact accounts, because their passwords would lie next to it. Restore is one script."], ["Links and AI apps", "Public links have a port of their own that lets nothing else through. Claude Code, Codex or Cursor come in with their own token."]] },
      { h: "You", you: true, list: [["Keep the machine alive", "Disk space, system updates, a restart now and then."], ["Update Based", "When it suits you. The server never does it on its own."], ["Copy the backups away", "A backup on the same disk doesn't survive the disk."], ["Try a restore", "Once, before you need it."]] })),
  faq: [["Can I use Based without a server?", "Yes, on one Mac. Pages, databases and mail run on the Mac itself. You need the server for a second device, for the web app and for everything that should go on while the Mac is off."], ["Is it hard to set up?", "You need to be comfortable with a terminal. If you have run a Docker container before, you know what to do."], ["What happens if my server is down?", "Every device keeps working with its own copy and syncs later."], ["Can several people use one server?", "Yes. The owner invites them with a code, and each person signs in with their own account. Members see only what is shared with them. Admins work in the whole workspace, mail and agents included."]],
  next: [["/docs/", "Docs", "Install, connect, back up."], ["/security/", "Security", "What the server can see."], ["/guides/self-hosted-notion-alternatives/", "Self-hosted Notion alternatives", "Six of them, compared fairly."]],
};
const security = {
  path: "/security/", name: "Security", crumbs: R, date: "2026-12-25",
  title: "Security and privacy: what leaves your server",
  description: "Where Based stores your data, which connections leave your server, what agents may do on their own, and what is not encrypted. In plain words.",
  body: open("What leaves your server, and what doesn't.", "Based sends me nothing. Your devices talk to your server, and your server talks to the accounts you connect. This page also says what isn't protected.") +
    sec("Every connection", "", table(["Goes to", "When", "What"], [
      ["Your model provider", "An agent or the chat uses a cloud model", "The text of the request, with the pages, mails and tasks it needs"], ["Your mail provider", "You add an account", "IMAP and SMTP, directly"], ["Your calendar provider", "You add an account", "CalDAV, directly"],
      ["GitHub", "You connect a repository", "Issues, pull requests, comments you confirm"], ["Other tools", "You connect them and give an agent the right", "What the tool asks for"], ["Me", "Never", "No statistics, no crash reports. A problem report is a file you send yourself."]], { cmp: true }), { cls: "flush" }) +
    desk("What agents may do", "The last list has no switch. A yes counts once, for exactly that step.", lanes([
      { h: "Runs by itself", p: "Inside the areas you opened for this agent.", list: ["Read pages, tasks and mail", "Search the workspace", "Write a draft"] },
      { h: "You set it, per agent", p: "A mode, and rules for the exceptions.", list: ["Change pages, tasks and databases", "Use a tool you connected", "Search the web"] },
      { h: "Always asks", p: "Whatever the settings say.", you: true, list: ["Send a mail or an invitation", "Comment or close something on GitHub", "Control the browser or the computer", "Delete for good"] }]) + `<p class="cap">Every run keeps its steps, text by an agent is marked, and changes can be taken back. Page history has no end date. The server also logs who signed in, shared something or answered an agent, and you can export that log.</p>`) +
    sec("What isn't protected", "You should know this before you move in.", gaps([
      ["No end-to-end encryption", "Your server can read the workspace, because mail, search and agents run there.", `Put it on a machine only you can open. If nobody may be able to read it, not even your server, take <a href="/compare/anytype/">Anytype</a>.`],
      ["Live data isn't encrypted by Based", "Whoever has the disk has the data.", "Use an encrypted disk. Give the backup a key and it is encrypted with age."],
      ["The token is a key", "Anyone who has the main token can read and change everything.", "Make an account, sign in with that, and turn the token off from outside."],
      ["The second factor is up to each person", "Everyone can turn on a six-digit code for their own account, but you can't require it from all of them. The main token and paired devices never ask for one.", "Turn yours on and switch the token off from outside. Or keep the server inside Tailscale, then the sign-in page isn't on the internet."],
      ["No audit", "Nobody has reviewed the code from outside yet.", `It is public. <a href="${GITHUB}">Read it</a>, or ask somebody you trust to.`]], ["The gap", "What you can do"])) +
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
    sec("Made for models that make mistakes", "What Based says when something is off. The answers are shortened.", typed([
      ["update_row  Status: \"Dunn\"", `<p>"Dunn" isn't a status of "Status". Options: Not started, In progress, Done</p>`],
      ["update_row  …  dry_run: true", "<p>Nothing was changed. The call would change 1 record. Run the same call without dry_run to do it.</p>"],
      ["mail_send  to: priya@harbour.example", "<p>Asked the user in Based's inbox. The request waits there until they answer. Nothing was changed yet.</p>"],
      ["undo_last", "<p>Undid update_row (1 record restored).</p>"]], ["Claude calls", "Based answers"], { cls: "code" }) + `<p class="cap">Rows go in together or not at all: if one of forty is wrong, nothing is written. What a client writes carries its name.</p>`) +
    sec("Around 70 tools, 19 in the list", "A client loads the whole tool list into every conversation. Based shows the 17 most used and two that find and run the rest.", lines([["Pages", "Search, read, create, edit, move, comment, restore"], ["Databases", "Schema, query, add and change rows, views"], ["Tasks and projects", "Create, assign, change status, plans with dependencies"], ["Mail and calendar", "Search, read, draft, find free time. Sending asks you."], ["Memory", "Read and write what your agents should remember"]])) +
    sec("The other direction", "Add any MCP server by address and choose which agents may use its tools.", tiles([["In the list", `Pick one and sign in. <a href="/integrations/">All integrations</a>`, ["GitHub", "Notion", "Linear", "Sentry", "Stripe", "Airtable", "Canva", "Vercel", "Supabase"].map((t) => chip(t)).join("")], ["Your own", "An address, plus a sign-in or a header if it needs one.", `<code class="ch">https://tools.example.com/mcp</code>`]])),
  faq: [["Do I need a server for MCP?", "Not on one Mac. The client can start \"based mcp\" and talk to the app on the same machine."], ["Is there a read-only token?", "Not yet. A token can do what the workspace tools can do. Sending and deleting still ask."], ["Which transports are supported?", "stdio and Streamable HTTP. Over HTTP a client signs in with its own token, and the Claude app signs in with your Based account through OAuth."]],
  next: [["/agents/", "Agents", "The ones that live inside Based."], ["/docs/connect/", "Connect your devices", "Token, address, clients."], ["/integrations/", "Integrations", "Everything you can connect."]],
};

/* ---------- Keyboard ---------- */
/** One key, and what it means in the areas that know it. */
const SAME = [
  ["Something new", "A task, a mail, an event, a person, a file. N is the big button of the area you are in.", ["N"]],
  ["Done with it", "Completes a task, archives a mail, puts a person in the archive.", ["E"]],
  ["Give it away", "To a person, an agent or a squad. Works on tasks, mail and people.", ["A"]],
  ["Take several", "One, up to here, all of them. Then E or ⌫ goes for the lot.", ["X", "⇧X", "⌘A"]],
  ["Answer an agent", "Allow, always allow, deny. The oldest request on the screen comes first.", ["Y", "⇧Y", "D"]],
  ["Take it back", "Undoes the last thing you did, even if you have moved on to another area.", ["⌘Z"]],
];
const keyboard = {
  path: "/keyboard/", name: "Keyboard", crumbs: R, date: "2026-12-25",
  title: "Keyboard shortcuts for tasks, mail, calendar and agents",
  description: "Every keyboard shortcut in Based on one page: search, tasks, mail, calendar and agent approvals. Try them on the interactive keyboard, then filter.",
  body: open(`Keep your hands ${under("where they are")}.`, "The way to the mouse is short, and you take it all day. Based has keyboard shortcuts for tasks, mail, calendar and agent approvals. Hold ⌘ in the app and every button shows its key, so you learn them while you work.") +
    `<section class="band flush"><div class="wrap" data-keyboard><script type="application/json">${JSON.stringify(Object.fromEntries(Object.entries(MAP).map(([a, m]) => [a, Object.fromEntries(Object.entries(m).map(([k, [says]]) => [k, says]))])))}</script><fieldset class="opts"><legend class="opts-l">Area</legend>${Object.keys(MAP).map((a, i) => `<label class="opt"><input type="radio" name="area" value="${a}"${i ? "" : " checked"}>${a}</label>`).join("")}</fieldset><div class="scene"><div class="kb">${ROWS.map((r) => `<div class="kb-r">${[...r].map((k) => `<button type="button" class="key" data-key="${k}"${k in MAP.Everywhere ? " data-on" : ""}${k === "⌫" ? ' aria-label="Backspace"' : ""}>${k.toUpperCase()}</button>`).join("")}</div>`).join("")}</div><p class="kb-s" data-key-says aria-live="polite">Everywhere: press a key or point at one.</p></div></div></section>` +
    sec("Learn a key once.", "It does the same thing wherever you are, so there is one list to remember and not one per area.", tiles(SAME.map(([h, p, k]) => [h, p, keys(k)]), "caps")) +
    `<section class="band"><div class="wrap" data-filter><div class="head"><h2>The whole list</h2><p><label class="sr" for="key-q">Filter shortcuts</label><input type="search" id="key-q" placeholder="Filter, for example calendar"></p></div><div class="keys">${KEYS.map(([h, l]) => `<section data-group><h3>${h}</h3>${l.map(([n, k]) => `<p data-row>${n}<span class="sr"> ${h} </span><span>${kbd(k)}</span></p>`).join("")}</section>`).join("")}</div><p data-none hidden>No shortcut with that name.</p></div></section>`,
  faq: [["Do the shortcuts work on Windows and Linux?", "In the web app, yes. Use Ctrl where this page shows ⌘."], ["Can I change them?", "Not yet."]],
  next: [["/mail/", "Mail", "Try J, K and E in the demo."], ["/calendar/", "Calendar", "The sentence field."], ["/tasks/", "Tasks", "Move cards with the arrow keys."]],
};

/* ---------- Import ---------- */
export const SOURCES = [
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
    `<section class="band flush"><div class="wrap" data-choice><h2 class="sr">Pick the app you come from</h2><fieldset class="opts"><legend class="opts-l">I come from</legend>${SOURCES.map(([n], i) => `<label class="opt"><input type="radio" name="source" value="${slug(n)}"${i ? "" : " checked"}>${n}</label>`).join("")}</fieldset>${SOURCES.map(([n, how, what], i) => `<div data-panel="${slug(n)}"${i ? " hidden" : ""}>${facing({ h: `Out of ${n}`, inner: `<p>${how}</p>` }, { h: "Into Based", inner: `<p>${what}</p>` })}</div>`).join("")}</div></section>` +
    sec("Everything at a glance", "", table(["From", "File", "Becomes"], SOURCES, { cmp: true })) +
    desk("What stays behind", "Every move loses a box. These are the ones I know of.", gaps([
      ["OneNote and Apple Pages", "Their files can't be read.", "Export to Word or HTML first."],
      ["Discussions", "The text of a comment comes over where the export has it, the thread around it doesn't.", "Copy the ones that still matter into the page."],
      ["Automations and buttons", "The column stays, the action doesn't.", "Set up a routine for the ones you miss."],
      ["Rights and people", "They belong to accounts in the old app.", "Assign people again after the import."]], ["Lost on the way", "What you do about it"])),
  faq: [["Does the import change my old app?", "No. It reads files or the API. Nothing is written back."], ["How large may it be?", "A test with 20,000 simulated Notion pages needed about 4 minutes for the structure over the API. Your export will differ, because real pages have files."], ["Can I leave again?", "Yes. Export as Markdown with normal file names, CSV per database, or a lossless archive."]],
  next: [["/leaving-notion/", "Leaving Notion", "The most common move, in detail."], ["/compare/obsidian/", "Based and Obsidian", "Before you move a vault."], ["/databases/", "Databases", "What you can do with the rows."]],
};
const leaving = {
  path: "/leaving-notion/", name: "Leaving Notion", crumbs: R, date: "2026-12-26", article: true,
  title: "How to migrate from Notion to your own server",
  description: "Migrate from Notion step by step: export or API, what comes over, what needs a second look, and how to keep both in step while you try it.",
  body: open(`Leaving Notion, ${under("step by step")}.`, "Years of pages keep you where you are, and one wrong click could cost them. So try the move without burning anything: Notion stays as it is, and you can import again as often as you like until you are sure.") +
    sec("The move", "Three steps are yours, two are done for you.", relay([
      ["You", "Export", "Settings, Export all workspace content, format HTML, with subpages. Notion mails you a link to a ZIP, which can take up to 30 hours. Download it within 7 days, then the link is dead."],
      ["You", "Connect the API", "Optional. Create an integration and share your pages with it. It brings views, formulas and pages the ZIP forgot."],
      ["Based", "Unpacks", "The structure is there after a few minutes and you can work. Pages you open come first."],
      ["Based", "Reports", "It names every page and column that needs a look. Copy the list for later."],
      ["You", "Update, then switch", "\"Update from Notion\" brings what changed since. What you changed in Based wins."]]), { cls: "flush" }) +
    sec("What comes over", "From the tests in the repository, with a sample workspace that uses every property type.", matrix(["In Notion", "In Based", "Check"], [
      ["Pages and subpages", `${pen("yes")}Pages in the same tree`, "The order of the top pages"], ["Databases and views", `${pen("yes")}Databases with their views`, "Filters of linked views"], ["Select, status, dates, numbers", `${pen("yes")}The same, with colours and groups`, "Time zones written into single cells are dropped"],
      ["Relations and rollups", `${pen("yes")}The same, in both directions`, "A relation to a page you didn't share stays open"], ["Files and images", `${pen("yes")}Downloaded to your server`, "Links to outside files stay links"], ["Formulas", `${pen("half")}Most as formulas, the rest as values`, "The report lists the ones that became values"],
      ["People", `${pen("half")}Names`, "Assign them again"], ["Synced blocks", `${pen("half")}The text`, "They are no longer connected"], ["Comments and templates", `${pen("no")}Not as such`, "Save important discussions, create templates again"], ["Buttons and automations", `${pen("no")}Not as such`, "Set up a routine where you need one"]], { plain: true })) +
    sec("What Notion leaves out of the export", `So you don't look for it in Based. From <a href="https://www.notion.com/help/export-your-content" rel="noopener">Notion's own help page</a>, checked on 26 December 2026.`, lines([
      ["Other people's private pages", "By default the export of a whole workspace doesn't contain them. Everyone exports their own."],
      ["More than one view", "A database is exported with its current view or its default view. The others come over through the API."],
      ["Forms", "Form views can't be exported. The answers are rows, so they are there."],
      ["A way back in", "Notion can't rebuild a workspace from its own export at the press of a button."]])) +
    split("Afterwards it looks familiar.", ["Same tree, same tables, same slash menu. ⌘K finds pages, and your databases open with the views you built.", "What is new sits next to it: mail, calendar and agents that can work with your old notes."], shot("database", "Imported database as a table in Based", { crop: true }), { link: ["/compare/notion/", "Based and Notion compared"] }) +
    side("Before you cancel Notion", "Give it two weeks and this list. Cancelling can wait, a lost page can't.", sheet({ h: "my list", you: true, list: [["Keep the ZIP", "Store the original export somewhere safe. It is the proof if something is missing."], ["Compare three databases", "Take the ones with the most formulas and look at sums and dates."], ["Work in both for two weeks", "Then update a last time and stop writing in Notion."]], sign: true })),
  faq: [["How long does it take?", "Notion says an export can take up to 30 hours. The import takes minutes for the structure. The content follows in the background."], ["Can I go back to Notion?", "Yes. Export from Based as Markdown and CSV and import that in Notion. Relations and views are lost on that way."], ["Does Based delete anything in Notion?", "No. It only reads."], ["Is a second import a mess of duplicates?", "No. Pages keep their Notion ID, so the second import updates the first."]],
  next: [["/compare/notion/", "Based and Notion", "What you gain and what you give up."], ["/import/", "Other sources", "Obsidian, Evernote and more."], ["/beta/", "Private beta", "Not open yet. Get on the list."]],
};

/* ---------- About ---------- */
const beta = {
  path: "/beta/", name: "Private beta", date: "2026-12-25", end: false,
  title: "Join the waitlist for the private beta of Based",
  description: "The private beta of Based isn't open yet. Join the waitlist: you get a confirmation now and a mail when it opens for you. Free, unsubscribe any time.",
  body: `<div class="desk desk-h"><div class="wrap page-h"><h1>Join the waitlist.</h1><div><p class="lead">The beta isn't open yet, so there is nothing to download. You get a mail that confirms your place now, and another one when it opens for you.</p>${join({ id: "waitlist" })}</div></div></div>` +
    sec("Is it for you?", "", `<div class="verdict"><div data-yes><h3>A good fit</h3><ul><li>You have a Mac with macOS 13 or later, or you use the web app</li><li>You can run a Docker container, or want to learn it</li><li>You write to me when something breaks</li></ul></div><div><h3>Better wait</h3><ul><li>You need an app for Windows, Android or the App Store today</li><li>Your team depends on it from day one</li><li>You can't keep a second copy of your data</li></ul></div></div>`, { cls: "flush" }) +
    sec("How far it is", "Nobody on the list gets an app yet. This is where each part stands.", status(STATUS)) +
    desk("The deal", "", facing(
      { h: "You", you: true, list: [["Tell me what breaks", "Help, Report a Problem in the app makes a file. It contains no text from your pages unless you tick the box."], ["Keep your old app for now", "Work with the beta, and keep a copy of what you can't lose."], ["Be blunt", "\"I don't get this screen\" helps more than a feature list."]] },
      { h: "Me", list: [["Small groups", "So I can fix what you find before the next group comes."], ["No bill", "The beta is free, and so is the app afterwards."], ["An open door", "You can take everything out at any time, as Markdown, CSV or a full archive."]] })),
  faq: [["When does the beta open?", "There is no date yet. I will invite people in small groups, and everybody on the list gets a mail when it is their turn."], ["I got no confirmation. What now?", `It usually arrives within a few minutes. Look in the spam folder, then write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a>.`], ["What does it cost?", "Nothing."], ["What do you do with my address?", `I confirm your place and write when the beta opens for you, and that is all. Details are in the <a href="/privacy/">privacy policy</a>.`]],
};
const inspirations = {
  path: "/inspirations/", name: "Inspirations", crumbs: R, date: D,
  title: "Inspirations: the products Based learned from",
  description: "Notion, Macro, Linear, Things, Multica, Plane, AppFlowy, Anytype, Obsidian, Superhuman and BusyCal: what Based learned from each, by name.",
  body: open(`${under("Almost")} nothing here was my idea.`, "Based learned from Notion, Macro, Linear, Multica and others. Their good ideas come together in one place, and I would rather name them than pretend.") +
    sec("What came from where", "", `<ul class="big-list">${[...TOOK, ["Orca", "How to follow up on a run, leave a note on the result and see what is new.", "https://github.com/stablyai/orca"], ["Apple Mail", "A mail is a page you read, with as little around it as possible."], ["Odysseus", "Chat with sources, projects and models you can swap.", "https://github.com/odysseus-dev/odysseus"]].map(([n, t, h]) => `<li><strong>${n}</strong><p>${t}</p>${h ? `<a href="${h}">${h.startsWith("/") ? "Compare" : "GitHub"}</a>` : ""}</li>`).join("")}</ul>`, { cls: "flush" }) +
    sec("Ideas and code are different things.", `Ideas are free to learn from. Where Based uses code from another project, the licence allows it and the source says where it came from. Based itself is under the <a href="${GITHUB}">AGPL-3.0</a>.`, `<p class="cap" style="margin:0">The names belong to their owners. None of these projects is affiliated with Based or has approved this page.</p>`),
  next: [["/compare/", "Comparisons", "Based next to thirteen apps."], ["/manifesto/", "Manifesto", "What I care about."], ["/roadmap/", "Roadmap", "What comes next."]],
};
const roadmap = {
  path: "/roadmap/", name: "Roadmap", crumbs: R, date: "2026-12-25",
  title: "Roadmap: what works today and what comes next",
  description: "What Based can do today, what is in testing and what is planned: iPhone, company login, automations, Windows. Updated December 2026.",
  body: open("What works, and what comes next.", "No dates, because I would get them wrong. The order is honest: things further up come first.", { btns: [[`${GITHUB}/issues`, "Suggest something", true]] }) +
    `<section class="band desk on"><div class="wrap"><h2 class="sr">The board</h2>${lanes([
      { s: "done", h: "Works today", list: [["Pages and databases", "Block editor, ten views, relations, formulas, history"], ["Tasks and projects", "Board, Gantt, milestones, GitHub issues"], ["Mail and calendar", "IMAP, Google, iCloud, CalDAV"], ["Agents", "Runs on the server, approvals, squads, plans, routines"], ["Import", "Notion and 14 other sources"], ["MCP", "Both directions"], ["Mac app, web app, server", "Docker, backups, sharing"]] },
      { s: "working", h: "In testing", list: [["Accounts for several people", "Owner, admins and members, each with their own sign-in"], ["Company login", "OpenID Connect, tried with a test provider so far"], ["iPhone app", "Internal test"], ["Apple Watch app", "Together with the iPhone app"], ["Editing the same line together", "A switch in the settings"], ["Computer sound in calls", "Works in tests, needs more real calls"]] },
      { s: "open", h: "Planned", list: [["Support and licences for companies", "Prices will stand on the pricing page"], ["Public TestFlight", "After the Mac beta is stable"], ["Database automations", "When a field changes, do something"], ["Read-only tokens for AI apps", "So a client can look but not write"], ["Apps for Windows, Linux and Android", "The web app works there today"]] }])}</div></section>`,
  next: [["/beta/", "Private beta", "Not open yet. Get on the list."], ["/pricing/", "Pricing", "Free for everyone. Companies pay for help."], ["/manifesto/", "Manifesto", "Why I build this."]],
};
const manifesto = {
  path: "/manifesto/", name: "Manifesto", crumbs: R, date: D, article: true,
  title: "The Based manifesto: rebuilding knowledge work",
  description: "Five principles behind Based: your data is yours, safety isn't a pricing tier, agents sign their work, your AI and your keys, built in the open.",
  body: open("We are rebuilding knowledge work.", "Starting with what Notion got right. Notes, docs and databases belong together. They also belong on your own devices, open and fast, and ready for agents that work for you without working behind your back.", { btns: [] }) +
    sec("Principles", "Words are cheap, so next to each principle stands a place where you can check it.", gaps([
      ["You own your data. Full stop.", "Your workspace lives on your devices and opens instantly, even on a plane. Nothing gets deleted behind your back. Your data survives any company, including ours.", `Switch off the internet and open any page. Then see <a href="/security/">what leaves your server</a>.`],
      ["Safety is not a pricing tier.", "Version history, offline access and backups are basic rights for your own writing. Nobody should pay extra to undo a mistake from last month.", `There is one plan and everything is in it. <a href="/pricing/">Pricing</a>`],
      ["Agents sign their work.", "AI is welcome here, on your terms. It works on a leash you choose, and what it writes is marked with where it came from.", `Open a run and read its steps. <a href="/agents/">Try it with sample data</a>`],
      ["Your AI, your keys.", "You already pay for a model. Based connects to it instead of selling you a second one, and never hides which model did what.", `Subscriptions, API keys and local models are <a href="/integrations/">in the list</a>.`],
      ["Built in Europe, in the open.", "Made in Vienna, licensed under the AGPL, with the code in public.", `<a href="${GITHUB}">Read the code</a>, or tell me what is wrong with it.`]], ["The principle", "Check it"]), { cls: "flush" }) +
    sec("One human. A night shift.", "Based is built by Elija in Vienna, together with the same kind of agents Based gives you.", shifts(
      ["During the day", ["An agent plans with me and writes specs and decisions into the backlog.", "I look at every screen on my Mac. If an agent workflow is annoying, I notice first."]],
      ["At night", ["Agents pick up what is marked as ready.", "They write the code and run the tests."]])),
  next: [["/inspirations/", "Inspirations", "The products behind the ideas."], ["/roadmap/", "Roadmap", "Where it stands."], ["/security/", "Security", "The first principle in practice."]],
};
const ALL = [
  ["What is Based Notes?", `Based Notes, Based for short, is one open source app for tasks, mail, calendar, notes, databases, files and contacts, with AI agents that work in it. It runs on your own server and your own devices. The <a href="/workspace/">overview</a> shows all parts.`],
  ["Which devices are supported?", `Mac with macOS 13 or later and the web app in any current browser. iPhone and Apple Watch are in internal testing.`],
  ["Can I import from Notion?", `Yes, with databases, relations, views and most formulas. <a href="/leaving-notion/">Leaving Notion</a> has the steps and the limits.`],
  ["Is Based open source?", `Yes, under the GNU AGPL v3. The code is on <a href="${GITHUB}">GitHub</a>.`],
  ["Is it free?", `Yes, for everyone and with every feature, during the beta and after it. Companies can pay for support and for a licence of their own. Those prices are coming soon, see <a href="/pricing/">Pricing</a>. There is no limit for notes or devices.`],
  ["Is there a hosted version?", PRICE.hosted],
  ["How is Based funded?", `By donations today, and later by companies that pay for support or a licence. There are no investors and no ads. You can <a href="${SPONSORS}">sponsor Based on GitHub</a> from $3 a month or once, and sponsors get nothing extra.`],
  ["How do I join the beta?", `It isn't open yet. Put your address on the <a href="/beta/">waitlist</a>: you get a confirmation right away and another mail when it opens for you.`],
  ["How do I report a problem?", `In the app with Help, Report a Problem, or by mail to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a>. Reports contain no page text unless you tick the box.`],
  ["Where is my data stored?", `On your devices and on your own server. Nothing is stored with me. <a href="/security/">Security</a> lists every connection.`],
  ["Do I need a server?", "For one Mac, no. Pages, databases and mail run on the Mac itself. For a second device, the web app, and mail and agents that go on while the Mac is off, yes."],
  ["Is it end-to-end encrypted?", `No. Your own server can read the workspace, because mail, search and agents run there. Backups can be encrypted.`],
  ["Can I use it with a team?", "A small one, with limits. You invite people with a code, and everyone signs in with their own account. Members see only what you share with them, and they have no mail and no agents of their own. Admins work in the whole workspace and can read its mail."],
  ["Do I need AI?", `No. The AI features are off until you switch them on, on each device. Mail, calendar, tasks, notes and databases work without a model. <a href="/guides/notes-without-ai/">Notes apps without AI</a> compares the switch with other apps.`],
  ["Which AI models work?", "For yourself, Claude and ChatGPT subscriptions. Also API keys from eight providers and local models through Ollama, which is what a team needs."],
  ["Can agents do something I don't want?", `Sending always asks. Deleting for good asks too, unless you write a rule that allows it. An agent you let work freely can move pages to the trash, where you get them back. You also choose which tools each agent has. <a href="/agents/">More on agents</a>`],
];
/** Headline, first and last question of a group in ALL. */
const GROUPS = [["The app", 0, 4], ["Price and beta", 4, 9], ["Data and server", 9, 13], ["AI and agents", 13, 16]];
const questions = {
  path: "/faq/", name: "Questions", crumbs: undefined, date: "2026-12-28", faq: ALL,
  title: "Questions about Based: price, data, AI and import",
  description: "Short answers about Based: what it costs, where your data is stored, whether you need a server or AI, how the Notion import works and who builds it.",
  body: open("Questions.", `Short answers. If yours is missing, write to <a href="mailto:hello@basednotes.app">hello@basednotes.app</a>.`, { btns: [] }) + GROUPS.map(([h, from, to], i) => faq(ALL.slice(from, to), { h, first: !i })).join("") + sec("The facts", "One sentence each, to look up or to quote.", lines(FACTS), { id: "facts" }),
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
const clean = (h) => h.replaceAll("<pre>", '<pre tabindex="0">').replaceAll(" → ", ", then ").replaceAll(" · ", ", ").replaceAll('href="/faq"', 'href="/faq/"').replaceAll('href="/privacy"', 'href="/privacy/"').replaceAll('href="/imprint"', 'href="/imprint/"').replaceAll("/#waitlist", "/beta/").replace('class="btn" id="dl-button"', 'class="btn big primary" id="dl-button"');
const docs = DOCS.map(([f, p, name, title, description], i) => ({
  path: p, name, crumbs: i ? [["/docs/", "Docs"]] : undefined, date: p === "/docs/" || p === "/docs/agents/" ? "2026-12-26" : D, article: true, title, description, end: false,
  body: `<div class="wrap doc-grid"><nav class="side-n" aria-label="Docs">${DOCS.map(([, h, n]) => `<a href="${h}"${h === p ? ' aria-current="page"' : ""}>${n}</a>`).join("")}</nav><article class="prose">${clean(read(`docs/${f}.html`))}</article></div>`,
}));
const legal = [
  { path: "/imprint/", name: "Imprint", date: "2026-12-25", end: false, title: "Imprint and media disclosure for basednotes.app", description: "Who is behind Based: media owner, contact and the disclosure required by Austrian media law, plus licence, links and trademark notes.", body: prose(clean(read("legal/imprint.html"))) },
  { path: "/privacy/", name: "Privacy", date: "2026-12-28", end: false, title: "Privacy policy for basednotes.app and the Based Notes app", description: "How basednotes.app handles your data: no cookies, no ads, no scripts from other companies. Waitlist addresses stay on our own server in Germany.", body: prose(clean(read("legal/privacy.html"))) },
  { path: "/download/", name: "Download", date: "2026-12-25", end: false, index: false, title: "Download the Based beta for Mac with your invitation", description: "There is no public download of Based yet. The beta opens later, for people on the waitlist, with a personal link.", body: prose(clean(read("info/download.html"))) },
  { path: "/404.html", name: "Not found", date: D, end: false, index: false, title: "This page doesn't exist, but these ones on Based do", description: "The address doesn't lead anywhere on basednotes.app. Go back to the home page, look at the product overview, or read the docs for your own server.", body: open(`This page was ${strike("crossed out")}.`, "The address is wrong or the page moved.", { btns: [["/", "Home", true], ["/workspace/", "Overview"], ["/docs/", "Docs"]] }) },
];
export const more = [pricing, hosting, security, mcp, keyboard, imports, leaving, beta, inspirations, roadmap, manifesto, questions, ...docs, ...legal];
