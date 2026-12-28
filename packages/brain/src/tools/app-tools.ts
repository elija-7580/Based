// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Apps für Agenten (Elijá 28.12.2026: „komplett für 'n Agent zugänglich“): lesen, anlegen, umbauen, löschen – über
// dieselben Schritte wie die Oberfläche (apps/edit.ts). Den Inhalt eines Datenbank-Bausteins ändert ein Agent mit den
// Datenbank-Werkzeugen, Filter und Spalten seiner Ansicht mit `update_view` (die Kennung steht in `app_get`).
import { dbops, type JSONValue } from "@based/core";
import {
  APP_BLOCK_KINDS, APP_ICONS, APP_PRESETS, APP_SOURCES, APP_VIEWS, APP_WIDTHS, appInfo, changeApp, deletedApps, followRelation, listApps, liveDatabase,
  type AppBlock, type AppEdit, type AppInfo, type AppPreset, type NewAppBlock,
} from "../app-builder/index.js";
import { didYouMean, needStr, obj, optStr, str, ToolError, type Args, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";

const DATABASE = `Database id (list_databases), or ${APP_SOURCES.join(", ")} for Based's own lists`;
const blockFields: Record<string, JSONValue> = {
  kind: { type: "string", enum: [...APP_BLOCK_KINDS, "form", "chart"], description: "database = a view of a database; form and chart are database views too; details = the selected row's properties; mail, calendar and tasks belong to the selected row; notes = its page text" },
  database: str(DATABASE), view: { type: "string", enum: [...APP_VIEWS], description: "How a database block starts (default table)" },
  title: str("Heading; left out, the block is named after what it shows"), width: { type: "string", enum: [...APP_WIDTHS] },
  follow: { type: "boolean", description: "false: always show everything instead of the row selected in the page's list" },
};
const EDITS = ["rename", "icon", "add_page", "update_page", "move_page", "remove_page", "add_block", "update_block", "move_block", "remove_block"] as const;

export function appTools(ctx: ToolCtx): ToolDef[] {
  const { store } = ctx;
  const guard = <T>(f: () => T): T => { try { return f(); } catch (e) { throw e instanceof ToolError ? e : new ToolError(e instanceof Error ? e.message : String(e)); } };
  const find = (ref: string): AppInfo => {
    const apps = listApps(store), low = ref.trim().toLowerCase();
    const hits = apps.filter((a) => a.id.toLowerCase() === low || a.name.toLowerCase() === low);
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) throw new ToolError(`Several apps are called “${ref}”. Use the id: ${hits.map((a) => a.id).join(", ")}.`);
    const near = didYouMean(ref, apps.map((a) => a.name));
    throw new ToolError(`No app “${ref}”.${near ? ` Did you mean ${near}?` : ""} apps_list shows them.`);
  };
  const dbName = (id: string | undefined) => { const db = liveDatabase(store, id); return db ? ctx.title(db.blockID) : "deleted database"; };
  const blockLine = (a: AppInfo, b: AppBlock, list: string | undefined) => {
    const facts = [b.title ? `“${b.title}”` : "", b.width ?? "half"];
    if (b.kind === "database") {
      const view = b.viewBlockID ? dbops.viewsForBlock(store, b.viewBlockID)[0] : undefined;
      facts.push(`${dbName(b.databaseID)} (database id: ${b.databaseID})`, view ? `${view.type} view (view id: ${view.id})` : "view is missing");
      const rel = list && b.follow !== false ? followRelation(store.databases.get(b.databaseID ?? ""), b, list) : undefined;
      if (rel) facts.push(`follows the list through “${rel.name}”`);
    } else if (list && b.follow !== false) facts.push("follows the list");
    return `  - ${b.kind} (block id: ${b.id}) — ${facts.filter(Boolean).join(" · ")}`;
  };
  const card = (a: AppInfo) => [
    `App: ${a.name} (id: ${a.id}, icon: ${a.icon})`,
    ...a.pages.flatMap((p) => [`- Page “${p.name}” (page id: ${p.id})${p.list ? ` — list: ${dbName(p.list.databaseID)}` : ""}`, ...(p.blocks.length ? p.blocks.map((b) => blockLine(a, b, p.list?.databaseID)) : ["  - no blocks yet"])]),
    ...(a.pages.length ? [] : ["- no pages yet"]),
  ].join("\n");
  const blockOf = (x: Args): NewAppBlock => ({
    kind: needStr(x, "kind"), ...(x.database !== undefined ? { databaseID: String(x.database) } : {}), ...(x.view !== undefined ? { view: String(x.view) } : {}),
    ...(x.title !== undefined ? { title: String(x.title) } : {}), ...(x.width !== undefined ? { width: String(x.width) } : {}), ...(typeof x.follow === "boolean" ? { follow: x.follow } : {}),
  });
  const blocksOf = (v: unknown): NewAppBlock[] => (Array.isArray(v) ? (v as Args[]).map(blockOf) : []);
  const editOf = (x: Args): AppEdit => {
    const at = typeof x.position === "number" ? x.position : undefined;
    switch (x.do) {
      case "rename": return { do: "rename", name: needStr(x, "name") };
      case "icon": return { do: "icon", icon: needStr(x, "icon") };
      case "add_page": return { do: "addPage", name: needStr(x, "name"), ...(optStr(x, "list") ? { list: optStr(x, "list")! } : {}), blocks: blocksOf(x.blocks), ...(at !== undefined ? { at } : {}) };
      case "update_page": return { do: "page", pageID: needStr(x, "page"), ...(x.name !== undefined ? { name: String(x.name) } : {}), ...(x.list !== undefined ? { list: String(x.list) || null } : {}) };
      case "move_page": return { do: "movePage", pageID: needStr(x, "page"), to: at ?? Infinity };
      case "remove_page": return { do: "removePage", pageID: needStr(x, "page") };
      case "add_block": return { do: "addBlock", pageID: needStr(x, "page"), ...blockOf(x), ...(at !== undefined ? { at } : {}) };
      case "update_block": {
        const { kind: _kind, ...rest } = blockOf({ kind: "database", ...x });
        return { do: "block", blockID: needStr(x, "block"), ...rest };
      }
      case "move_block": return { do: "moveBlock", blockID: needStr(x, "block"), ...(optStr(x, "page") ? { pageID: optStr(x, "page")! } : {}), to: at ?? Infinity };
      case "remove_block": return { do: "removeBlock", blockID: needStr(x, "block") };
      default: throw new ToolError(`Unknown edit “${String(x.do)}”. Use ${EDITS.join(", ")}.`);
    }
  };
  const appArg = str("App id or name (apps_list)");
  const pageSchema = obj({ name: str("Page name"), list: str(`List on the left; everything on the page follows its selected row. ${DATABASE}`), blocks: { type: "array", maxItems: 24, items: obj(blockFields, ["kind"]) } }, ["name"]);
  return [
    {
      group: "databases", write: false,
      spec: { name: "apps_list", description: "The user's own apps (sidebar → Apps): name, id and pages. An app combines views of databases, mail, calendar, tasks and notes on pages, for example a CRM. app_get shows one in full.", inputSchema: obj({}) },
      run: () => {
        const apps = listApps(store), gone = deletedApps(store);
        return [...(apps.length ? apps.map((a) => `- ${a.name} (id: ${a.id}) — ${a.pages.map((p) => p.name).join(", ") || "no pages yet"}`) : ["No apps yet. app_create makes one."]),
          ...(gone.length ? ["", "Deleted (app_delete with restore brings one back):", ...gone.map((a) => `- ${a.name} (id: ${a.id})`)] : [])].join("\n");
      },
    },
    {
      group: "databases", write: false,
      spec: { name: "app_get", description: "One app in full: its pages, the list each page follows, and every block with its database, view and ids. Read it before app_edit. Rows are read with query_database; filters and columns of a block are its view (update_view with the view id).", inputSchema: obj({ app: appArg }, ["app"]) },
      run: (a) => card(find(needStr(a, "app"))),
    },
    {
      group: "databases", write: true,
      spec: {
        name: "app_create",
        description: "Create an app in the sidebar. preset sales = CRM on the existing companies, people and pipelines; team = people management with time off and check-ins; blank = empty. Or describe your own with pages. A page with a list shows its rows on the left, and blocks follow the selected row (a database block needs a relation to the list's database).",
        inputSchema: obj({ name: str("App name"), icon: { type: "string", enum: [...APP_ICONS] }, preset: { type: "string", enum: [...APP_PRESETS] }, pages: { type: "array", maxItems: 20, items: pageSchema, description: "Your own pages (instead of a preset)" } }),
      },
      run: (a) => guard(() => {
        const pages = Array.isArray(a.pages) ? (a.pages as Args[]) : [];
        const preset = optStr(a, "preset") as AppPreset | undefined;
        if (pages.length && preset && preset !== "blank") throw new ToolError("Use a preset or your own pages, not both. Change a preset afterwards with app_edit.");
        if (!preset && !optStr(a, "name")) throw new ToolError("Give the app a name, or choose a preset.");
        const { id } = changeApp(store, { op: "create", ...(optStr(a, "name") ? { name: optStr(a, "name")! } : {}), ...(optStr(a, "icon") ? { icon: optStr(a, "icon")! } : {}), ...(preset ? { preset } : {}) });
        if (pages.length) {
          const first = appInfo(store, id)!.pages[0]!.id;
          changeApp(store, { op: "edit", id, edits: [...pages.map((p): AppEdit => editOf({ ...p, do: "add_page" })), { do: "removePage", pageID: first }] });
        }
        return `Created.\n${card(appInfo(store, id)!)}`;
      }),
    },
    {
      group: "databases", write: true,
      spec: {
        name: "app_edit",
        description: "Change an app with a list of steps, applied in order as one undo step: rename (name), icon (icon), add_page (name, list, blocks), update_page (page, name, list; list \"\" removes it), move_page (page, position), remove_page (page), add_block (page, kind …), update_block (block, title, width, follow, database, view), move_block (block, page, position), remove_block (block). Removing a block or page never deletes data. Ids come from app_get.",
        inputSchema: obj({
          app: appArg,
          edits: { type: "array", minItems: 1, maxItems: 50, items: obj({ do: { type: "string", enum: [...EDITS] }, page: str("Page id"), block: str("Block id"), name: str("New name"), icon: { type: "string", enum: [...APP_ICONS] }, list: str(DATABASE), position: { type: "integer", minimum: 0, description: "Place among its siblings, 0 = first; left out: last" }, blocks: { type: "array", maxItems: 24, items: obj(blockFields, ["kind"]) }, ...blockFields }, ["do"]) },
        }, ["app", "edits"]),
      },
      run: (a) => guard(() => {
        const app = find(needStr(a, "app"));
        changeApp(store, { op: "edit", id: app.id, edits: (a.edits as Args[]).map(editOf) });
        return `Changed.\n${card(appInfo(store, app.id)!)}`;
      }),
    },
    {
      group: "databases", write: true, destructive: true,
      spec: { name: "app_delete", description: "Delete an app (its databases, rows, mail and events stay) or, with restore, bring a deleted one back.", inputSchema: obj({ app: appArg, restore: { type: "boolean", description: "Bring back a deleted app (by id)" } }, ["app"]) },
      run: (a) => guard(() => {
        const ref = needStr(a, "app");
        if (a.restore === true) {
          const gone = deletedApps(store).find((x) => x.id === ref || x.name.toLowerCase() === ref.toLowerCase());
          if (!gone) throw new ToolError(`No deleted app “${ref}”.`);
          changeApp(store, { op: "restore", id: gone.id });
          return `Restored “${gone.name}” (id: ${gone.id}).`;
        }
        const app = find(ref);
        changeApp(store, { op: "remove", id: app.id });
        return `Deleted “${app.name}”. Its data stays. Bring it back with app_delete {"app": "${app.id}", "restore": true}.`;
      }),
    },
  ];
}
