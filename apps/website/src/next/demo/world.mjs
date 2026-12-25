// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sample data for the small copy of Based on the website. Everything here is made up. The demo lives on one fixed
// day (Monday, 11 January 2027, 09:40), so the page the server sends and the page the browser draws are the same.

export const NOW = () => new Date(2027, 0, 11, 9, 40).getTime();
const DAY = 86_400_000;

/** Day offset from "today" → "Today", "Tomorrow", "Thu 14 Jan". */
export function dayLabel(offset) {
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  if (offset === -1) return "Yesterday";
  const d = new Date(NOW() + offset * DAY);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]}`;
}
export const dayOffset = (ms) => Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(NOW()).setHours(0, 0, 0, 0)) / DAY);

export function world() {
  return {
    screen: "home",
    tasksView: "list",
    dbView: "table",
    mail: "offer",
    run: "wiki",
    q: "",
    palette: null,
    toast: null, past: [],
    quick: "",
    say: "",
    tasks: [
      { id: "offer", title: "Send the offer to Harbour Café", status: "review", prio: "Urgent", due: 3, start: 0, project: "Harbour Café website", who: "Writer" },
      { id: "form", title: "Reservations form: errors", status: "progress", prio: "High", due: 2, start: -3, project: "Harbour Café website", who: "Lena" },
      { id: "talks", title: "Interview five customers", status: "progress", prio: "High", due: 8, start: -4, project: "Spring launch", who: "Mara" },
      { id: "clause", title: "Check clause 7 of the contract", status: "open", prio: "Urgent", due: 1, start: 1, project: "Studio operations", who: "Ann" },
      { id: "menu", title: "Menu page with seasonal dishes", status: "open", prio: "High", due: 9, start: 4, project: "Harbour Café website", who: "Lena", after: "form" },
      { id: "prices", title: "Price list for the shop", status: "open", prio: "Medium", due: 18, start: 14, project: "Spring launch", who: "Ann" },
      { id: "invoices", title: "Collect invoices for December", status: "done", prio: "Medium", due: -4, start: -6, project: "Studio operations", who: "Researcher" },
    ],
    runs: [
      { id: "wiki", title: "Move 14 old wiki pages to the Trash", who: "Main agent", status: "needs", wants: "wants to trash pages", detail: "14 pages nobody has opened since March. They stay in the Trash until you empty it.", steps: ["Listed 212 wiki pages", "Compared the last opened dates", "Waits for your answer"] },
      { id: "reply", title: "Reply to Priya with the final offer", who: "Writer", status: "working", wants: "wants to send a mail", mail: true, detail: "Hi Priya, the final offer is attached: menu page and reservations now, the shop later. Would Tuesday at 10:00 work for the timeline?", steps: ["Read the conversation with Priya", "Found the offer in Drive", "Looked up free time on Tuesday", "Wrote the reply"] },
      { id: "booking", title: "Compare three booking systems", who: "Researcher", status: "working", detail: "Reads the pricing pages and writes a table.", steps: ["Opened 9 pages", "Writing the comparison"] },
      { id: "brief", title: "Morning briefing", who: "Main agent", status: "done", detail: "Two things need you, three meetings, one task is due tomorrow.", steps: ["Read calendar, tasks and mail", "Wrote the briefing"] },
      { id: "domain", title: "Check the domain renewal", who: "Researcher", status: "failed", detail: "The page asked for a login.", steps: ["Opened the registrar", "Stopped at the login page"] },
    ],
    mails: [
      { id: "offer", from: "Priya Raman", addr: "priya@harbour.example", subject: "Can you send the offer by Thursday?", at: "09:22", unread: true, file: "Menu-spring.pdf", text: ["Hi Ann,", "We talked it through and would like to go ahead with the new site. Could you send me the final offer by Thursday? We need the menu page and online reservations, the shop can wait.", "Priya"] },
      { id: "contract", from: "Jonas Weber", addr: "jonas@atelier.example", subject: "Contract draft v3", at: "08:28", unread: true, file: "Contract-v3.docx", text: ["Dear Ann,", "Please find my comments on the third draft. Clause 7 still needs a second look from your side.", "Jonas"] },
      { id: "offsite", from: "Mara Lindqvist", addr: "mara@studio.example", subject: "Offsite planning", at: "07:40", text: ["Hi all,", "I booked the house by the lake, 4 to 6 March. Please tell me by Friday whether you can make it.", "Mara"] },
      { id: "notes", from: "Lena Hoffmann", addr: "lena@studio.example", subject: "Interview notes, round two", at: "06:10", text: ["Hi Ann,", "Two people got stuck at the import step, both for the same reason. Notes are on the project page.", "Lena"] },
      { id: "photos", from: "Tomás Ortega", addr: "tomas@studio.example", subject: "Photos for the case study", at: "Yesterday", file: "Selection.zip", text: ["Hi Ann,", "I uploaded the selection to the shared folder. The first six are my favourites.", "Tomás"] },
      { id: "room", from: "Ines Kowalski", addr: "ines@verein.example", subject: "Room for the workshop on 2 February", at: "Yesterday", text: ["Hi Ann,", "The big room is free that day. Do you need the projector?", "Ines"] },
    ],
    events: [
      { id: "s0", title: "Standup", day: 0, from: 9.5, to: 9.75 }, { id: "s1", title: "Standup", day: 1, from: 9.5, to: 9.75 },
      { id: "s2", title: "Standup", day: 2, from: 9.5, to: 9.75 }, { id: "s3", title: "Standup", day: 3, from: 9.5, to: 9.75 }, { id: "s4", title: "Standup", day: 4, from: 9.5, to: 9.75 },
      { id: "review", title: "Design review", day: 0, from: 11, to: 12 },
      { id: "focus", title: "Focus time", day: 3, from: 10, to: 12 },
      { id: "interview", title: "Interview, customer 3", day: 3, from: 14, to: 15 },
      { id: "workshop", title: "Workshop prep", day: 4, from: 10, to: 11.5 },
      { id: "dentist", title: "Dentist", day: 1, from: 16, to: 16.75 },
    ],
    posts: [
      { id: "p1", title: "Why we rebuilt our shop in public", status: "progress", channel: "Blog", day: 3, who: "Ann", words: 1200 },
      { id: "p2", title: "Five shortcuts for faster notes", status: "done", channel: "Newsletter", day: -5, who: "Lena", words: 450 },
      { id: "p3", title: "Harbour Café: before and after", status: "progress", channel: "Case study", day: 17, who: "Tomás", words: 900 },
      { id: "p4", title: "How we run a week", status: "open", channel: "Blog", day: 10, who: "Ann", words: 1000 },
      { id: "p5", title: "Behind the menu photos", status: "progress", channel: "Instagram", day: 8, who: "Tomás", words: 120 },
      { id: "p6", title: "Opening hours in winter", status: "done", channel: "Instagram", day: -6, who: "Mara", words: 60 },
      { id: "p7", title: "Reader questions, January", status: "open", channel: "Newsletter", day: 14, who: "Lena", words: 600 },
    ],
  };
}
