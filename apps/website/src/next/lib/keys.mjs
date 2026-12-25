// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The keys the website names. Every row carries the ids of the entries in the app's register
// (apps/web/src/shell/keymap.ts), and next.test.mjs compares both, so a key that changes in the app turns the test red.

/** The keyboard you can try. Area, then key: [what it does, id]. */
export const MAP = {
  Everywhere: {
    n: ["New: task, mail, event, person", "action.create"], e: ["Done, or into the archive", "action.done"], a: ["Assign to a person or an agent", "action.assign"], x: ["Select", "list.select"],
    "/": ["Search where you are. With Shift: every shortcut", "go.search"], ".": ["More actions", "action.more"], i: ["Ask Based about what is open", "action.ask"], z: ["Undo what the message at the bottom says", "action.undoHint"],
    y: ["Allow what an agent asks. With Shift: always", "approval.allow"], d: ["Deny what an agent asks", "approval.deny"], j: ["Next in a list", "list.move"], k: ["Previous in a list", "list.move"],
    g: ["Go to: then H Home, I Inbox, T Tasks, D Calendar, M Mail, A Agents", "go.home go.notifications go.tasks go.calendar go.mail go.team"], s: ["Split view: then S for the other half, C to close it", "split.other split.close"], c: ["Create anything", "go.create"], "⌫": ["Delete, or into the trash", "action.remove"],
  },
  Tasks: {
    n: ["New task", "tasks.new"], s: ["Change the status", "tasks.status"], e: ["Complete", "tasks.done"], a: ["Assign to a person, an agent or a squad", "tasks.assign"], w: ["Who works on which status", "tasks.workflow"], j: ["Next task", "tasks.move"], k: ["Previous task", "tasks.move"], x: ["Select", "tasks.select"], "/": ["Search the tasks", "tasks.search"],
    1: ["First view", "tasks.views"], 2: ["Second view", "tasks.views"], 3: ["Third view", "tasks.views"],
  },
  Mail: {
    n: ["New message", "mail.compose"], j: ["Next conversation", "list.move"], k: ["Previous conversation", "list.move"], e: ["Archive", "list.done"], r: ["Reply. With Shift: to all", "mail.reply"], f: ["Forward", "mail.reply"], a: ["Assign it as a task", "mail.assign"], t: ["New task from the conversation", "mail.task"], h: ["Remind me later", "mail.remind"],
    u: ["Read or unread", "mail.unread"], l: ["Flag", "mail.flag"], m: ["Mute the conversation", "mail.mute"], "⌫": ["Move to the trash", "mail.trash"], "/": ["Search mail", "mail.search"],
  },
  Calendar: {
    n: ["New event", "calendar.new"], q: ["Quick entry as a sentence", "calendar.quick"], d: ["Day", "calendar.views"], w: ["Week", "calendar.views"], m: ["Month", "calendar.views"], y: ["Year", "calendar.views"], l: ["List", "calendar.views"], h: ["Hide the weekend", "calendar.weekends"], t: ["Today", "calendar.today"],
    "[": ["Back", "calendar.week"], "]": ["Forward", "calendar.week"], "-": ["Fewer days", "calendar.size"], "=": ["More days", "calendar.size"], "/": ["Search these dates", "calendar.find"], "⌫": ["Delete the event", "calendar.delete"],
  },
  Agents: {
    y: ["Allow", "approval.allow"], d: ["Deny", "approval.deny"], a: ["Assign a task", "team.assign"], n: ["New squad, routine or plan", "team.new"], r: ["Retry a failed run, or run the routine now", "team.run"], p: ["Pause or resume a routine", "team.pause"], w: ["Open what the agent is working on", "team.watch"], f: ["Follow up on a finished run", "team.follow"], j: ["Next run", "list.move"], k: ["Previous run", "list.move"], "/": ["Search agents", "team.search"],
  },
  People: {
    n: ["New person, company or deal", "people.new"], e: ["Archive, or bring back", "people.archive"], a: ["Assign to an agent", "people.assign"], m: ["Write a mail", "people.mail"], t: ["Call", "people.call"], l: ["You were in touch today", "people.log"], p: ["Add to a pipeline", "people.pipeline"], i: ["Ask Based about them", "people.ask"], j: ["Next person", "people.move"], k: ["Previous person", "people.move"], "/": ["Search the list", "people.search"], "⌫": ["Delete, after a question", "people.delete"],
  },
};
export const ROWS = ["1234567890-=⌫", "qwertyuiop[]", "asdfghjkl", "zxcvbnm,./"];

/** The whole list. [what it does, keys as shown on a Mac, ids] */
export const KEYS = [
  ["Everywhere", [["Search", "⌘K", "quickFind"], ["New", "⌘N", "palette"], ["New page", "⌥⌘N", "newPage"], ["Chat", "⌘J", "chat"], ["Settings", "⌘,", "settings"], ["Show or hide the sidebar", "⌘\\", "toggleSidebar"], ["Back and forward", "⌘[ ⌘]", "back forward"], ["Light and dark", "⇧⌘L", "toggleTheme"], ["Link something", "⌥⌘L", "linkObject"], ["Share", "⌥⌘S", "share"], ["New tab, close tab", "⌘T ⌘W", "newTab closeTab"], ["Every shortcut", "⇧⌘/", "shortcuts"]]],
  ["Same in every area", [["New", "N", "action.create"], ["Done or archive", "E", "action.done"], ["Assign", "A", "action.assign"], ["Search here", "/", "go.search"], ["Rename or edit", "F2", "action.edit"], ["Delete", "⌫", "action.remove"], ["More actions", ".", "action.more"], ["Ask Based", "I", "action.ask"], ["Undo and redo", "⌘Z ⇧⌘Z", "action.undo action.redo"]]],
  ["Go to", [["Home", "G H", "go.home"], ["Inbox", "G I", "go.notifications"], ["Tasks", "G T", "go.tasks"], ["Projects", "G R", "go.projects"], ["Calendar", "G D", "go.calendar"], ["Meetings", "G E", "go.meetings"], ["Mail", "G M", "go.mail"], ["Agents", "G A", "go.team"], ["Chat", "G C", "go.chat"], ["Library", "G L", "go.library"], ["Drive", "G V", "go.drive"], ["People", "G U", "go.customers"], ["Connections", "G O", "go.connections"], ["Trash", "G X", "go.trash"]]],
  ["Requests", [["Allow", "Y", "approval.allow"], ["Always allow", "⇧Y", "approval.allow"], ["Deny", "D", "approval.deny"]]],
  ["Lists", [["Move", "J K", "list.move"], ["Open", "↵", "list.open"], ["Open beside", "⌥↵", "list.beside"], ["Select", "X", "list.select"]]],
  ["Tasks", [["Status", "S", "tasks.status"], ["Who works on which status", "W", "tasks.workflow"], ["Views", "1 … 9", "tasks.views"]]],
  ["Mail", [["Reply", "R", "mail.reply"], ["Reply to all", "⇧R", "mail.reply"], ["Forward", "F", "mail.reply"], ["New task from a mail", "T", "mail.task"], ["Remind me", "H", "mail.remind"], ["Unread", "U", "mail.unread"], ["Flag", "L", "mail.flag"], ["Mute", "M", "mail.mute"]]],
  ["Calendar", [["Quick entry", "Q", "calendar.quick"], ["Day, week, month, year", "D W M Y", "calendar.views"], ["List", "L", "calendar.views"], ["Weekend", "H", "calendar.weekends"], ["More or fewer days", "+ -", "calendar.size"], ["Today", "T", "calendar.today"], ["Duplicate", "⌘D", "calendar.duplicate"]]],
  ["Agents", [["Retry, or run now", "R", "team.run"], ["Pause a routine", "P", "team.pause"], ["Open the work", "W", "team.watch"], ["Follow up", "F", "team.follow"]]],
  ["People", [["Write a mail", "M", "people.mail"], ["Call", "T", "people.call"], ["Log contact", "L", "people.log"], ["Add to a pipeline", "P", "people.pipeline"]]],
];
