// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme F3 (22.12.2026): ein Notion-Workspace, wie ein Nutzer ihn wirklich hat, einmal beschrieben und in den
// Formen geschrieben, in denen Notion exportiert: „Markdown & CSV“ und „HTML“ (mit CSV-Zwillingen), ZIP im ZIP,
// Ordner mit und ohne Notion-ID, Ansichts-CSV („Titel <ID>_Ansicht.csv“ neben „…_all.csv“). Der Test daneben
// vergleicht, was ankommt, mit dieser Beschreibung: Zeilen, Zeileninhalt, Relationen in beide Richtungen,
// verknüpfte Ansichten, leere Inline-Datenbanken einer Vorlagenseite. Keine echten Daten, keine Adressen.
import { zipSync } from "fflate";

export type PropType = "title" | "text" | "status" | "select" | "multi" | "person" | "date" | "number" | "checkbox" | "url" | "email" | "phone" | "relation" | "rollup" | "formula" | "created" | "files";
export interface RProp { name: string; type: PropType; target?: string; colors?: Record<string, string> }
/** Zellwert, wie Notion ihn zeigt: Text, Liste (Multi-Select, Personen), Zeilen-IDs (Relation), Datei. */
export type RValue = string | string[] | boolean | { rel: string[] } | { file: string };
export type RBody =
  | { t: "p" | "h1" | "h2" | "quote" | "bullet"; text: string }
  | { t: "todo"; text: string; done: boolean }
  | { t: "callout"; text: string; icon: string }
  | { t: "toggle"; text: string; children: RBody[] }
  | { t: "img"; file: string }
  | { t: "sub"; page: string }
  | { t: "db"; db: string }
  | { t: "linked"; id: string; db: string; view: string; rows: string[] }
  | { t: "mention"; before: string; page: string };
export interface RPage { id: string; title: string; icon?: string; body: RBody[] }
export interface RRow extends RPage { values: Record<string, RValue> }
export interface RDatabase { id: string; title: string; props: RProp[]; rows: RRow[]; views?: string[] }
export interface RWorld { pages: Map<string, RPage>; dbs: Map<string, RDatabase>; roots: string[] }

export interface ExportStyle {
  /** Ordner tragen die Notion-ID („Seite <id>/“) oder nur den Titel („Seite/“, neuere Exporte). */
  folderIDs: boolean;
  /** Verknüpfte Ansichten und Datenbanken mit Ansichten als „Titel <id>_Ansicht.csv“ (neben „…_all.csv“). */
  viewCSV: boolean;
}

let counter = 0;
/** Notion-ID (32 hex), fest je Aufruf-Reihenfolge. */
export const nid = (): string => { counter += 1; return "2f4618c1167e81" + counter.toString(16).padStart(4, "0") + "9d2421f255a4b0".slice(0, 14); };
export const dashed = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

/** Ein kleines Labor: zwei Seiten oben, vier Datenbanken mit Relationen untereinander, eine Vorlagenseite. */
export function labWorld(): RWorld {
  counter = 0;
  const pages = new Map<string, RPage>(), dbs = new Map<string, RDatabase>();
  const P = { hq: nid(), notes: nid(), kickoff: nid(), template: nid(), alphaBudget: nid() };
  const D = { projects: nid(), tasks: nid(), experiments: nid(), journal: nid(), milestones: nid(), tplExperiments: nid(), tplJournal: nid() };
  const R = {
    alpha: nid(), beta: nid(), gamma: nid(), delta: nid(), alpha2: nid(), untitled: nid(),
    t1: nid(), t2: nid(), t3: nid(), t4: nid(), t5: nid(),
    e1: nid(), e2: nid(), e3: nid(),
    j1: nid(), j2: nid(), j3: nid(), j4: nid(),
    m1: nid(), m2: nid(),
  };
  const L = { hqProjects: nid(), tplProjects: nid(), notesTasks: nid() };

  const row = (id: string, title: string, values: Record<string, RValue>, body: RBody[] = [], icon?: string): RRow => ({ id, title, values, body, ...(icon !== undefined ? { icon } : {}) });

  dbs.set(D.projects, {
    id: D.projects, title: "Projects", views: ["All projects", "Board"],
    props: [
      { name: "Name", type: "title" },
      { name: "Status", type: "status", colors: { "Not started": "gray", "In progress": "blue", Done: "green" } },
      { name: "Tags", type: "multi", colors: { lab: "pink", urgent: "red", grant: "yellow" } },
      { name: "Owner", type: "person" },
      { name: "Timeline", type: "date" },
      { name: "Budget", type: "number" },
      { name: "Done", type: "checkbox" },
      { name: "Website", type: "url" },
      { name: "Contact", type: "email" },
      { name: "Phone", type: "phone" },
      { name: "Tasks", type: "relation", target: D.tasks },
      { name: "Task count", type: "rollup" },
      { name: "Score", type: "formula" },
      { name: "Lead experiment", type: "relation", target: D.experiments },
      { name: "Created", type: "created" },
      { name: "Protocol", type: "files" },
    ],
    rows: [
      row(R.alpha, "Alpha", {
        Status: "In progress", Tags: ["lab", "urgent"], Owner: ["Elija Friedrich", "Ada Lovelace"], Timeline: "January 5, 2026 → January 9, 2026",
        Budget: "$1,200.00", Done: false, Website: "https://example.org/alpha", Contact: "alpha@example.org", Phone: "+49 221 0000",
        Tasks: { rel: [R.t1, R.t2, R.t3] }, "Task count": "3", Score: "42", "Lead experiment": { rel: [R.e1] }, Created: "December 1, 2025 9:12 AM", Protocol: { file: "protocol.pdf" },
      }, [
        { t: "h1", text: "Goal" }, { t: "p", text: "Alpha row body: measure the baseline before the grant deadline." },
        { t: "img", file: "gel.png" }, { t: "sub", page: P.alphaBudget }, { t: "db", db: D.milestones },
        { t: "todo", text: "Order primers", done: true },
      ], "🧬"),
      row(R.beta, "Beta", {
        Status: "Not started", Tags: ["grant"], Owner: ["Ada Lovelace"], Timeline: "February 2, 2026", Budget: "$350.50", Done: false,
        Tasks: { rel: [R.t4] }, "Task count": "1", Score: "7", "Lead experiment": { rel: [R.e2] }, Created: "December 2, 2025 10:00 AM",
      }, [{ t: "p", text: "Beta row body with a second paragraph." }, { t: "quote", text: "Keep the cold chain." }]),
      row(R.gamma, "Gamma", { Status: "Done", Tags: ["lab"], Owner: ["Elija Friedrich"], Timeline: "November 3, 2025 → November 28, 2025", Budget: "$0.00", Done: true, "Task count": "0", Score: "0", Created: "December 3, 2025 8:00 AM" }),
      row(R.delta, "Delta, with comma: and “quotes”", { Status: "In progress", Tags: ["lab", "grant"], Budget: "$99.00", Done: false, Tasks: { rel: [R.t5] }, "Task count": "1", Score: "3", Created: "December 4, 2025 8:00 AM" },
        [{ t: "p", text: "Delta row body." }]),
      // Zwei Zeilen mit demselben Titel: jede hat ihre eigene Seite.
      row(R.alpha2, "Alpha", { Status: "Not started", Budget: "$5.00", Done: false, "Task count": "0", Score: "1", Created: "December 5, 2025 8:00 AM" }, [{ t: "p", text: "Second Alpha body (same title, other row)." }]),
      row(R.untitled, "", { Status: "Not started", Done: false, "Task count": "0", Score: "0", Created: "December 6, 2025 8:00 AM" }, [{ t: "p", text: "Body of the row without a title." }]),
    ],
  });
  dbs.set(D.tasks, {
    id: D.tasks, title: "Tasks",
    props: [
      { name: "Name", type: "title" }, { name: "Project", type: "relation", target: D.projects }, { name: "Due", type: "date" },
      { name: "Assignee", type: "person" }, { name: "Priority", type: "select", colors: { High: "red", Medium: "yellow", Low: "gray" } },
      { name: "Parent task", type: "relation", target: D.tasks }, { name: "Sub-tasks", type: "relation", target: D.tasks }, { name: "Estimate", type: "number" },
    ],
    rows: [
      row(R.t1, "Buy reagents", { Project: { rel: [R.alpha] }, Due: "January 6, 2026 3:00 PM", Assignee: ["Ada Lovelace"], Priority: "High", "Sub-tasks": { rel: [R.t2, R.t3] }, Estimate: "2.5" }, [{ t: "p", text: "Task body: supplier list." }]),
      row(R.t2, "Compare suppliers", { Project: { rel: [R.alpha] }, Due: "January 6, 2026", Priority: "Medium", "Parent task": { rel: [R.t1] }, Estimate: "1" }),
      row(R.t3, "Place order", { Project: { rel: [R.alpha] }, Due: "January 7, 2026", Priority: "Low", "Parent task": { rel: [R.t1] }, Estimate: "0.5" }),
      row(R.t4, "Write grant summary", { Project: { rel: [R.beta] }, Due: "February 1, 2026 → February 3, 2026", Assignee: ["Elija Friedrich"], Priority: "High", Estimate: "8" }, [{ t: "bullet", text: "Aims" }, { t: "bullet", text: "Budget" }]),
      row(R.t5, "Book sequencer", { Project: { rel: [R.delta] }, Priority: "Medium", Estimate: "1" }),
    ],
  });
  dbs.set(D.experiments, {
    id: D.experiments, title: "Experiments",
    props: [
      { name: "Name", type: "title" }, { name: "Project", type: "relation", target: D.projects }, { name: "Result", type: "select", colors: { Positive: "green", Negative: "red", Open: "default" } },
      { name: "Date", type: "date" }, { name: "Notes", type: "text" },
    ],
    rows: [
      row(R.e1, "PCR run 1", { Project: { rel: [R.alpha] }, Result: "Positive", Date: "January 8, 2026", Notes: "Bands at 300, 500 bp; \"clean\" ladder" }, [{ t: "p", text: "Experiment body: annealing at 58 °C." }]),
      row(R.e2, "Western blot", { Project: { rel: [R.beta] }, Result: "Open", Date: "February 10, 2026" }),
      row(R.e3, "Control", { Project: { rel: [R.alpha, R.beta] }, Result: "Negative", Date: "January 9, 2026", Notes: "Two projects" }),
    ],
  });
  dbs.set(D.journal, {
    id: D.journal, title: "Lab Journal",
    props: [{ name: "Name", type: "title" }, { name: "Day", type: "date" }, { name: "Experiment", type: "relation", target: D.experiments }, { name: "Author", type: "person" }],
    rows: [
      row(R.j1, "Monday", { Day: "January 5, 2026", Experiment: { rel: [R.e1] }, Author: ["Elija Friedrich"] }, [{ t: "p", text: "Journal body Monday." }]),
      row(R.j2, "Tuesday", { Day: "January 6, 2026", Experiment: { rel: [R.e1, R.e3] }, Author: ["Ada Lovelace"] }, [{ t: "p", text: "Journal body Tuesday." }]),
      row(R.j3, "Wednesday", { Day: "January 7, 2026", Author: ["Ada Lovelace"] }),
      row(R.j4, "Thursday", { Day: "January 8, 2026", Experiment: { rel: [R.e2] } }, [{ t: "p", text: "Journal body Thursday." }]),
    ],
  });
  // Datenbank in einer Zeilenseite
  dbs.set(D.milestones, {
    id: D.milestones, title: "Milestones",
    props: [{ name: "Name", type: "title" }, { name: "When", type: "date" }, { name: "Reached", type: "checkbox" }],
    rows: [row(R.m1, "Baseline", { When: "January 6, 2026", Reached: true }), row(R.m2, "Report", { When: "January 9, 2026", Reached: false }, [{ t: "p", text: "Milestone body." }])],
  });
  // Leere Inline-Datenbanken der Vorlagenseite: nur Spalten, keine Zeilen
  dbs.set(D.tplExperiments, { id: D.tplExperiments, title: "Experiments", props: [{ name: "Name", type: "title" }, { name: "Result", type: "select", colors: {} }, { name: "Date", type: "date" }], rows: [] });
  dbs.set(D.tplJournal, { id: D.tplJournal, title: "", views: ["Lab Journal"], props: [{ name: "Name", type: "title" }, { name: "Day", type: "date" }], rows: [] });

  pages.set(P.hq, { id: P.hq, title: "Lab HQ", icon: "🧪", body: [
    { t: "p", text: "Welcome to the lab workspace." }, { t: "h1", text: "This week" }, { t: "todo", text: "Review protocol", done: false },
    { t: "callout", text: "Freezer check on Friday", icon: "❄️" }, { t: "toggle", text: "Details", children: [{ t: "p", text: "Hidden paragraph inside the toggle." }] },
    { t: "img", file: "bench.png" }, { t: "sub", page: P.notes }, { t: "db", db: D.tasks },
    { t: "h2", text: "Running projects" }, { t: "linked", id: L.hqProjects, db: D.projects, view: "Active projects", rows: [R.alpha, R.delta] },
    { t: "mention", before: "Main project: ", page: R.alpha },
  ] });
  pages.set(P.notes, { id: P.notes, title: "Meeting notes", body: [
    { t: "p", text: "Notes from the weekly meeting." }, { t: "sub", page: P.kickoff },
    { t: "linked", id: L.notesTasks, db: D.tasks, view: "Open tasks", rows: [R.t1, R.t4, R.t5] },
  ] });
  pages.set(P.kickoff, { id: P.kickoff, title: "2026-01 Kickoff", body: [{ t: "p", text: "Kickoff agenda and decisions." }, { t: "bullet", text: "Decision: start with Alpha" }] });
  pages.set(P.alphaBudget, { id: P.alphaBudget, title: "Alpha budget notes", body: [{ t: "p", text: "Budget notes inside a row page." }] });
  pages.set(P.template, { id: P.template, title: "_Project Name_", body: [
    { t: "h2", text: "Projects" }, { t: "linked", id: L.tplProjects, db: D.projects, view: "Projects", rows: [] },
    { t: "h2", text: "Experiments" }, { t: "db", db: D.tplExperiments },
    { t: "h2", text: "Lab Journal" }, { t: "db", db: D.tplJournal },
  ] });
  return { pages, dbs, roots: [P.hq, D.projects, D.experiments, D.journal, P.template] };
}

// MARK: Schreiben

const enc = new TextEncoder();
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x62, 0, 1, 0, 0, 5, 0, 1, 0x0d, 0x0a, 0x2d, 0xb4, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
/** Notion ersetzt in Dateinamen, was Dateisysteme nicht mögen, und kürzt lange Titel. */
const fileTitle = (t: string) => (t === "" ? "Untitled" : t.replace(/[\\/:*?"<>|“”]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50));
const pct = (p: string) => p.split("/").map((s) => encodeURIComponent(s)).join("/");
const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function relativePath(fromDir: string, to: string): string {
  const a = fromDir === "" ? [] : fromDir.split("/"), b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}

interface Place { file: string; folder: string; kind: "page" | "db" | "row"; db?: string }

/** Wo jede Seite, Datenbank und Zeile im Export liegt (ohne Endung). */
function layout(w: RWorld, style: ExportStyle): Map<string, Place> {
  const out = new Map<string, Place>();
  const folderOf = (dir: string, title: string, id: string) => (dir === "" ? "" : dir + "/") + fileTitle(title) + (style.folderIDs ? " " + id : "");
  const fileOf = (dir: string, title: string, id: string) => (dir === "" ? "" : dir + "/") + fileTitle(title) + " " + id;
  const body = (items: RBody[], dir: string) => {
    for (const b of items) {
      if (b.t === "sub") page(b.page, dir);
      else if (b.t === "db") database(b.db, dir);
      else if (b.t === "toggle") body(b.children, dir);
    }
  };
  const page = (id: string, dir: string) => {
    const p = w.pages.get(id)!;
    const place: Place = { file: fileOf(dir, p.title, id), folder: folderOf(dir, p.title, id), kind: "page" };
    out.set(id, place);
    body(p.body, place.folder);
  };
  const database = (id: string, dir: string) => {
    const d = w.dbs.get(id)!;
    const place: Place = { file: fileOf(dir, d.title, id), folder: folderOf(dir, d.title, id), kind: "db" };
    out.set(id, place);
    for (const r of d.rows) {
      const rp: Place = { file: fileOf(place.folder, r.title, r.id), folder: folderOf(place.folder, r.title, r.id), kind: "row", db: id };
      out.set(r.id, rp);
      body(r.body, rp.folder);
    }
  };
  for (const r of w.roots) (w.pages.has(r) ? page : database)(r, "");
  return out;
}

const titleOf = (w: RWorld, id: string): string => {
  if (w.pages.has(id)) return w.pages.get(id)!.title;
  for (const d of w.dbs.values()) { const r = d.rows.find((x) => x.id === id); if (r) return r.title; }
  return w.dbs.get(id)?.title ?? "";
};

/** „Markdown & CSV“. */
export function markdownExport(w: RWorld, style: ExportStyle): Record<string, Uint8Array> {
  const at = layout(w, style);
  const files: Record<string, Uint8Array> = {};
  const put = (path: string, text: string | Uint8Array) => { files[path] = typeof text === "string" ? enc.encode(text) : text; };
  const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

  const cell = (d: RDatabase, p: RProp, v: RValue | undefined, fromDir: string): string => {
    if (v === undefined) return p.type === "checkbox" ? "No" : "";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return v.join(", ");
    if ("file" in v) return pct(relativePath(fromDir, at.get(d.id)!.folder + "/" + v.file));
    return v.rel.map((id) => `${titleOf(w, id) || "Untitled"} (${pct(relativePath(fromDir, at.get(id)!.file + ".md"))})`).join(", ");
  };
  const csvOf = (d: RDatabase, rows: RRow[], fromDir: string) => "\uFEFF" + [d.props.map((p) => csvCell(p.name)).join(","),
    ...rows.map((r) => d.props.map((p) => csvCell(p.type === "title" ? r.title : cell(d, p, r.values[p.name], fromDir))).join(","))].join("\n") + "\n";

  const md = (items: RBody[], selfFile: string, depth = 0): string[] => {
    const dir = dirOf(selfFile), pad = "    ".repeat(depth), out: string[] = [];
    const link = (label: string, target: string) => `[${label}](${pct(relativePath(dir, target))})`;
    for (const b of items) {
      switch (b.t) {
        case "p": out.push(pad + b.text, ""); break;
        case "h1": out.push(pad + "# " + b.text, ""); break;
        case "h2": out.push(pad + "## " + b.text, ""); break;
        case "quote": out.push(pad + "> " + b.text, ""); break;
        case "bullet": out.push(pad + "- " + b.text); break;
        case "todo": out.push(pad + `- [${b.done ? "x" : " "}]  ${b.text}`, ""); break;
        case "callout": out.push(pad + "<aside>", pad + b.icon + " " + b.text, "", pad + "</aside>", ""); break;
        case "toggle": out.push(pad + "- " + b.text, "", ...md(b.children, selfFile, depth + 1)); break;
        case "img": { const target = at.get(owner(selfFile))!.folder + "/" + b.file; put(target, PNG); out.push(pad + `![${b.file}](${pct(relativePath(dir, target))})`, ""); break; }
        case "sub": out.push(pad + link(titleOf(w, b.page), at.get(b.page)!.file + ".md"), ""); break;
        case "db": {
          const d = w.dbs.get(b.db)!;
          const view = d.views?.[0];
          out.push(pad + link(d.title === "" ? "Untitled" : d.title, at.get(b.db)!.file + (style.viewCSV && view !== undefined ? "_" + view : "") + ".csv"), "");
          break;
        }
        case "linked": {
          const d = w.dbs.get(b.db)!;
          // Die Ansicht steht im Ordner der Seite, mit eigener ID; „_all“ daneben trägt alle Zeilen der Quelle.
          const base = at.get(owner(selfFile))!.folder + "/Untitled " + b.id;
          const shown = d.rows.filter((r) => b.rows.includes(r.id));
          const own = base + (style.viewCSV ? "_" + b.view : "");
          put(own + ".csv", csvOf(d, shown, dirOf(own)));
          put(base + "_all.csv", csvOf(d, d.rows, dirOf(base)));
          out.push(pad + link("Untitled", own + ".csv"), "");
          break;
        }
        case "mention": out.push(pad + b.before + link(titleOf(w, b.page), at.get(b.page)!.file + ".md"), ""); break;
      }
    }
    return out;
  };
  /** ID der Seite, deren Datei `file` ist. */
  const owner = (file: string): string => { for (const [id, p] of at) if (p.file === file) return id; throw new Error("no owner for " + file); };

  const writeDatabase = (id: string) => {
    const d = w.dbs.get(id)!, place = at.get(id)!;
    const dir = dirOf(place.file);
    const views = style.viewCSV && d.views ? d.views : [undefined];
    for (const v of views) put(place.file + (v !== undefined ? "_" + v : "") + ".csv", csvOf(d, d.rows, dir));
    put(place.file + "_all.csv", csvOf(d, d.rows, dir));
    for (const r of d.rows) {
      const rp = at.get(r.id)!;
      const lines = ["# " + (r.title === "" ? "Untitled" : r.title), ""];
      for (const p of d.props) {
        if (p.type === "title") continue;
        const v = r.values[p.name];
        if (v === undefined && p.type !== "checkbox") continue;
        lines.push(`${p.name}: ${cell(d, p, v, dirOf(rp.file))}`);
        if (typeof v === "object" && !Array.isArray(v) && "file" in v) put(place.folder + "/" + v.file, PNG);
      }
      lines.push("", ...md(r.body, rp.file));
      put(rp.file + ".md", lines.join("\n"));
      writeNested(r.body);
    }
  };
  const writePage = (id: string) => {
    const p = w.pages.get(id)!, place = at.get(id)!;
    put(place.file + ".md", ["# " + p.title, "", ...md(p.body, place.file)].join("\n"));
    writeNested(p.body);
  };
  const writeNested = (items: RBody[]) => {
    for (const b of items) {
      if (b.t === "sub") writePage(b.page);
      else if (b.t === "db") writeDatabase(b.db);
      else if (b.t === "toggle") writeNested(b.children);
    }
  };
  for (const r of w.roots) (w.pages.has(r) ? writePage : writeDatabase)(r);
  return files;
}

const SVG: Record<PropType, string> = {
  title: "typesTitle", text: "typesText", status: "typesStatus", select: "typesSelect", multi: "typesMultipleSelect", person: "typesPerson", date: "typesDate",
  number: "typesNumber", checkbox: "typesCheckbox", url: "typesUrl", email: "typesEmail", phone: "typesPhone", relation: "typesRelation", rollup: "typesRollup",
  formula: "typesFormula", created: "typesCreatedAt", files: "typesFile",
};
const ROWTYPE: Record<PropType, string> = {
  title: "title", text: "text", status: "status", select: "select", multi: "multi_select", person: "person", date: "date", number: "number", checkbox: "checkbox",
  url: "url", email: "email", phone: "phone_number", relation: "relation", rollup: "rollup", formula: "formula", created: "created_time", files: "file",
};

/** „HTML“ (mit den CSV-Dateien, die Notion danebenlegt). */
export function htmlExport(w: RWorld, style: ExportStyle): Record<string, Uint8Array> {
  const at = layout(w, style);
  const files: Record<string, Uint8Array> = {};
  const put = (path: string, text: string | Uint8Array) => { files[path] = typeof text === "string" ? enc.encode(text) : text; };
  const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const owner = (file: string): string => { for (const [id, p] of at) if (p.file === file) return id; throw new Error("no owner for " + file); };
  let n = 0;
  const bid = () => dashed("b10c" + (n++).toString(16).padStart(28, "0"));

  const cellHTML = (d: RDatabase, p: RProp, v: RValue | undefined, fromDir: string): string => {
    if (p.type === "checkbox") return `<div class="checkbox checkbox-${v === true ? "on" : "off"}"></div>`;
    if (v === undefined || typeof v === "boolean") return "";
    const chip = (s: string) => `<span class="selected-value select-value-color-${p.colors?.[s] ?? "default"}">${esc(s)}</span>`;
    if (typeof v === "string") {
      switch (p.type) {
        case "status": return `<span class="status-value select-value-color-${p.colors?.[v] ?? "default"}"><div class="status-dot status-dot-color-${p.colors?.[v] ?? "default"}"></div>${esc(v)}</span>`;
        case "select": return chip(v);
        case "date": case "created": return `<time>@${esc(v)}</time>`;
        case "url": return `<a href="${esc(v)}" class="url-value">${esc(v)}</a>`;
        case "email": return `<a href="mailto:${esc(v)}" class="url-value">${esc(v)}</a>`;
        case "phone": return `<a href="tel:${esc(v)}" class="url-value">${esc(v)}</a>`;
        default: return esc(v);
      }
    }
    if (Array.isArray(v)) return p.type === "person" ? v.map((u) => `<span class="user"><span class="icon user-icon">${esc(u[0]!)}</span>${esc(u)}</span>`).join(", ") : v.map(chip).join("");
    if ("file" in v) return `<span><a href="${pct(relativePath(fromDir, at.get(d.id)!.folder + "/" + v.file))}">${esc(v.file)}</a></span>`;
    return v.rel.map((id) => `<a href="${pct(relativePath(fromDir, at.get(id)!.file + ".html"))}">${esc(titleOf(w, id) || "Untitled")}</a>`).join(", ");
  };
  const th = (p: RProp) => `<th><span class="icon property-icon"><svg class="${SVG[p.type]}"></svg></span>${esc(p.name)}</th>`;
  const tableHTML = (d: RDatabase, rows: RRow[], fromDir: string) => `<table class="collection-content"><thead><tr>${d.props.map(th).join("")}</tr></thead><tbody>${rows.map((r) =>
    `<tr id="${dashed(r.id)}">${d.props.map((p, i) => (p.type === "title"
      ? `<td class="cell-title"><a href="${pct(relativePath(fromDir, at.get(r.id)!.file + ".html"))}">${r.icon !== undefined ? `<span class="icon">${r.icon}</span>` : ""}${esc(r.title === "" ? "Untitled" : r.title)}</a></td>`
      : `<td class="cell-c${i}">${cellHTML(d, p, r.values[p.name], fromDir)}</td>`)).join("")}</tr>`).join("")}</tbody></table>`;

  const body = (items: RBody[], selfFile: string): string => {
    const dir = dirOf(selfFile);
    const href = (target: string) => pct(relativePath(dir, target));
    return items.map((b): string => {
      switch (b.t) {
        case "p": return `<p id="${bid()}" class="">${esc(b.text)}</p>`;
        case "h1": return `<h1 id="${bid()}" class="">${esc(b.text)}</h1>`;
        case "h2": return `<h2 id="${bid()}" class="">${esc(b.text)}</h2>`;
        case "quote": return `<blockquote id="${bid()}" class="">${esc(b.text)}</blockquote>`;
        case "bullet": return `<ul id="${bid()}" class="bulleted-list"><li style="list-style-type:disc">${esc(b.text)}</li></ul>`;
        case "todo": return `<ul id="${bid()}" class="to-do-list"><li><div class="checkbox checkbox-${b.done ? "on" : "off"}"></div> <span class="to-do-children-${b.done ? "checked" : "unchecked"}">${esc(b.text)}</span><div class="indented"></div></li></ul>`;
        case "callout": return `<figure class="block-color-gray_background callout" style="white-space:pre-wrap;display:flex" id="${bid()}"><div style="font-size:1.5em"><span class="icon">${b.icon}</span></div><div style="width:100%">${esc(b.text)}</div></figure>`;
        case "toggle": return `<ul id="${bid()}" class="toggle"><li><details open=""><summary>${esc(b.text)}</summary>${body(b.children, selfFile)}</details></li></ul>`;
        case "img": { const target = at.get(owner(selfFile))!.folder + "/" + b.file; put(target, PNG); return `<figure id="${bid()}" class="image"><a href="${href(target)}"><img style="width:240px" src="${href(target)}"/></a></figure>`; }
        case "sub": return `<figure id="${dashed(b.page)}" class="link-to-page"><a href="${href(at.get(b.page)!.file + ".html")}">${esc(titleOf(w, b.page))}</a></figure>`;
        case "db": { const d = w.dbs.get(b.db)!; return `<div id="${dashed(b.db)}" class="collection-content"><h4 class="collection-title">${esc(d.title)}</h4>${tableHTML(d, d.rows, dir)}<br/><br/></div>`; }
        case "linked": {
          const d = w.dbs.get(b.db)!;
          return `<div id="${dashed(b.id)}" class="collection-content"><h4 class="collection-title">${esc(b.view)}</h4>${tableHTML(d, d.rows.filter((r) => b.rows.includes(r.id)), dir)}<br/><br/></div>`;
        }
        case "mention": return `<p id="${bid()}" class="">${esc(b.before)}<a href="${href(at.get(b.page)!.file + ".html")}">${esc(titleOf(w, b.page))}</a></p>`;
      }
    }).join("");
  };
  const doc = (id: string, title: string, icon: string | undefined, props: string, content: string) =>
    `<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"/><title>${esc(title)}</title><style>.page{}</style></head><body><article id="${dashed(id)}" class="page sans"><header>${icon !== undefined ? `<div class="page-header-icon undefined"><span class="icon">${icon}</span></div>` : ""}<h1 class="page-title">${esc(title)}</h1><p class="page-description"></p>${props}</header><div class="page-body">${content}</div></article><span class="sans" style="font-size:14px;padding-top:2em"></span></body></html>`;

  const csvOf = (d: RDatabase) => "\uFEFF" + [d.props.map((p) => csvCell(p.name)).join(","), ...d.rows.map((r) => d.props.map((p) => csvCell(p.type === "title" ? r.title : typeof r.values[p.name] === "string" ? (r.values[p.name] as string) : "")).join(","))].join("\n") + "\n";
  const writeRows = (id: string) => {
    const d = w.dbs.get(id)!, place = at.get(id)!;
    const views = style.viewCSV && d.views ? d.views : [undefined];
    for (const v of views) put(place.file + (v !== undefined ? "_" + v : "") + ".csv", csvOf(d));
    put(place.file + "_all.csv", csvOf(d));
    for (const r of d.rows) {
      const rp = at.get(r.id)!;
      const props = `<table class="properties"><tbody>${d.props.filter((p) => p.type !== "title").map((p) => {
        const v = r.values[p.name];
        if (typeof v === "object" && !Array.isArray(v) && "file" in v) put(place.folder + "/" + v.file, PNG);
        return `<tr class="property-row property-row-${ROWTYPE[p.type]}"><th><span class="icon property-icon"><svg class="${SVG[p.type]}"></svg></span>${esc(p.name)}</th><td>${cellHTML(d, p, v, dirOf(rp.file))}</td></tr>`;
      }).join("")}</tbody></table>`;
      put(rp.file + ".html", doc(r.id, r.title === "" ? "Untitled" : r.title, r.icon, props, body(r.body, rp.file)));
      writeNested(r.body, rp.file);
    }
  };
  const writePage = (id: string) => {
    const p = w.pages.get(id)!, place = at.get(id)!;
    put(place.file + ".html", doc(id, p.title, p.icon, "", body(p.body, place.file)));
    writeNested(p.body, place.file);
  };
  const writeNested = (items: RBody[], selfFile: string) => {
    for (const b of items) {
      if (b.t === "sub") writePage(b.page);
      else if (b.t === "db") writeRows(b.db);
      else if (b.t === "toggle") writeNested(b.children, selfFile);
      else if (b.t === "linked") {
        // Notion legt auch der verknüpften Ansicht CSV-Dateien daneben.
        const d = w.dbs.get(b.db)!;
        const base = at.get(owner(selfFile))!.folder + "/Untitled " + b.id;
        put(base + (style.viewCSV ? "_" + b.view : "") + ".csv", csvOf({ ...d, rows: d.rows.filter((r) => b.rows.includes(r.id)) }));
        put(base + "_all.csv", csvOf(d));
      }
    }
  };
  for (const r of w.roots) {
    if (w.pages.has(r)) { writePage(r); continue; }
    const d = w.dbs.get(r)!, place = at.get(r)!;
    put(place.file + ".html", doc(r, d.title, undefined, "", tableHTML(d, d.rows, dirOf(place.file))));
    writeRows(r);
  }
  put("index.html", `<html><body><ul>${w.roots.map((r) => `<li><a href="${pct(at.get(r)!.file + ".html")}">${esc(titleOf(w, r))}</a></li>`).join("")}</ul></body></html>`);
  return files;
}

/** So lädt man den Export herunter: „Export-<uuid>.zip“ mit „Export-<uuid>-Part-1.zip“ darin. */
export function nestedZip(files: Record<string, Uint8Array>): Uint8Array {
  const name = "Export-0a1b2c3d-1111-4222-8333-444455556666";
  return zipSync({ [name + "-Part-1.zip"]: zipSync(files, { level: 0 }) }, { level: 0 });
}
