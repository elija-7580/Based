// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fertige Apps zum Anpassen. „Sales“ setzt auf People, Companies und den Pipelines auf, die es schon gibt; „Team“ legt
// drei gewöhnliche Datenbanken auf einer Seite „Team“ an. Beides bleibt, wenn man die App löscht.
import {
  FIRST_KEY, TITLE_PROPERTY_ID, ZERO_STAMP, dbops, keysBetween, makeBlock, createPage,
  type Database, type DatabaseView, type PropertySchema, type WorkspaceStore,
} from "@based/core";
import { createPipeline, listPipelines, P } from "../crm/customers.js";
import type { NewAppBlock } from "./edit.js";
import type { AppInfo } from "./model.js";

export const APP_PRESETS = ["blank", "sales", "team"] as const;
export type AppPreset = (typeof APP_PRESETS)[number];

export interface AppPlan {
  name: string;
  icon: string;
  pages: { name: string; list?: string; blocks: NewAppBlock[] }[];
  /** Feinheiten der Ansichten, sobald es sie gibt. */
  finish?: (app: AppInfo) => void;
}

const id = () => crypto.randomUUID().toUpperCase();
const half = (x: Omit<NewAppBlock, "width">): NewAppBlock => ({ ...x, width: "half" });
const full = (x: Omit<NewAppBlock, "width">): NewAppBlock => ({ ...x, width: "full" });
/** Was zu einer Person oder Firma gehört, überall in derselben Reihenfolge. */
const around: NewAppBlock[] = [half({ kind: "mail" }), half({ kind: "calendar", title: "Meetings" }), half({ kind: "tasks" }), half({ kind: "notes" })];

function sales(store: WorkspaceStore): AppPlan {
  const deals = (listPipelines(store).find((p) => p.tracks === "company") ?? createPipeline(store, "Deals", "company")).id;
  return {
    name: "Sales", icon: "buildings",
    pages: [
      { name: "Companies", list: "companies", blocks: [half({ kind: "details" }), half({ kind: "database", databaseID: deals, view: "list", title: "Deals" }), half({ kind: "database", databaseID: "people", view: "list", title: "People" }), ...around] },
      { name: "People", list: "people", blocks: [half({ kind: "details" }), ...around] },
      { name: "Pipeline", blocks: [full({ kind: "database", databaseID: deals, view: "board", title: "Pipeline" })] },
      { name: "Numbers", blocks: [half({ kind: "chart", databaseID: deals, title: "Deals by stage" }), half({ kind: "chart", databaseID: deals, title: "Revenue by stage" }), full({ kind: "database", databaseID: deals, view: "calendar", title: "Close dates" })] },
      { name: "New lead", blocks: [full({ kind: "form", databaseID: deals, title: "New lead" })] },
    ],
    finish: (app) => {
      const revenue = app.pages[3]?.blocks[1]?.viewBlockID;
      const v = revenue ? dbops.viewsForBlock(store, revenue)[0] : undefined;
      if (v) dbops.updateChart(store, v.id, (c) => { c.aggregate = "sum"; c.yPropertyID = P.revenue; });
    },
  };
}

const options = (...list: [string, string][]) => list.map(([name, color]) => ({ id: id(), name, color }));

/** Gewöhnliche Datenbankseite mit eigenen Spalten. */
function database(store: WorkspaceStore, o: { parent: string; title: string; databaseID: string; properties: PropertySchema[]; sk: string; views: [string, string][] }) {
  const t = store.now(), blockID = id();
  store.transact("New database", (tx) => {
    const db: Database = { id: o.databaseID, blockID, title: o.title, properties: [{ id: TITLE_PROPERTY_ID, name: "Name", type: "title" }, ...o.properties], createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP } };
    tx.put({ kind: "database", data: db });
    const keys = keysBetween(o.views.length, undefined, undefined);
    const views = o.views.map(([type, name], i): DatabaseView => {
      const v: DatabaseView = { id: id(), databaseID: o.databaseID, blockID, name, type, sortKey: keys[i] ?? FIRST_KEY, createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP } };
      const group = o.properties.find((p) => p.type === "select"), date = o.properties.find((p) => p.type === "date");
      if (type === "board" && group) v.groupBy = { propertyID: group.id };
      if (type === "calendar" && date) v.datePropertyID = date.id;
      return v;
    });
    for (const v of views) tx.put({ kind: "view", data: v });
    tx.put({ kind: "block", data: makeBlock({ id: blockID, type: "databasePage", parent: "b:" + o.parent, sk: o.sk, props: { databaseID: o.databaseID, viewIDs: views.map((v) => v.id) }, createdBy: store.userID ?? undefined }, t) });
  });
}

function team(store: WorkspaceStore): AppPlan {
  const page = createPage(store, { title: "Team" });
  const members = id(), timeOff = id(), checkIns = id();
  const status = id(), role = id(), dept = id(), manager = id(), reports = id(), offOf = id(), offs = id(), talkOf = id(), talks = id();
  const [k1, k2, k3] = keysBetween(3, undefined, undefined);
  database(store, {
    parent: page, title: "Team members", databaseID: members, sk: k1!, views: [["table", "Everyone"], ["board", "By status"]],
    properties: [
      { id: role, name: "Role", type: "text" },
      { id: status, name: "Status", type: "select", options: options(["Active", "green"], ["Onboarding", "blue"], ["On leave", "yellow"], ["Left", "gray"]) },
      { id: dept, name: "Department", type: "select", options: options(["Product", "purple"], ["Engineering", "blue"], ["Sales", "orange"], ["Operations", "green"]) },
      { id: id(), name: "Email", type: "email" }, { id: id(), name: "Phone", type: "phone" }, { id: id(), name: "Start date", type: "date" }, { id: id(), name: "Location", type: "text" },
      { id: manager, name: "Manager", type: "relation", relation: { databaseID: members, syncedPropertyID: reports, limitOne: true } },
      { id: reports, name: "Direct reports", type: "relation", relation: { databaseID: members, syncedPropertyID: manager } },
      { id: offs, name: "Time off", type: "relation", relation: { databaseID: timeOff, syncedPropertyID: offOf } },
      { id: talks, name: "Check-ins", type: "relation", relation: { databaseID: checkIns, syncedPropertyID: talkOf } },
    ],
  });
  database(store, {
    parent: page, title: "Time off", databaseID: timeOff, sk: k2!, views: [["table", "All time off"], ["calendar", "Calendar"]],
    properties: [
      { id: offOf, name: "Person", type: "relation", relation: { databaseID: members, syncedPropertyID: offs, limitOne: true } },
      { id: id(), name: "Approval", type: "select", options: options(["Requested", "yellow"], ["Approved", "green"], ["Declined", "red"]) },
      { id: id(), name: "Dates", type: "date" },
      { id: id(), name: "Type", type: "select", options: options(["Vacation", "blue"], ["Sick", "red"], ["Parental", "purple"], ["Other", "gray"]) },
    ],
  });
  database(store, {
    parent: page, title: "Check-ins", databaseID: checkIns, sk: k3!, views: [["table", "All check-ins"]],
    properties: [
      { id: talkOf, name: "Person", type: "relation", relation: { databaseID: members, syncedPropertyID: talks, limitOne: true } },
      { id: id(), name: "Type", type: "select", options: options(["1:1", "blue"], ["Review", "purple"], ["Onboarding", "green"]) },
      { id: id(), name: "Date", type: "date" }, { id: id(), name: "Next step", type: "text" }, { id: id(), name: "Done", type: "checkbox" },
    ],
  });
  return {
    name: "Team", icon: "teamspace",
    pages: [
      { name: "People", list: members, blocks: [half({ kind: "details" }), half({ kind: "database", databaseID: timeOff, view: "list", title: "Time off" }), half({ kind: "database", databaseID: checkIns, view: "list", title: "Check-ins" }), ...around] },
      { name: "Directory", blocks: [full({ kind: "database", databaseID: members, view: "board", title: "Everyone" })] },
      { name: "Time off", blocks: [full({ kind: "database", databaseID: timeOff, view: "calendar", title: "Who is away" }), full({ kind: "database", databaseID: timeOff, view: "table", title: "Requests" })] },
      { name: "Check-ins", blocks: [full({ kind: "database", databaseID: checkIns, view: "table", title: "Check-ins" })] },
      { name: "Request time off", blocks: [full({ kind: "form", databaseID: timeOff, title: "Request time off" })] },
    ],
  };
}

export function buildPreset(store: WorkspaceStore, preset: AppPreset): AppPlan {
  if (preset === "sales") return sales(store);
  if (preset === "team") return team(store);
  return { name: "New app", icon: "apps", pages: [{ name: "Overview", blocks: [] }] };
}
