// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erfundener Export samt Beschreibung für den Import ohne Token: Tafel, Diagramm, gefilterte Verweise, eine leere Zeile
// ohne Datei und eine Datenbank, die in der Beschreibung fehlt.
import type { JSONValue } from "@based/core";
import { dbNamed, describeWorld, jsonl, lineFor, view, where, type DLine } from "../../../packages/core/test/fixtures/notion-description.js";
import { dashed, htmlExport, labWorld, nestedZip } from "../../../packages/core/test/fixtures/notion-real-export.js";

export function describedLab(): { zip: Uint8Array; text: string; lines: DLine[]; ids: Record<"hq" | "notes" | "projects" | "tasks" | "alpha" | "beta" | "milestones" | "activeView" | "emptyRow", string>; titles: string[] } {
  const w = labWorld();
  const projects = dbNamed(w, "Projects"), tasks = dbNamed(w, "Tasks"), milestones = dbNamed(w, "Milestones");
  const hq = [...w.pages.values()].find((p) => p.title === "Lab HQ")!, notes = [...w.pages.values()].find((p) => p.title === "Meeting notes")!;
  const active = hq.body.find((b) => b.t === "linked")!.id;
  const empty = tasks.rows.find((r) => r.title === "Compare suppliers")!.id;
  const files = htmlExport(w, { folderIDs: true, viewCSV: true });
  for (const k of Object.keys(files)) if (k.endsWith(`${empty}.html`)) delete files[k];
  const lines = describeWorld(w).filter((l) => l.id !== dashed(milestones.id));
  lineFor(lines, projects.id).views = [
    view(projects.id, projects, 0, { name: "Board", type: "board", groupBy: { property: "Status", propertyType: "status" }, displayProperties: ["Name", "Tags", "Budget"] }),
    view(projects.id, projects, 1, { name: "All projects", displayProperties: ["Name", "Status", "Tags", "Timeline", "Budget", "Tasks", "Score"], columnWidths: { Name: 220 } }),
    view(projects.id, projects, 2, { name: "Costs", type: "chart", chartConfig: { type: "column", chartFormat: { colorTheme: "red", height: "medium" }, dataConfig: { type: "groups_reducer",
      groupBy: { property: "Status", propertyType: "status", sort: { type: "manual" } }, aggregationConfig: { aggregation: { aggregator: "sum", property: "Budget" }, seriesFormat: { displayType: "column" } } } } }),
  ];
  lineFor(lines, active).views = [view(active, projects, 0, { name: "Active projects", displayProperties: ["Name", "Status", "Tags"],
    simpleFilters: [{ id: "f1", filter: where("Status", "status", "status_is", "is_group", "In progress") }], sorts: [{ property: "Name", direction: "descending" }] as JSONValue })];
  return { zip: nestedZip(files), text: jsonl(lines), lines, titles: ["Lab HQ", "Buy reagents", "Compare suppliers", "Projects", "Milestones"],
    ids: { hq: dashed(hq.id), notes: dashed(notes.id), projects: dashed(projects.id), tasks: dashed(tasks.id), milestones: dashed(milestones.id), activeView: dashed(active), emptyRow: dashed(empty),
      alpha: dashed(projects.rows[0]!.id), beta: dashed(projects.rows[1]!.id) } };
}
