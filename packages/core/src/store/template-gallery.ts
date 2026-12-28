// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fertige Vorlagen: jede wird in einem eigenen, leeren Speicher aus den gewöhnlichen Store-Operationen gebaut und dann
// wie eine selbst gespeicherte Vorlage übernommen (page-templates.ts). So gibt es nur einen Weg für Vorschau und
// Anlegen, und ein Fehler beim Bauen fasst den echten Workspace nie an. Daten beziehen sich immer auf heute.
import type { Block, PropertySchema, PropertyValue } from "../model/records.js";
import { dayStart, startOfMonth, startOfWeek, today } from "../query/calendar.js";
import { keysBetween } from "../sortkeys.js";
import { addProperty, addTemplate, addView, createDatabase, deleteProperty, deleteView, makeRelationTwoWay, pv, setCalculation, setDefaultTemplate, setGroupHidden, setRelationTarget, setRollup, setSorts, updateChart, updateProperty } from "./database-ops.js";
import { captureTemplate, type TemplateSnapshot } from "./page-templates.js";
import { createPage } from "./pages.js";
import { addStarterTemplate } from "./starter-templates.js";
import type { GalleryTemplateID } from "./template-gallery-list.js";
import { MemoryPersistence, WorkspaceStore } from "./store.js";

export { GALLERY_TEMPLATES, TEMPLATE_CATEGORIES } from "./template-gallery-list.js";
export type { GalleryTemplate, GalleryTemplateID, TemplateCategory, TemplateShape } from "./template-gallery-list.js";

type Line = readonly [type: string, text: string];
/** Optionen einer Auswahl; bei Status zusätzlich die Stufe (0 offen, 1 in Arbeit, 2 fertig). */
type Option = readonly [name: string, color: string, group?: 0 | 1 | 2];
interface Column { type: string; options?: readonly Option[]; format?: string }
type Cell = string | number | boolean | readonly string[];
interface Row { title: string; cells?: Record<string, Cell>; lines?: readonly Line[] }
interface ViewSpec { type: string; name: string; group?: string; date?: string }
interface TableSpec {
  title: string;
  /** Seite, in der die Datenbank steht; ohne ist sie selbst die Seite. */
  in?: string;
  columns: Record<string, Column>;
  views: readonly ViewSpec[];
  rows: readonly Row[];
  /** Inhalt jeder neuen Zeile. */
  blank?: { title: string; lines: readonly Line[] };
}
interface Table { blockID: string; databaseID: string; prop: Record<string, string>; view: Record<string, string>; row: Record<string, string> }

const newID = () => crypto.randomUUID().toUpperCase();
const text = (t = ""): Line => ["text", t];
const h = (t: string): Line => ["heading2", t];
const todo = (t: string): Line => ["todo", t];
const li = (t = ""): Line => ["bulletedList", t];
const no = (t: string): Line => ["numberedList", t];
/** Tag relativ zu heute, als Datumswert. */
const day = (offset: number, end?: number): PropertyValue => pv("date", { start: dayStart(today() + offset), ...(end !== undefined ? { end: dayStart(today() + end) } : {}), includeTime: false });
const span = (from: number, to: number) => `${from}..${to}`;

function lines(store: WorkspaceStore, pageID: string, items: readonly Line[]) {
  if (!items.length) return;
  const kids = store.children("b:" + pageID);
  const keys = keysBetween(items.length, kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined, undefined);
  store.transact("Template", (tx) => {
    const now = store.now();
    items.forEach(([type, t], i) => tx.put({ kind: "block", data: { id: newID(), type, parent: "b:" + pageID, sk: keys[i]!, text: t, createdAt: now, updatedAt: now } as Block }));
  });
}

function setOptions(p: PropertySchema, options: readonly Option[]) {
  p.options = options.map(([name, color]) => ({ id: newID(), name, color }));
  if (p.type !== "status") return;
  p.statusGroups = [["To-do", "gray"], ["In progress", "blue"], ["Complete", "green"]].map(([name, color], g) =>
    ({ id: newID(), name: name!, color: color!, optionIDs: p.options!.filter((_, i) => (options[i]![2] ?? 0) === g).map((o) => o.id) }));
}

/** Zellwert aus Klartext; Daten als Tage ab heute (`3`) oder Zeitraum (`span(0, 4)`). */
function value(p: PropertySchema, cell: Cell): PropertyValue | undefined {
  const option = (name: string) => {
    const o = p.options?.find((x) => x.name === name);
    if (!o) throw new Error(`Unknown option ${name} in ${p.name}`);
    return o.id;
  };
  switch (p.type) {
    case "status": case "select": return pv(p.type, option(String(cell)));
    case "multiSelect": return pv("multiSelect", (Array.isArray(cell) ? (cell as string[]) : [String(cell)]).map(option));
    case "date": {
      const [from, to] = String(cell).split("..").map(Number);
      return day(from!, to);
    }
    case "number": return pv("number", Number(cell));
    case "checkbox": return pv("checkbox", cell === true);
    case "relation": return pv("relation", [...(cell as readonly string[])]);
    case "text": return pv("text", String(cell));
    default: throw new Error(`No value for ${p.type}`);
  }
}

function table(store: WorkspaceStore, spec: TableSpec): Table {
  const made = createDatabase(store, { parent: spec.in ? "b:" + spec.in : "w", title: spec.title, ...(spec.in ? { inline: true } : {}) });
  const db = made.databaseID;
  for (const p of [...store.databases.get(db)!.properties]) if (p.type !== "title") deleteProperty(store, db, p.id);
  const prop: Record<string, string> = {}, view: Record<string, string> = {}, row: Record<string, string> = {};
  for (const [name, c] of Object.entries(spec.columns)) {
    prop[name] = addProperty(store, db, name, c.type)!;
    if (c.options || c.format) updateProperty(store, db, prop[name]!, (p) => { if (c.options) setOptions(p, c.options); if (c.format) p.numberFormat = c.format; });
  }
  for (const v of spec.views) {
    const id = addView(store, made.blockID, v.type, v.name)!;
    view[v.name] = id;
    if (v.group || v.date) store.transact("Template", (tx) => {
      const c = structuredClone(store.views.get(id)!);
      if (v.group) c.groupBy = { propertyID: prop[v.group]! };
      if (v.date) c.datePropertyID = prop[v.date]!;
      tx.put({ kind: "view", data: c });
    });
    // Jede Zeile hat hier einen Wert: die leere Spalte „No …“ nähme nur Platz weg.
    if (v.type === "board") setGroupHidden(store, id, "", true);
  }
  deleteView(store, made.viewID);
  if (spec.blank) {
    const id = addTemplate(store, db, spec.blank.title)!;
    lines(store, id, spec.blank.lines);
    setDefaultTemplate(store, db, id);
  }
  const out: Table = { blockID: made.blockID, databaseID: db, prop, view, row };
  rows(store, out, spec.rows, spec.blank?.lines);
  return out;
}

function rows(store: WorkspaceStore, t: Table, items: readonly Row[], blank?: readonly Line[]) {
  const db = store.databases.get(t.databaseID)!;
  for (const r of items) {
    const values: Record<string, PropertyValue> = {};
    for (const [name, cell] of Object.entries(r.cells ?? {})) {
      const v = value(db.properties.find((p) => p.id === t.prop[name])!, cell);
      if (v) values[t.prop[name]!] = v;
    }
    const id = newID();
    store.transact("Template", (tx) => {
      const kids = store.children("d:" + t.databaseID), last = kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined, now = store.now();
      tx.put({ kind: "block", data: { id, type: "page", parent: "d:" + t.databaseID, sk: keysBetween(1, last, undefined)[0]!, text: r.title, values, createdAt: now, updatedAt: now } as Block });
    });
    lines(store, id, r.lines ?? blank ?? []);
    t.row[r.title] = id;
  }
}

function page(store: WorkspaceStore, title: string, content: readonly Line[]): string {
  const id = createPage(store, { title });
  lines(store, id, content);
  return id;
}

const PROGRESS: readonly Option[] = [["Not started", "default", 0], ["In progress", "blue", 1], ["Done", "green", 2]];

type OwnID = Exclude<GalleryTemplateID, "tasks" | "notes" | "journal" | "wiki">;

const BUILD: Record<OwnID, (store: WorkspaceStore) => string> = {
  projects(store) {
    const root = page(store, "Projects", [text("Every project has its own tasks. Open a project to see them, or tick them off in the list below.")]);
    const projects = table(store, {
      title: "Projects", in: root,
      columns: { Status: { type: "status", options: [["Planned", "default", 0], ["Active", "blue", 1], ["Paused", "yellow", 1], ["Done", "green", 2]] }, Timeline: { type: "date" }, Area: { type: "select", options: [["Product", "blue"], ["Marketing", "orange"], ["Operations", "gray"]] } },
      views: [{ type: "board", name: "By status", group: "Status" }, { type: "timeline", name: "Timeline", date: "Timeline" }, { type: "table", name: "All projects" }],
      blank: { title: "New project", lines: [h("Goal"), text(), h("Done when"), li(), h("Notes"), text()] },
      rows: [
        { title: "New website", cells: { Status: "Active", Timeline: span(-7, 21), Area: "Marketing" }, lines: [h("Goal"), text("A site that explains what we do in one minute."), h("Done when"), li("The three main pages are live."), li("Someone new understands them without help.")] },
        { title: "Customer interviews", cells: { Status: "Active", Timeline: span(-2, 12), Area: "Product" } },
        { title: "Move to a new office", cells: { Status: "Planned", Timeline: span(20, 50), Area: "Operations" } },
      ],
    });
    lines(store, root, [h("Tasks")]);
    const tasks = table(store, {
      title: "Project tasks", in: root,
      columns: { Status: { type: "status", options: PROGRESS }, Project: { type: "relation" }, Due: { type: "date" } },
      views: [{ type: "table", name: "All tasks" }, { type: "board", name: "Board", group: "Status" }], rows: [],
    });
    setRelationTarget(store, tasks.databaseID, tasks.prop.Project!, projects.databaseID);
    const of = (name: string) => [projects.row[name]!];
    rows(store, tasks, [
      { title: "Write the start page", cells: { Status: "Done", Project: of("New website"), Due: -2 } },
      { title: "Choose three photos", cells: { Status: "In progress", Project: of("New website"), Due: 1 } },
      { title: "Set up the domain", cells: { Status: "Not started", Project: of("New website"), Due: 6 } },
      { title: "Invite five customers", cells: { Status: "Done", Project: of("Customer interviews"), Due: -1 } },
      { title: "Prepare the questions", cells: { Status: "In progress", Project: of("Customer interviews"), Due: 2 } },
    ]);
    const back = makeRelationTwoWay(store, tasks.databaseID, tasks.prop.Project!, "Tasks")!;
    const count = addProperty(store, projects.databaseID, "Number of tasks", "rollup")!;
    setRollup(store, projects.databaseID, count, { relationPropertyID: back, targetPropertyID: "title", function: "countAll" });
    return root;
  },
  meetings: (store) => table(store, {
    title: "Meeting notes",
    columns: { Date: { type: "date" }, Kind: { type: "select", options: [["Team", "blue"], ["Customer", "green"], ["Planning", "purple"]] }, "Follow-up": { type: "checkbox" } },
    views: [{ type: "list", name: "All meetings" }, { type: "calendar", name: "Calendar", date: "Date" }, { type: "table", name: "Table" }],
    blank: { title: "New meeting", lines: [h("Agenda"), li(), h("Decisions"), li(), h("Next steps"), todo("")] },
    rows: [
      { title: "Weekly team meeting", cells: { Date: 0, Kind: "Team", "Follow-up": true }, lines: [h("Agenda"), li("What went well"), li("What is stuck"), li("Plan for the week"), h("Decisions"), li("We answer support mails before noon."), h("Next steps"), todo("Share the plan for next week")] },
      { title: "Call with a new customer", cells: { Date: -2, Kind: "Customer" }, lines: [h("Agenda"), li("What they need"), li("What it costs"), h("Decisions"), li("Start with a small test."), h("Next steps"), todo("Send the offer")] },
      { title: "Plan the next quarter", cells: { Date: 5, Kind: "Planning" } },
    ],
  }).blockID,
  content: (store) => table(store, {
    title: "Content calendar",
    columns: { Publish: { type: "date" }, Stage: { type: "status", options: [["Idea", "default", 0], ["Writing", "blue", 1], ["Ready", "purple", 1], ["Published", "green", 2]] }, Channel: { type: "multiSelect", options: [["Blog", "blue"], ["Newsletter", "orange"], ["Video", "red"], ["Social", "pink"]] } },
    views: [{ type: "calendar", name: "Calendar", date: "Publish" }, { type: "board", name: "By stage", group: "Stage" }, { type: "table", name: "All content" }],
    blank: { title: "New post", lines: [h("In one sentence"), text(), h("Who is it for"), text(), h("Draft"), text()] },
    rows: [
      { title: "Why we started", cells: { Publish: -3, Stage: "Published", Channel: ["Blog"] } },
      { title: "Five questions we hear a lot", cells: { Publish: 1, Stage: "Ready", Channel: ["Blog", "Newsletter"] } },
      { title: "A look behind the scenes", cells: { Publish: 4, Stage: "Writing", Channel: ["Video", "Social"] } },
      { title: "What changed this month", cells: { Publish: 9, Stage: "Idea", Channel: ["Newsletter"] } },
    ],
  }).blockID,
  launch(store) {
    const root = page(store, "Product launch", [
      text("Everything for one launch in one place. Change the dates first, the rest follows from them."),
      h("The message"), ["quote", "For whom is it, what does it do, and why now? Write it in two sentences."], h("Plan"),
    ]);
    table(store, {
      title: "Launch plan", in: root,
      columns: { When: { type: "date" }, Status: { type: "status", options: PROGRESS }, Team: { type: "select", options: [["Product", "blue"], ["Marketing", "orange"], ["Support", "green"]] } },
      views: [{ type: "timeline", name: "Timeline", date: "When" }, { type: "board", name: "Board", group: "Status" }, { type: "table", name: "Table" }],
      rows: [
        { title: "Test with ten people", cells: { When: span(-4, 2), Status: "In progress", Team: "Product" } },
        { title: "Write the announcement", cells: { When: span(1, 6), Status: "Not started", Team: "Marketing" } },
        { title: "Prepare answers for support", cells: { When: span(4, 9), Status: "Not started", Team: "Support" } },
        { title: "Launch day", cells: { When: 12, Status: "Not started", Team: "Marketing" } },
      ],
    });
    lines(store, root, [h("On the day"), todo("Check that signing up works"), todo("Publish the announcement"), todo("Tell existing customers"), todo("Read and answer every reply"), h("Afterwards"), text("What worked, what did not, and what to do differently next time.")]);
    return root;
  },
  bugs(store) {
    const t = table(store, {
      title: "Bug tracker",
      columns: { Status: { type: "status", options: [["New", "default", 0], ["Confirmed", "yellow", 0], ["Fixing", "blue", 1], ["Fixed", "green", 2]] }, Severity: { type: "select", options: [["Blocks work", "red"], ["Annoying", "yellow"], ["Cosmetic", "gray"]] }, Reported: { type: "date" }, Version: { type: "text" } },
      views: [{ type: "board", name: "Board", group: "Status" }, { type: "table", name: "By severity" }],
      blank: { title: "New bug", lines: [h("What happens"), text(), h("What should happen"), text(), h("Steps"), no("")] },
      rows: [
        { title: "Export stops at large files", cells: { Status: "Fixing", Severity: "Blocks work", Reported: -3, Version: "1.4" }, lines: [h("What happens"), text("The progress bar stays at 80 percent."), h("What should happen"), text("The file is saved, or a message says why not."), h("Steps"), no("Open a file with more than 500 pages."), no("Choose Export."), no("Wait two minutes.")] },
        { title: "Search ignores accents", cells: { Status: "Confirmed", Severity: "Annoying", Reported: -1, Version: "1.4" } },
        { title: "Icon is blurry in dark mode", cells: { Status: "New", Severity: "Cosmetic", Reported: 0, Version: "1.5" } },
      ],
    });
    setSorts(store, t.view["By severity"]!, [{ propertyID: t.prop.Severity!, ascending: true }]);
    return t.blockID;
  },
  "one-on-one": (store) => page(store, "1:1 notes", [
    text("One page for all talks with one person. Add the newest talk at the top."),
    h("Next time"), todo("What is on your mind?"), todo("What gets in your way?"), todo("What did we promise last time?"),
    h("Last talk"), li("Topic, and what we agreed."), h("Promises"), todo("Mine"), todo("Yours"),
    h("Longer term"), text("What they want to learn, and what would help."),
  ]),
  decisions: (store) => table(store, {
    title: "Decision log",
    columns: { Status: { type: "status", options: [["Open", "default", 0], ["Decided", "green", 2], ["Replaced", "gray", 2]] }, Date: { type: "date" }, "Decided by": { type: "text" }, "Look again": { type: "date" } },
    views: [{ type: "table", name: "All decisions" }, { type: "board", name: "By status", group: "Status" }],
    blank: { title: "New decision", lines: [h("Question"), text(), h("Options"), li(), h("Decision and reason"), text(), h("What follows from it"), text()] },
    rows: [
      { title: "One list for all tasks", cells: { Status: "Decided", Date: -10, "Decided by": "Whole team", "Look again": 80 }, lines: [h("Question"), text("Where do tasks live?"), h("Options"), li("Everyone keeps their own list."), li("One shared list."), h("Decision and reason"), text("One shared list, because nobody could see what was already done."), h("What follows from it"), text("Tasks from meetings go straight into the list.")] },
      { title: "Fixed day without meetings", cells: { Status: "Open", Date: 0 } },
    ],
  }).blockID,
  "weekly-review": (store) => page(store, "Weekly review", [
    text("Takes about twenty minutes. Duplicate the page each week, or untick everything and start again."),
    h("Look back"), li("What am I glad about?"), li("What took longer than it should?"), li("What did I keep putting off?"),
    h("Clear up"), todo("Empty the inbox"), todo("Go through open tasks"), todo("Check the calendar for the next two weeks"), todo("Write down loose thoughts"),
    h("Three things for next week"), no("The one that matters most"), no(""), no(""),
    h("Say no to"), text("What can wait, or does not need me at all?"),
  ]),
  goals(store) {
    const t = table(store, {
      title: "Goals",
      columns: { Status: { type: "status", options: PROGRESS }, Progress: { type: "number", format: "percent" }, "Reach by": { type: "date" }, Area: { type: "select", options: [["Health", "green"], ["Work", "blue"], ["Learning", "purple"], ["Money", "yellow"]] } },
      views: [{ type: "table", name: "All goals" }, { type: "board", name: "By area", group: "Area" }, { type: "timeline", name: "Timeline", date: "Reach by" }],
      blank: { title: "New goal", lines: [h("Why it matters"), text(), h("How I will notice it is reached"), text(), h("First steps"), todo("")] },
      rows: [
        { title: "Run ten kilometres", cells: { Status: "In progress", Progress: 0.4, "Reach by": 60, Area: "Health" }, lines: [h("Why it matters"), text("More energy during the day."), h("How I will notice it is reached"), text("Ten kilometres without a break."), h("First steps"), todo("Run twice a week"), todo("Sign up for a run")] },
        { title: "Hold a talk in Spanish", cells: { Status: "In progress", Progress: 0.25, "Reach by": 120, Area: "Learning" } },
        { title: "Save three months of rent", cells: { Status: "Not started", Progress: 0, "Reach by": 180, Area: "Money" } },
      ],
    });
    setCalculation(store, t.view["All goals"]!, t.prop.Progress!, "average");
    return t.blockID;
  },
  habits(store) {
    const habits = ["Move", "Read", "Outside", "Early to bed"];
    const done = ["1101", "1110", "0111", "1011", "1110", "0100"];
    const names = (offset: number) => new Date((dayStart(today() - offset) + 978_307_200) * 1000).toLocaleDateString("en-GB", { weekday: "long" });
    const t = table(store, {
      title: "Habit tracker",
      columns: { Date: { type: "date" }, ...Object.fromEntries(habits.map((x) => [x, { type: "checkbox" }])), Note: { type: "text" } },
      views: [{ type: "table", name: "Days" }, { type: "calendar", name: "Calendar", date: "Date" }],
      rows: done.map((d, i) => ({ title: names(i), cells: { Date: -i, ...Object.fromEntries(habits.map((x, k) => [x, d[k] === "1"])) } })),
    });
    for (const x of habits) setCalculation(store, t.view.Days!, t.prop[x]!, "percentChecked");
    setSorts(store, t.view.Days!, [{ propertyID: t.prop.Date!, ascending: false }]);
    return t.blockID;
  },
  budget(store) {
    const first = startOfMonth(today()) - today();
    const t = table(store, {
      title: "Budget",
      columns: { Amount: { type: "number", format: "euro" }, Category: { type: "select", options: [["Home", "blue"], ["Food", "green"], ["Transport", "orange"], ["Fun", "pink"], ["Savings", "gray"]] }, Date: { type: "date" }, Fixed: { type: "checkbox" } },
      views: [{ type: "table", name: "Spending" }, { type: "chart", name: "By category" }],
      rows: [
        { title: "Rent", cells: { Amount: 850, Category: "Home", Date: first, Fixed: true } },
        { title: "Groceries", cells: { Amount: 64.5, Category: "Food", Date: first + 2 } },
        { title: "Train ticket", cells: { Amount: 58, Category: "Transport", Date: first, Fixed: true } },
        { title: "Cinema", cells: { Amount: 24, Category: "Fun", Date: first + 5 } },
        { title: "Put aside", cells: { Amount: 150, Category: "Savings", Date: first, Fixed: true } },
      ],
    });
    setCalculation(store, t.view.Spending!, t.prop.Amount!, "sum");
    updateChart(store, t.view["By category"]!, (c) => { c.kind = "donut"; c.xPropertyID = t.prop.Category!; c.aggregate = "sum"; c.yPropertyID = t.prop.Amount!; });
    return t.blockID;
  },
  trip(store) {
    // Montag in zwei Wochen: die Reise liegt immer vor einem.
    const start = startOfWeek(today(), 1) + 14 - today();
    const root = page(store, "Trip plan", [text("Where to, with whom, and from when to when."), h("Days")]);
    table(store, {
      title: "Itinerary", in: root,
      columns: { Date: { type: "date" }, Kind: { type: "select", options: [["Travel", "blue"], ["Stay", "purple"], ["See", "green"], ["Eat", "orange"]] }, Booked: { type: "checkbox" }, Cost: { type: "number", format: "euro" } },
      views: [{ type: "table", name: "List" }, { type: "calendar", name: "Calendar", date: "Date" }],
      rows: [
        { title: "Train to the coast", cells: { Date: start, Kind: "Travel", Booked: true, Cost: 49 } },
        { title: "Small hotel by the harbour", cells: { Date: span(start, start + 3), Kind: "Stay", Booked: true, Cost: 280 } },
        { title: "Boat trip", cells: { Date: start + 1, Kind: "See", Booked: false, Cost: 35 } },
        { title: "Dinner at the old market", cells: { Date: start + 2, Kind: "Eat", Booked: false } },
      ],
    });
    lines(store, root, [h("Packing list"), todo("Passport or ID card"), todo("Chargers"), todo("Rain jacket"), todo("Medicine"), h("Good to know"), li("Address and phone number of the hotel"), li("Emergency number")]);
    return root;
  },
  recipes: (store) => table(store, {
    title: "Recipes",
    columns: { Meal: { type: "multiSelect", options: [["Breakfast", "yellow"], ["Lunch", "green"], ["Dinner", "blue"], ["Baking", "pink"]] }, Minutes: { type: "number" }, Tried: { type: "checkbox" } },
    views: [{ type: "gallery", name: "Cards" }, { type: "table", name: "Table" }],
    blank: { title: "New recipe", lines: [h("Ingredients"), li(), h("Steps"), no("")] },
    rows: [
      { title: "Tomato soup", cells: { Meal: ["Lunch", "Dinner"], Minutes: 30, Tried: true }, lines: [h("Ingredients"), li("1 kg tomatoes"), li("1 onion"), li("2 tablespoons olive oil"), li("Salt and pepper"), h("Steps"), no("Fry the chopped onion in the oil until soft."), no("Add the tomatoes and let them simmer for 20 minutes."), no("Blend, then season.")] },
      { title: "Overnight oats", cells: { Meal: ["Breakfast"], Minutes: 5, Tried: true }, lines: [h("Ingredients"), li("50 g oats"), li("150 ml milk"), li("Fruit"), h("Steps"), no("Stir the oats into the milk."), no("Leave in the fridge overnight."), no("Add fruit in the morning.")] },
      { title: "Flatbread", cells: { Meal: ["Baking"], Minutes: 40, Tried: false }, lines: [h("Ingredients"), li("300 g flour"), li("180 ml warm water"), li("1 teaspoon salt"), h("Steps"), no("Knead everything and let it rest for 20 minutes."), no("Roll out thin."), no("Bake in a hot pan, two minutes per side.")] },
    ],
  }).blockID,
  applications: (store) => table(store, {
    title: "Job applications",
    columns: { Stage: { type: "status", options: [["Interested", "default", 0], ["Applied", "blue", 1], ["Interview", "purple", 1], ["Offer", "green", 2], ["Closed", "gray", 2]] }, Role: { type: "text" }, "Next step": { type: "date" }, Place: { type: "select", options: [["Remote", "green"], ["Office", "blue"], ["Both", "gray"]] } },
    views: [{ type: "board", name: "By stage", group: "Stage" }, { type: "calendar", name: "Next steps", date: "Next step" }, { type: "table", name: "Table" }],
    blank: { title: "New application", lines: [h("Why this one"), text(), h("Questions to ask"), li(), h("Notes from talks"), text()] },
    rows: [
      { title: "City library", cells: { Stage: "Interview", Role: "Project lead", "Next step": 2, Place: "Office" }, lines: [h("Why this one"), text("Useful work, short way."), h("Questions to ask"), li("What does the first month look like?"), li("Who decides on the budget?"), h("Notes from talks"), text("First call was friendly.")] },
      { title: "Small design studio", cells: { Stage: "Applied", Role: "Producer", "Next step": 6, Place: "Both" } },
      { title: "Solar start-up", cells: { Stage: "Interested", Role: "Operations", Place: "Remote" } },
    ],
  }).blockID,
  reading: (store) => table(store, {
    title: "Reading list",
    columns: { Status: { type: "status", options: [["Want to read", "default", 0], ["Reading", "blue", 1], ["Finished", "green", 2]] }, Kind: { type: "select", options: [["Book", "blue"], ["Article", "orange"], ["Paper", "purple"]] }, Author: { type: "text" }, Finished: { type: "date" } },
    views: [{ type: "gallery", name: "Shelf" }, { type: "board", name: "By status", group: "Status" }, { type: "table", name: "Table" }],
    blank: { title: "New title", lines: [h("In my own words"), text(), h("Worth keeping"), ["quote", ""]] },
    rows: [
      { title: "Frankenstein", cells: { Status: "Finished", Kind: "Book", Author: "Mary Shelley", Finished: -6 }, lines: [h("In my own words"), text("Making something is easy. Taking care of it is the hard part.")] },
      { title: "Walden", cells: { Status: "Reading", Kind: "Book", Author: "Henry David Thoreau" }, lines: [h("In my own words"), text("What do I really need?")] },
      { title: "The Time Machine", cells: { Status: "Want to read", Kind: "Book", Author: "H. G. Wells" }, lines: [text("Recommended by a friend.")] },
    ],
  }).blockID,
};

/** Inhalt einer fertigen Vorlage, frisch gebaut (Daten ab heute). */
export function gallerySnapshot(id: GalleryTemplateID): TemplateSnapshot {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "template" });
  const own = Object.hasOwn(BUILD, id) ? BUILD[id as OwnID] : undefined;
  const root = own ? own(store) : addStarterTemplate(store, id as Exclude<GalleryTemplateID, OwnID>);
  if (!root) throw new Error("This template no longer exists.");
  return captureTemplate(store, root, { entries: true });
}
