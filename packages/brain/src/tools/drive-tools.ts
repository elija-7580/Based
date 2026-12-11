// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „KI überall, auch schreiben“ (Elijá, 11.12.2026): das Drive in der einen Werkzeug-Schicht – damit Chat, Agenten am
// Server und MCP-Clients es gleich sehen und ändern. Auflisten, Ordner anlegen, umbenennen, verschieben, Stern,
// Papierkorb, zurückholen, eine gespeicherte Datei ablegen. Endgültig löschen fragt immer (Freigabe in Based).
// Den Inhalt lesen und Textdateien schreiben braucht die Bytes; das bauen die Hosts (`drive_read`, `drive_write_text`).
import { DriveStore, type AssetRef, type DriveItem } from "@based/core";
import { formatDriveList } from "../drive/tool.js";
import { needStr, obj, optStr, str, ToolError, type Args, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";

const ids = { type: "array", items: { type: "string" }, minItems: 1, maxItems: 200, description: "File or folder ids (from drive_list)" } as const;
const folderArg = str("Folder id (from drive_list); leave out for the top level");

export function driveTools(ctx: ToolCtx): ToolDef[] {
  const { store } = ctx;
  const drive = () => new DriveStore(store);
  const guard = <T>(f: () => T): T => {
    try { return f(); } catch (e) { throw e instanceof ToolError ? e : new ToolError(e instanceof Error ? e.message : String(e)); }
  };
  const items = (a: Args): DriveItem[] => {
    const d = drive();
    return (a.ids as string[]).map((id) => d.item(id) ?? (() => { throw new ToolError(`No file or folder with id ${id} (drive_list shows them).`); })());
  };
  const names = (list: readonly DriveItem[]) => list.slice(0, 5).map((it) => `“${it.name}”`).join(", ") + (list.length > 5 ? ` and ${list.length - 5} more` : "");
  return [
    {
      group: "files", write: false,
      spec: {
        name: "drive_list",
        description: "Files and folders in the user's Drive: name, id, kind, size and the folder they are in. Without arguments: the top level. folder: what is in that folder. query: everything whose name contains the words, in any folder. drive_read reads a file's content.",
        inputSchema: obj({ folder: str("Folder id"), query: str("Words to find in file and folder names"), limit: { type: "integer", minimum: 1, maximum: 200, description: "Max items (default 50)" } }),
      },
      run: (a) => {
        const r = formatDriveList(drive().snapshot(), { folder: optStr(a, "folder"), query: optStr(a, "query"), limit: typeof a.limit === "number" ? a.limit : undefined });
        if (r.isError) throw new ToolError(r.text);
        return r.text;
      },
    },
    {
      group: "files", write: true,
      spec: { name: "drive_create_folder", description: "Create a folder in the Drive (at the top level or inside another folder).", inputSchema: obj({ name: str("Folder name"), parent: folderArg }, ["name"]) },
      run: (a) => guard(() => {
        const parent = optStr(a, "parent");
        const f = drive().createFolder(needStr(a, "name"), parent ? { parentID: parent } : {});
        return `Created folder “${f.name}” (id: ${f.id}).`;
      }),
    },
    {
      group: "files", write: true,
      spec: { name: "drive_rename", description: "Rename a Drive file or folder. Keep the file extension unless the user wants another.", inputSchema: obj({ id: str("File or folder id"), name: str("New name") }, ["id", "name"]) },
      run: (a) => guard(() => {
        const d = drive(), id = needStr(a, "id");
        const before = d.item(id)?.name;
        const it = d.rename(id, needStr(a, "name"));
        return `Renamed “${before}” to “${it.name}”.`;
      }),
    },
    {
      group: "files", write: true,
      spec: { name: "drive_move", description: "Move Drive files and folders into a folder (or to the top level without folder).", inputSchema: obj({ ids, folder: folderArg }, ["ids"]) },
      run: (a) => guard(() => {
        const list = items(a), folder = optStr(a, "folder");
        const n = drive().move(list.map((it) => it.id), folder);
        const to = folder ? `“${drive().item(folder)?.name}”` : "the top level";
        return n ? `Moved ${names(list)} to ${to}.` : `Already in ${to}; nothing moved.`;
      }),
    },
    {
      group: "files", write: true,
      spec: { name: "drive_star", description: "Star or unstar Drive files and folders (starred ones show under Starred).", inputSchema: obj({ ids, on: { type: "boolean", description: "true stars, false removes the star (default true)" } }, ["ids"]) },
      run: (a) => guard(() => {
        const list = items(a), on = a.on !== false;
        drive().star(list.map((it) => it.id), on);
        return `${on ? "Starred" : "Unstarred"} ${names(list)}.`;
      }),
    },
    {
      group: "files", write: true,
      spec: { name: "drive_trash", description: "Move Drive files and folders to the Drive's Trash (a folder takes its content along). drive_restore brings them back.", inputSchema: obj({ ids }, ["ids"]) },
      run: (a) => guard(() => {
        const list = items(a);
        drive().trash(list.map((it) => it.id));
        return `Moved to the Trash: ${names(list)}.`;
      }),
    },
    {
      group: "files", write: true,
      spec: { name: "drive_restore", description: "Bring Drive files and folders back from the Trash (to their folder, or to the top level if it is gone).", inputSchema: obj({ ids }, ["ids"]) },
      run: (a) => guard(() => {
        const list = items(a);
        const n = drive().restore(list.map((it) => it.id));
        return n ? `Restored ${names(list)}.` : "Nothing to restore: none of them is in the Trash.";
      }),
    },
    {
      group: "files", write: true, destructive: true,
      ask: (a) => {
        const list = items(a);
        const live = list.filter((it) => it.trashedAt === undefined);
        if (live.length) throw new ToolError(`${names(live)} ${live.length === 1 ? "is" : "are"} not in the Trash. Move ${live.length === 1 ? "it" : "them"} there first (drive_trash).`);
        return `Delete forever from Drive: ${names(list)}`;
      },
      spec: { name: "drive_delete_forever", description: "Delete Drive files and folders in the Trash for good. Never runs on its own: it asks the user in Based and runs only after they allow it.", inputSchema: obj({ ids }, ["ids"]) },
      run: (a) => guard(() => {
        const list = items(a);
        drive().deleteForever(list.map((it) => it.id));
        return `Deleted for good: ${names(list)}.`;
      }),
    },
    {
      group: "files", write: true,
      spec: {
        name: "drive_add_file",
        description: "Put a file that is already in the workspace's file storage into the Drive: a ref from list_files or upload_file (based-asset:… or the bare id). With id it replaces the content of that Drive file instead (name and folder stay). drive_write_text writes a text or Markdown file directly.",
        inputSchema: obj({ ref: str("File ref"), name: str("Name in the Drive, with extension (default: the stored name)"), folder: folderArg, id: str("Existing Drive file whose content to replace") }, ["ref"]),
      },
      run: (a) => guard(() => {
        const raw = needStr(a, "ref").trim();
        const id = raw.startsWith("based-asset:") ? raw.slice("based-asset:".length) : raw;
        const info = ctx.fileInfo(id, undefined) ?? ctx.fileInfo(raw, undefined);
        if (!info) throw new ToolError(`No stored file with ref ${raw} (list_files shows them; upload_file stores a new one).`);
        const asset: AssetRef = { id, name: info.name, ...(info.size ? { size: info.size } : {}), ...(info.mime ? { mime: info.mime } : {}) };
        const target = optStr(a, "id");
        if (target) {
          const f = drive().replaceContent(target, asset);
          return `Replaced the content of “${f.name}” (id: ${f.id}).`;
        }
        const folder = optStr(a, "folder"), name = optStr(a, "name");
        const f = drive().addFile(asset, { ...(folder ? { folderID: folder } : {}), ...(name ? { name } : {}) });
        return `Added “${f.name}” to the Drive (id: ${f.id}).`;
      }),
    },
  ];
}
