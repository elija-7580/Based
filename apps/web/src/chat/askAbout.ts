// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was der Hauptagent zu dem sagt, was offen ist: das Wort auf seinem Reiter („Ask about this project“) und die ersten
// Fragen in einem leeren Gespräch. Aus der Kennung in viewContext.ts, ohne Titel: Der Reiter bleibt kurz und verrät nichts.
interface About { ask: string; questions: readonly string[] }

const GENERAL: About = { ask: "Ask your main agent", questions: ["What needs me today?", "What have my agents finished?"] };
/** Etwas Bestimmtes ist offen („page:…“). */
const ONE: Readonly<Record<string, About>> = {
  page: { ask: "Ask about this page", questions: ["Summarize this page", "What is still open here?"] },
  project: { ask: "Ask about this project", questions: ["What is the next step here?", "What is holding this up?"] },
  agent: { ask: "Ask about this run", questions: ["What did this run do?", "What should happen next?"] },
  call: { ask: "Ask about this meeting", questions: ["Summarize this meeting", "What did we agree on?"] },
  customer: { ask: "Ask about this contact", questions: ["What do I need to know here?", "When did we last speak?"] },
  mail: { ask: "Ask about this mail", questions: ["Summarize this mail", "Draft a reply"] },
  drive: { ask: "Ask about this file", questions: ["What is in here?"] },
};
/** Ein ganzer Bereich. */
const AREA: Readonly<Record<string, About>> = {
  tasks: { ask: "Ask about your tasks", questions: ["What should I do first?", "What is overdue?"] },
  calendar: { ask: "Ask about your calendar", questions: ["What is on this week?", "When do I have two free hours?"] },
  mail: { ask: "Ask about your mail", questions: ["What needs an answer today?", "Summarize what is unread"] },
  library: { ask: "Ask about your pages", questions: ["What did I work on last?"] },
  team: { ask: "Ask about your agents", questions: ["What have my agents finished?", "Who is working on what?"] },
  drive: { ask: "Ask about your files", questions: ["What was added last?"] },
};

export function askAbout(key: string | undefined): About {
  if (!key) return GENERAL;
  const at = key.indexOf(":"), kind = at < 0 ? key : key.slice(0, at);
  // Ordner und Anbieter in Drive sind keine einzelne Datei.
  if (at < 0 || (kind === "drive" && !key.startsWith("drive:file:"))) return AREA[kind] ?? GENERAL;
  return ONE[kind] ?? GENERAL;
}
