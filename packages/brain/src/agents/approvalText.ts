// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Werkzeugnamen, die mit einem Verb beginnen, lesen sich als Satz („trash_page“ → „trash page“). */
const VERBS = new Set(["add", "append", "archive", "assign", "ask", "cancel", "capture", "create", "delegate", "delete", "duplicate", "edit", "empty", "find", "get", "list", "load", "merge", "move", "notify", "open", "prepare", "query", "read", "rename", "replace", "resolve", "restore", "run", "save", "search", "send", "set", "settle", "start", "trash", "undo", "update", "write"]);

/** Kennung der einen Freigabe, in der ein Lauf am Ende seine Merksätze vorlegt (22.12.2026). */
export const MEMORIES_CALL = "memories:";

/** Die Sätze eines `remember`-Aufrufs: ein einzelner (`fact`) oder gesammelte (`facts`). Sonst nichts. */
export function memoryFacts(args: unknown): string[] {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return [];
  const o = args as { fact?: unknown; facts?: unknown };
  const list = Array.isArray(o.facts) ? o.facts : typeof o.fact === "string" ? [o] : [];
  return list.map((f) => (typeof f === "string" ? f : f !== null && typeof f === "object" && typeof (f as { fact?: unknown }).fact === "string" ? (f as { fact: string }).fact : ""))
    .map((f) => f.trim()).filter(Boolean);
}

/** Die Werkzeuge von Based als Satzteil. Was hier fehlt (Werkzeuge anderer Server), liest sich aus dem
 * Namen. Die Schlüssel stehen in Wörtern, nicht als Werkzeugnamen: der Eingang läuft auch auf beta, und dort darf im Paket
 * kein Werkzeug der Agenten stehen (beta-build.spec). */
const PHRASES: Record<string, string> = {
  "create page": "create a page", "update page": "change a page", "append markdown": "add text to a page", "edit blocks": "edit a page",
  "replace page content": "replace the text of a page", "find replace": "find and replace text", "move page": "move a page", "duplicate page": "duplicate a page",
  "trash page": "move a page to the Trash", "restore page": "restore a page", "restore version": "restore an older version of a page",
  "delete forever": "delete a page forever", "empty trash": "empty the Trash", "set favorite": "change Favorites",
  "create database": "create a database", "update database": "change a database", "add row": "add a row", "add rows": "add rows", "update row": "change a row", "update rows": "change rows",
  "create view": "create a view", "update view": "change a view", "delete view": "delete a view",
  "create project": "create a project", "update project": "change a project", "update project status": "post a project update",
  "trash project": "delete a project with its page and stop its runs", "restore project": "restore a project",
  "create teamspace": "create a teamspace", "update teamspace": "change a teamspace", "delete teamspace": "delete a teamspace", "update workspace": "change the workspace settings",
  "create schedule": "create a routine", "update schedule": "change a routine", "create plan": "create a plan", "update plan": "change a plan", "start plan": "start a plan", "cancel plan": "cancel a plan",
  "assign task": "assign a task", "delegate task": "hand on a task", "create issue": "create an issue", "save skill": "save a skill", "update meeting": "change a meeting",
  "browser open": "open a site in a temporary browser", "browser click": "click a control in the temporary browser",
  "browser fill": "enter text in the temporary browser", "browser select": "select an option in the temporary browser",
  "browser snapshot": "read the temporary browser page", "browser close": "close the temporary browser",
  "browser send": "send something from a web page", "browser handoff": "hand you its browser", "browser go": "open a web page", "browser type": "type into a web page",
  "send mail": "send an email", "mail send": "send an email", "mail draft": "draft an email", "calendar create": "create an event", "calendar create event": "create an event", "calendar update event": "change an event", "calendar delete event": "delete an event", "calendar invite": "send calendar invitations",
  "workspace calendar create event": "create an event", "workspace calendar update event": "change an event", "workspace calendar delete event": "delete an event",
  "drive add file": "add a file", "drive create folder": "create a folder", "drive move": "move a file", "drive rename": "rename a file", "drive trash": "move a file to the Trash", "drive restore": "restore a file", "drive delete forever": "delete a file forever",
  "cloud drive create text": "create a file in a connected drive", "cloud drive edit text": "change a file in a connected drive",
  "crm save": "save a contact", "crm merge": "merge contacts", "crm link": "link a contact", "crm deal": "change a deal", "undo last": "undo the last change",
};

/** Was ein Agent darf, wenn man zustimmt. Eine Formulierung für Home, Eingang, Tasks, Agents und Runs. `page`: welche
 * Seite gemeint ist („“Budget”“, „3 pages“), sonst bleibt es bei „a page“ (25.12.2026). */
export function approvalText(tool: string, args?: unknown, page?: string): string {
  if (tool === "remember") {
    const n = memoryFacts(args).length;
    return n > 1 ? `Wants to save ${n} memories` : "Wants to save a memory";
  }
  const words = tool.replace(/_+/g, " ").trim();
  if (words === "local app control") {
    const action = (args as { action?: unknown } | undefined)?.action;
    if (action === "inspect") return "Wants to read the approved button names in the front window";
    if (action === "press") return "Wants to press a button once in the front window";
  }
  if (words === "manage commitment") {
    const input = args as { op?: unknown; choice?: unknown; day?: unknown; due?: unknown; sent?: unknown } | undefined;
    if (input?.op === "resolve") {
      if (input.choice === "accept") return "Wants to move the task to the proposed deadline" +
        (typeof input.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? " " + input.day : "");
      if (input.choice === "keep") return "Wants to keep the current deadline";
      if (input.choice === "separate") return "Wants to keep the two commitments separate";
      if (input.choice === "later") return "Wants to ask about the deadline again tomorrow";
    }
    if (input?.op === "confirm_sent") {
      const sent = typeof input.sent === "string" ? Date.parse(input.sent) : NaN;
      const due = typeof input.due === "string" ? Date.parse(input.due) : NaN;
      return "Wants to record that you sent the message" + (Number.isFinite(sent) ? " at " + new Date(sent).toLocaleString() : "") +
        " and schedule the next follow-up" + (Number.isFinite(due) ? " for " + new Date(due).toLocaleString() : "");
    }
    if (input?.op === "follow" || input?.op === "snooze") {
      const at = typeof input.due === "string" ? Date.parse(input.due) : NaN;
      const verb = input.op === "follow" ? "schedule a follow-up" : "postpone the follow-up";
      return "Wants to " + verb + (Number.isFinite(at) ? (input.op === "follow" ? " for " : " until ") + new Date(at).toLocaleString() : "");
    }
    if (input?.op === "discard") return "Wants to discard the draft and keep the reminder";
    if (input?.op === "edit") return "Wants to save your draft without sending it";
    if (input?.op === "details") return "Wants to change the details of the follow-up";
    if (input?.op === "not_reply") return "Wants to note that these messages are not the reply";
    if (input?.op === "pause") return "Wants to pause the follow-up";
    if (input?.op === "undo") return "Wants to undo the last deadline decision";
    if (input?.op === "answered") return "Wants to mark the follow-up as answered";
    if (input?.op === "done") return "Wants to end the follow-up";
    return "Wants to change a deadline or follow-up";
  }
  if (Object.hasOwn(PHRASES, words)) return `Wants to ${page ? PHRASES[words]!.replace(/\ba page\b/, () => page) : PHRASES[words]!}`;
  return VERBS.has(words.split(" ")[0]!) ? `Wants to ${words}` : `Wants to use ${words}`;
}

/** Erlauben löscht hier endgültig: Der Knopf dafür sieht anders aus als bei allem, was sich zurückholen lässt. */
export const deletesForever = (tool: string | undefined): boolean => ["delete forever", "drive delete forever", "empty trash"].includes((tool ?? "").replace(/_+/g, " ").trim());

/** Derselbe Text als ganzer Satz über den Knöpfen: „Writer wants to create a page.“ */
export const approvalSentence = (who: string, tool: string, args?: unknown, page?: string): string => `${who} w${approvalText(tool, args, page).slice(1)}.`;
