// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// What happens in the small copy of Based when somebody uses it. Pure: `act` changes the state object and returns the
// steps that follow later ({ in: ms, do: [name, arg] }). The sentence parser is the one from the app
// (apps/web/src/calendar/quickEntry.ts), handed in by the caller.
import { NOW, dayLabel, dayOffset } from "./world.mjs";
import { clock, esc, findMails, paletteItems, circle } from "./views.mjs";

const ASKS = /^(ask|write|draft|research|compare|summari[sz]e|find|check|collect|prepare|schreib|recherchier|vergleich|fass)\b/i;

export function readSentence(parse, text) {
  const t = text.trim();
  if (!t) return null;
  const e = parse(t, NOW());
  if (e.kind !== "event" || !e.title) return e.kind === "jump" ? { ok: false, html: `Jumps to ${dayLabel(dayOffset(e.startMs))}.` } : null;
  const dated = e.title.trim().toLowerCase() !== t.toLowerCase();
  const from = new Date(e.startMs), to = new Date(e.endMs);
  const h = (d) => d.getHours() + d.getMinutes() / 60;
  const day = dayOffset(e.startMs);
  const bits = [dayLabel(day), e.allDay ? "all day" : `${clock(h(from))} to ${clock(h(to))}`, e.location && `at ${e.location}`, e.recurrence && "repeats"].filter(Boolean);
  return { ok: true, dated, title: e.title, day, allDay: e.allDay, from: h(from), to: Math.max(h(to), h(from) + 0.25), place: e.location, repeats: !!e.recurrence, html: `<strong>${esc(e.title)}</strong> ${esc(bits.join(", "))}` };
}

let n = 0;
const id = (p) => `${p}${++n}`;

export function act(s, name, arg, parse) {
  const run = s.runs.find((r) => r.id === arg), task = s.tasks.find((t) => t.id === arg), mail = s.mails.find((m) => m.id === arg);
  const say = (kind, text, undo) => { if (undo) s.past.push(undo); s.toast = { kind, text, undo: undo || null }; return { in: 5200, do: ["hush", s.toast] }; };
  switch (name) {
    case "hush": if (s.toast === arg) s.toast = null; return [];
    case "go": s.screen = arg; s.palette = null; return [];
    case "tasksView": s.tasksView = arg; return [];
    case "dbView": s.dbView = arg; return [];
    case "run": s.run = arg; if (!s.bare || s.bare === "agents") s.screen = "agents"; return [];
    case "mail": s.mail = arg; if (mail) mail.unread = false; return [];
    case "arrive": if (run?.status === "working") run.status = "needs"; return [];
    case "allow": {
      if (run?.status !== "needs") return [];
      run.status = "working"; run.note = run.mail ? "Sending" : "Moving"; run.steps = [...run.steps, "You said yes"];
      return [{ in: 1100, do: ["finish", arg] }];
    }
    case "finish": {
      if (run?.status !== "working") return [];
      run.status = "done"; run.note = run.done ?? (run.mail ? "Sent 09:41" : "Done"); run.steps = [...run.steps, run.mail ? "Sent the mail" : "Finished"];
      const t = run.id === "reply" && s.tasks.find((x) => x.id === "offer");
      if (t) t.status = "done";
      return [say("done", run.mail ? "Sent to Priya. The task is done too." : `${run.title}: done`, { run: run.id, task: t ? "review" : null })];
    }
    case "deny": {
      if (run?.status !== "needs") return [];
      run.status = "stopped"; run.note = "You said no"; run.steps = [...run.steps, "You said no"];
      return [say("stopped", "Denied. Nothing was changed.", { run: run.id })];
    }
    case "undo": {
      const u = s.past.pop(); s.toast = null;
      if (!u) return [];
      const r = s.runs.find((x) => x.id === u.run);
      if (r) { r.status = "needs"; delete r.note; r.steps = r.steps.filter((x) => !/^(You said|Sent the|Finished)/.test(x)); }
      if (u.task) s.tasks.find((x) => x.id === "offer").status = u.task;
      if (u.mail) { s.mails.find((x) => x.id === u.mail).archived = false; s.mail = u.mail; }
      return [];
    }
    case "retry": if (run) { run.status = "working"; run.detail = "Second try, with the login you saved."; run.done = "Renewal is on 3 May"; return [{ in: 1800, do: ["finish", arg] }]; } return [];
    case "toggle": if (task) { task.before = task.status === "done" ? undefined : task.status; task.status = task.status === "done" ? "open" : "done"; } return [];
    case "move": { const [t, to] = arg; const x = s.tasks.find((y) => y.id === t); if (x) { x.status = to; s.tasks = [x, ...s.tasks.filter((y) => y !== x)]; } return []; }
    case "archive": {
      if (!mail) return [];
      const list = findMails(s.mails, s.q), i = list.indexOf(mail);
      mail.archived = true; mail.unread = false; s.mail = (list[i + 1] ?? list[i - 1])?.id ?? null;
      return [say("done", "Archived", { mail: mail.id })];
    }
    case "mailTask": if (mail && !mail.task) { mail.task = true; s.tasks = [{ id: id("t"), title: mail.subject.replace(/\?$/, ""), status: "open", prio: "High", due: 3, start: 0, project: "Inbox", who: "Ann" }, ...s.tasks]; return [say("open", "Task added, linked to this mail")]; } return [];
    case "mailAgent": if (mail && !mail.agent) {
      mail.agent = true; const r = id("r");
      s.runs = [{ id: r, title: `Reply to ${mail.from.split(" ")[0]}: ${mail.subject}`, who: "Writer", status: "working", wants: "wants to send a mail", mail: false, detail: "A draft is written from the conversation. It waits for you before it goes out.", done: "Sent 09:44", steps: ["Read the conversation"] }, ...s.runs];
      return [say("working", "Writer drafts a reply"), { in: 2600, do: ["arrive", r] }];
    } return [];
    case "find": s.palette = ""; s.pi = 0; return [];
    case "close": s.palette = null; return [];
    case "pick": { const l = paletteItems(s); s.pi = l.length ? ((s.pi ?? 0) + arg + l.length) % l.length : 0; return []; }
    case "choose": { const x = paletteItems(s)[s.pi ?? 0]; return x ? act(s, "open", `${x.go}:${x.id ?? ""}`, parse) : []; }
    case "open": { const [go, x] = arg.split(":"); s.palette = null; s.screen = go; if (go === "mail" && x) s.mail = x; return []; }
    case "type": { const [k, v] = arg; s[k] = v; if (k === "quick") s.parsed = readSentence(parse, v); if (k === "palette") s.pi = 0; return []; }
    case "quick": {
      const p = readSentence(parse, s.quick);
      if (!p?.ok) return [];
      s.quick = ""; s.parsed = null;
      const from = p.allDay ? 9 : p.from;
      s.events = [...s.events.map((e) => ({ ...e, fresh: false })), { id: id("e"), title: p.title, day: p.day, from, to: p.allDay ? 9.5 : p.to, place: p.place, fresh: true }];
      return [say("done", p.day >= 0 && p.day <= 4 ? `${p.title}: ${dayLabel(p.day)}` : `${p.title}: ${dayLabel(p.day)}, outside this week`)];
    }
    case "say": {
      const text = s.say.trim(); s.say = "";
      if (!text) return [];
      if (ASKS.test(text)) {
        const r = id("r");
        s.runs = [{ id: r, title: text, who: /write|draft|schreib/i.test(text) ? "Writer" : "Researcher", status: "working", detail: "This is the small copy on the website, so no model runs here. In the app this is where the result and its sources stand.", done: "Demo result", steps: ["Took the task"] }, ...s.runs];
        return [say("working", "An agent took it"), { in: 3000, do: ["finish", r] }];
      }
      const p = readSentence(parse, text);
      if (p?.ok && p.dated && !p.allDay) { s.events = [...s.events, { id: id("e"), title: p.title, day: p.day, from: p.from, to: p.to, place: p.place, fresh: true }]; return [say("done", `Event added: ${p.title}, ${dayLabel(p.day)} ${clock(p.from)}`)]; }
      const due = p?.dated ? p.day : null, title = p?.dated ? p.title : text;
      s.tasks = [{ id: id("t"), title, status: "open", prio: "Medium", due, start: due === null ? 0 : Math.min(0, due), project: "Private", who: "Ann" }, ...s.tasks];
      return [say("open", `Task added: ${title}${due === null ? "" : ", " + dayLabel(due).replace(/^T/, "t")}`)];
    }
    default: return [];
  }
}
export { circle };
