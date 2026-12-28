// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Name and price in one place. Decided on 24 December 2026: the app is called Based Notes, it is free for everyone, and
// only companies pay, for support with agreed answers and for a licence of their own. There is no hosted version. The
// amounts for companies are not set, so none stands on the site; when they are, they go in here.

/** Short name in running text, full name where somebody meets the app for the first time and where a machine reads it. */
export const NAME = { short: "Based", full: "Based Notes" };

export const PRICE = {
  line: "Free. Companies can pay for support and for their own licence, prices are coming soon.",
  app: "The app is free for everyone, with every feature. That stays so after the beta.",
  company: "Companies will pay for two things: support with agreed response times, and a licence of their own if the AGPL doesn't fit. The prices are coming soon.",
  soon: "coming soon",
  hosted: "No. Based runs on your own machines. For one Mac you don't need a server at all.",
};

/** What Based Notes is, one plain sentence each: name, verb, fact. A search engine or an AI can quote any of them on its own,
 *  so none of them says "it". They stand on /faq/ and in llms.txt. */
export const FACTS = [
  ["What", "Based Notes is an open source workspace for mail, calendar, tasks, notes, databases, files and contacts."],
  ["Who", "Based Notes is made by Elija Friedrich-Ulrich, one developer in Vienna, Austria."],
  ["Licence", "Based Notes is licensed under the GNU AGPL-3.0, and its code is public on GitHub."],
  ["Price", "Based Notes is free for everyone, with every feature. Based Notes sells no AI credits."],
  ["Status", "Based Notes is a private beta that hasn't opened yet. There is a waitlist and no public download."],
  ["Devices", "Based Notes runs on macOS 13 or later and in the browser. The iPhone and Apple Watch apps are in internal testing."],
  ["Server", "The Based Notes server runs in Docker on a machine you own. There is no hosted version."],
  ["Data", "Based Notes keeps your pages and databases on each of your devices and on your own server. Files are fetched when you open them, and mail stays on the server. The server can read the workspace, so Based Notes is not end-to-end encrypted."],
  ["Mail", "Based Notes connects to Gmail, iCloud, Fastmail and other accounts with IMAP. Microsoft 365 with modern sign-in doesn't work yet."],
  ["Agents", "Agents in Based Notes read and draft on their own. Sending a mail always needs a person's approval."],
  ["Models", "Agents in Based Notes run on your own Claude or ChatGPT subscription, on API keys or on local models through Ollama."],
  ["AI switch", "The AI features of Based Notes are off until you turn them on, on each device. Mail, calendar, tasks, notes and databases work without them."],
  ["Limits", "Based Notes has no limit for notes, databases or devices. A single file can have up to 100 MB."],
  ["Export", "Based Notes exports to Markdown, HTML, PDF, Word, CSV and a lossless archive, and export is free."],
  ["Import", "Based Notes imports pages, databases, relations, views and most formulas from Notion, and reads Obsidian vaults, Evernote notebooks and 12 other sources."],
];
