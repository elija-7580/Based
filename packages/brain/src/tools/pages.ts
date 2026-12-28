// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Seiten: suchen, lesen, auflisten, anlegen, schreiben (Markdown), umbenennen, verschieben, duplizieren, Papierkorb,
// Favoriten, Backlinks. Jedes Schreib-Werkzeug ist eine Transaktion (ein Undo-Schritt, alles oder nichts).
import {
  heldBacklinks, heldWorkspaceFiles, addStarterTemplate, COVER_COLOR_IDS, COVER_GRADIENT_COUNT, COVER_HEIGHT_MAX, COVER_HEIGHT_MIN, ICON_COLORS, parsePhosphorIcon, phosphorIcon, sectionOf, setCoverHeight, setCoverPosition,
  setPageCover, setPageFormat, setPageIcon, setPageIconImage, STARTER_TEMPLATES, type InsertPosition, type PageCoverValue, type PageDestination, type StarterTemplateID,
  duplicatePages, putMarkdownBlocks, insertPage, isBoardPage, isPageLike, isTrashed, keyOf, MarkdownImporter, movePages, pageLocation, PRIVATE, replaceInRichText, restorePages, setFavorite, sortKeys,
  trashedPages, trashPages, deleteForever, emptyTrash, plainText, type Block, type WorkspaceStore,
} from "@based/core";
import { trashedProjects } from "../agents/projectTrash.js";
import { bool, limitSchema, needStr, obj, offsetSchema, optNum, optStr, pageID, pagedBy, S, str, ToolError, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";
import { FORM_TEXT, isFormAnswer } from "../formText.js";
import { sectionFrom, sectionName } from "./workspace.js";

const ID = { page_id: "id" };

/** Was im Papierkorb liegt, in Worten: Seiten und Projekte (die sind beim Leeren genauso weg). */
function inTrash(store: WorkspaceStore): string {
  const pages = trashedPages(store).filter(isPageLike).length, projects = trashedProjects(store).length;
  return [...(pages || !projects ? [`${pages} page${pages === 1 ? "" : "s"}`] : []), ...(projects ? [`${projects} project${projects === 1 ? "" : "s"}`] : [])]
    .join(" and ").replace(/^0 pages$/, "");
}

export function pageTools(ctx: ToolCtx): ToolDef[] {
  const { store } = ctx;

  /** Alle Seiten und Zeilen unter einer Seite bzw. Datenbank (für `search` ohne Suchwort mit `within`). */
  const descendants = (root: string): string[] => {
    const out: string[] = [];
    const dbOf = new Map([...store.databases.values()].map((d) => [d.blockID, d.id] as const));
    const db = dbOf.get(root) ?? (store.databases.has(root) ? root : undefined);
    const stack = ["b:" + root, ...(db ? ["d:" + db] : [])];
    for (let n = 0; stack.length && n < 200_000; n++) {
      const parent = stack.pop()!;
      for (const id of store.children(parent)) {
        out.push(id);
        stack.push("b:" + id);
        const inner = dbOf.get(id);
        if (inner) stack.push("d:" + inner);
      }
    }
    return out;
  };

  /** Inhaltsblöcke einer Seite in Dokumentreihenfolge, ohne Unterseiten und deren Inhalt. */
  const contentBlocks = (page: string): Block[] => {
    const out: Block[] = [];
    const visit = (parent: string) => {
      for (const id of store.children(parent)) {
        const b = store.blocks.get(id);
        if (!b || isPageLike(b)) continue;
        out.push(b);
        visit("b:" + id);
      }
    };
    visit("b:" + page);
    return out;
  };

  return [
    {
      group: "pages", write: false,
      spec: {
        name: "search",
        description:
          "Find pages and database rows by title, text or row values (incl. related rows, people, options); typos are fine. " +
          "Returns ids, location and a snippet. `within`: below one page or database; `title_only`: titles. " +
          "Without query: lists pages (`sort`; `duplicates`: same title). Connections: `backlinks`.",
        inputSchema: obj({
          query: { type: "string", minLength: 1 }, limit: limitSchema, within: S, title_only: { type: "boolean" },
          kind: { type: "string", enum: ["page", "row", "database", "board"], description: "Only this kind" },
          edited_after: str("YYYY-MM-DD"), edited_before: str("YYYY-MM-DD"),
          sort: { type: "string", enum: ["relevance", "edited", "created", "title"] },
          duplicates: { type: "boolean" },
        }),
      },
      run: (a) => {
        const limit = Math.max(1, optNum(a, "limit", 20));
        const within = optStr(a, "within");
        const swift = (k: string) => {
          const v = optStr(a, k);
          if (v === undefined) return undefined;
          const t = Date.parse(v);
          if (Number.isNaN(t)) throw new ToolError(`${k} must be a date like 2026-11-20`);
          return t / 1000 - 978_307_200;
        };
        const after = swift("edited_after"), before = swift("edited_before");
        const kind = optStr(a, "kind");
        const isKind = (b: Block) => kind === undefined || (kind === "row" ? b.parent.startsWith("d:") : kind === "database" ? b.type === "databasePage" || [...store.databases.values()].some((d) => d.blockID === b.id) : kind === "board" ? isBoardPage(b) : !b.parent.startsWith("d:") && b.type === "page");
        const filters = { ...(a.title_only === true ? { titleOnly: true } : {}), ...(within ? { inPage: within } : {}), ...(after !== undefined ? { editedAfter: after } : {}), ...(before !== undefined ? { editedBefore: before + 86_400 } : {}) };
        const query = optStr(a, "query")?.trim();
        const sort = optStr(a, "sort") ?? (query ? "relevance" : "edited");
        const where = (id: string, b: Block) => { const w = pageLocation(store, id); return w ? ` · ${b.parent.startsWith("d:") ? "row in" : "in"} ${w}` : ""; };
        const titleOf = (b: Block) => plainText(b.text ?? []).trim();
        // Ohne Suchwort (oder mit Sortierung/Dubletten): Liste wie die Library, gefiltert und sortiert
        if (!query || a.duplicates === true || sort !== "relevance") {
          const below = within ? new Set(descendants(within)) : undefined;
          const hits = query ? new Set(ctx.search(query, 2000, filters).map((h) => h.pageID)) : undefined;
          let pages = [...store.blocks.values()].filter((b) => isPageLike(b) && !isTrashed(store, b.id) && isKind(b) && (!below || below.has(b.id)) && (!hits || hits.has(b.id))
            && (after === undefined || b.updatedAt >= after) && (before === undefined || b.updatedAt < before + 86_400));
          if (a.duplicates === true) {
            const byTitle = new Map<string, Block[]>();
            for (const b of pages) { const t = titleOf(b).toLowerCase(); if (t) byTitle.set(t, [...(byTitle.get(t) ?? []), b]); }
            const groups = [...byTitle.values()].filter((g) => g.length > 1).sort((x, y) => y.length - x.length);
            if (!groups.length) return "No duplicate titles.";
            return groups.slice(0, limit).map((g) => `“${titleOf(g[0]!)}” (${g.length}×):\n${g.map((b) => `${ctx.line(b.id)}${where(b.id, b)}`).join("\n")}`).join("\n\n");
          }
          const cmp: Record<string, (x: Block, y: Block) => number> = {
            edited: (x, y) => y.updatedAt - x.updatedAt, relevance: (x, y) => y.updatedAt - x.updatedAt,
            created: (x, y) => y.createdAt - x.createdAt, title: (x, y) => titleOf(x).localeCompare(titleOf(y)),
          };
          pages = pages.sort(cmp[sort]);
          const out = pages.slice(0, limit).map((b) => `${ctx.line(b.id)}${where(b.id, b)}`);
          return out.length ? out.join("\n") + (pages.length > limit ? `\n… ${pages.length - limit} more (raise limit or narrow with kind, within, dates)` : "") : "No matches.";
        }
        const seen = new Set<string>();
        const lines: string[] = [];
        for (const h of ctx.search(query, kind ? limit * 5 : limit, filters)) {
          const b = store.blocks.get(h.pageID);
          if (seen.has(h.pageID) || !b || !isPageLike(b) || isTrashed(store, h.pageID) || !isKind(b)) continue;
          seen.add(h.pageID);
          lines.push(`${ctx.line(h.pageID)}${where(h.pageID, b)}${h.snippet ? ` — ${h.snippet.replace(/\n/g, " ")}` : ""}`);
          if (lines.length >= limit) break;
        }
        return lines.length > 0 ? lines.join("\n") : "No matches.";
      },
    },
    {
      group: "pages", write: false, aliases: ID,
      spec: { name: "read_page", description: "A page as Markdown, with its properties when it is a database row.", inputSchema: obj({ id: pageID }, ["id"]) },
      run: (a) => {
        const id = needStr(a, "id");
        ctx.page(id, true);
        const md = (isFormAnswer(store.blocks.get(id)) ? `${FORM_TEXT}\n\n` : "") + ctx.exporter().export(id);
        return isTrashed(store, id) ? `(in the Trash)\n\n${md}` : md;
      },
    },
    {
      group: "pages", write: false, aliases: { parent_id: "parent" },
      spec: {
        name: "list_pages",
        description: "Top-level pages in sidebar order, or the sub-pages of `parent`. With teamspaces each top-level page says where it lives; `section` (private, or a teamspace name or id) lists one section.",
        inputSchema: obj({ parent: pageID, section: str("private, or a teamspace name or id"), limit: limitSchema, offset: offsetSchema }),
      },
      run: (a) => {
        const parent = optStr(a, "parent");
        if (parent !== undefined) ctx.page(parent);
        const section = optStr(a, "section");
        if (parent !== undefined && section !== undefined) throw new ToolError("Give parent or section, not both.");
        const only = section !== undefined ? sectionFrom(store, section) : undefined;
        const ids = store.children(parent === undefined ? "w" : "b:" + parent).filter((id) => {
          const b = store.blocks.get(id);
          if (!b || !isPageLike(b) || b.trashedAt !== undefined) return false;
          if (!only) return true;
          const sec = sectionOf(store, b);
          return sec.kind === only.kind && (sec.kind === "private" || sec.id === (only as { id: string }).id);
        });
        const grouped = parent === undefined && only === undefined && (store.workspace.teamspaces ?? []).length > 0;
        const line = (id: string) => (grouped ? `${ctx.line(id)} · in ${sectionName(store, sectionOf(store, store.blocks.get(id)!))}` : ctx.line(id));
        return pagedBy(ids, line, Math.max(1, optNum(a, "limit", 50)), optNum(a, "offset", 0));
      },
    },
    {
      group: "pages", write: true, aliases: { parent_id: "parent" },
      spec: {
        name: "create_page",
        description:
          "Create a page from Markdown under `parent` (or at the top level, in `section`). A leading `# Title` line becomes the title when `title` is missing. " +
          "`after`: a page id to put it right behind (same place as that page). `template` instead of Markdown: " + STARTER_TEMPLATES.map((t) => t.id).join(", ") + " (ready-made pages and databases, placed at the top of Private).",
        inputSchema: obj({ title: S, markdown: S, parent: pageID, section: str("private, or a teamspace name or id (top-level pages only)"), after: pageID, template: { type: "string", enum: STARTER_TEMPLATES.map((t) => t.id) } }),
      },
      run: (a) => {
        const template = optStr(a, "template");
        if (template !== undefined) {
          if (["title", "markdown", "parent", "section", "after"].some((k) => a[k] !== undefined)) throw new ToolError("A template comes as it is: give only `template`, then rename or move the page.");
          const made = addStarterTemplate(store, template as StarterTemplateID);
          if (!made) throw new ToolError(`Could not add the template ${template}.`);
          return `Created “${ctx.title(made)}” from the template ${template} (id: ${made})`;
        }
        let parent = optStr(a, "parent");
        const after = optStr(a, "after");
        let section = optStr(a, "section") !== undefined ? sectionFrom(store, optStr(a, "section")!) : undefined;
        let position: InsertPosition = { kind: "end" };
        if (after !== undefined) {
          const sib = ctx.page(after);
          const sibParent = sib.parent.startsWith("b:") ? sib.parent.slice(2) : undefined;
          if (sib.parent.startsWith("d:")) throw new ToolError("`after` is a database row; use add_row to add rows.");
          if (parent !== undefined && parent !== sibParent) throw new ToolError("`after` is not a sub-page of `parent`.");
          parent = sibParent;
          if (parent === undefined) section ??= sectionOf(store, sib);
          position = { kind: "after", id: after };
        }
        if (parent !== undefined) {
          ctx.page(parent);
          if (section !== undefined && optStr(a, "section") !== undefined) throw new ToolError("Give parent or section, not both (a sub-page lives where its parent lives).");
        }
        let title = optStr(a, "title");
        let body = optStr(a, "markdown") ?? "";
        if (title === undefined) {
          const split = MarkdownImporter.splitTitle(body);
          title = split.title;
          body = split.body;
        }
        const blocks = ctx.markdown(body);
        const id = store.transact("Agent: new page", (tx) => {
          const pid = insertPage(store, tx, { ...(parent ? { parent } : {}), ...(parent === undefined && section ? { section } : {}), ...(title ? { title } : {}), position });
          if (blocks.length > 0) putMarkdownBlocks(store, tx, blocks, "b:" + pid, sortKeys(store, "b:" + pid, { kind: "end" }, blocks.length));
          return pid;
        });
        return `Created page “${title ?? "Untitled"}” (id: ${id})`;
      },
    },
    {
      group: "pages", write: true, aliases: ID,
      spec: { name: "append_markdown", description: "Append Markdown blocks to the end of a page. To put blocks at a certain place use edit_blocks.", inputSchema: obj({ id: pageID, markdown: S }, ["id", "markdown"]) },
      run: (a) => {
        const id = needStr(a, "id");
        ctx.writable(id);
        const blocks = ctx.markdown(needStr(a, "markdown"));
        if (blocks.length === 0) return "Nothing to append.";
        store.transact("Agent: append", (tx) => putMarkdownBlocks(store, tx, blocks, "b:" + id, sortKeys(store, "b:" + id, { kind: "end" }, blocks.length)));
        return `Appended ${blocks.length} block${blocks.length === 1 ? "" : "s"} to “${ctx.title(id)}”`;
      },
    },
    {
      group: "pages", write: true, destructive: true, aliases: ID,
      spec: {
        name: "replace_page_content",
        description: "Replace the whole body of a page with Markdown (sub-pages and databases stay). Only when the user wants a rewrite; for a passage use find_replace, for single blocks edit_blocks.",
        inputSchema: obj({ id: pageID, markdown: S }, ["id", "markdown"]),
      },
      run: (a) => {
        const id = needStr(a, "id");
        ctx.writable(id);
        const blocks = ctx.markdown(optStr(a, "markdown") ?? "");
        const content = store.children("b:" + id).filter((k) => {
          const b = store.blocks.get(k);
          return b !== undefined && !isPageLike(b) && b.type !== "databaseInline";
        });
        let removed = 0;
        // BSD-74: Löschen und Einfügen in EINER Transaktion (nie eine leere Seite im Sync).
        store.transact("Agent: replace content", (tx) => {
          for (const k of content) {
            for (const d of [...store.descendants(k).reverse(), k]) {
              if (isPageLike(store.blocks.get(d))) throw new ToolError("This page has sub-pages nested inside its blocks; replacing would delete them. Use find_replace, edit_blocks or append_markdown instead.");
              tx.remove(keyOf("block", d));
              removed += 1;
            }
          }
          if (blocks.length > 0) putMarkdownBlocks(store, tx, blocks, "b:" + id, sortKeys(store, "b:" + id, { kind: "end" }, blocks.length));
        });
        return `Replaced the content of “${ctx.title(id)}” (${removed} blocks removed, ${blocks.length} added)`;
      },
    },
    {
      group: "pages", write: true, aliases: ID,
      spec: {
        name: "find_replace",
        description: "Replace a passage inside a page's text blocks without rewriting the page. Case-sensitive; formatting (bold, links, mentions) around the passage is kept. Fails without changes when the text is not found.",
        inputSchema: obj({ id: pageID, find: { type: "string", minLength: 1 }, replace: S, all: bool("Replace every occurrence (default: only the first)") }, ["id", "find", "replace"]),
      },
      run: (a) => {
        const id = needStr(a, "id");
        ctx.writable(id);
        const find = needStr(a, "find");
        const replace = optStr(a, "replace") ?? "";
        const all = a.all === true;
        const changes: { id: string; text: Block["text"] }[] = [];
        let count = 0;
        for (const b of contentBlocks(id)) {
          if (b.text === undefined) continue;
          const r = replaceInRichText(b.text, find, replace, { all });
          if (r.count === 0) continue;
          changes.push({ id: b.id, text: r.text });
          count += r.count;
          if (!all) break;
        }
        if (count === 0) throw new ToolError(`“${find}” was not found in “${ctx.title(id)}”. Nothing was changed.`);
        store.transact("Agent: find and replace", (tx) => {
          for (const c of changes) {
            tx.update(c.id, (x) => {
              if (c.text === undefined || c.text === "" || (Array.isArray(c.text) && c.text.length === 0)) delete x.text;
              else x.text = c.text;
            });
          }
        });
        return `Replaced ${count} occurrence${count === 1 ? "" : "s"} in “${ctx.title(id)}”`;
      },
    },
    {
      group: "pages", write: true, aliases: ID,
      spec: {
        name: "update_page",
        description:
          "Change a page's title, icon, cover and page options – what the page menu and the header of a page offer. " +
          `icon: an emoji, phosphor:<name>:<colour> (colours: ${ICON_COLORS.join(" ")}), a file ref or an https image URL; empty string removes it. ` +
          `cover: ${COVER_COLOR_IDS.join(" | ")} | gradient:0…${COVER_GRADIENT_COUNT - 1} | a file ref | an https image URL | none.`,
        inputSchema: obj({
          id: pageID, title: S, icon: S, cover: S,
          cover_height: { type: "number", minimum: COVER_HEIGHT_MIN, maximum: COVER_HEIGHT_MAX, description: "Height as a factor of the normal height" },
          cover_position: { type: "number", minimum: 0, maximum: 1, description: "Which part of the image shows: 0 top … 1 bottom" },
          font: { type: "string", enum: ["default", "serif", "mono"] }, small_text: bool("Smaller text on this page"), full_width: bool("Use the full width"),
          locked: bool("Lock the page against edits (the user's switch “Lock page”)"), remove_cover: bool("Same as cover: none"),
        }, ["id"]),
      },
      run: (a) => {
        const id = needStr(a, "id");
        const b = ctx.page(id);
        const title = optStr(a, "title"), icon = optStr(a, "icon");
        const cover = a.remove_cover === true ? "none" : optStr(a, "cover");
        const format = {
          ...(optStr(a, "font") !== undefined ? { font: optStr(a, "font") as "default" | "serif" | "mono" } : {}),
          ...(typeof a.small_text === "boolean" ? { smallText: a.small_text } : {}),
          ...(typeof a.full_width === "boolean" ? { fullWidth: a.full_width } : {}),
          ...(typeof a.locked === "boolean" ? { locked: a.locked } : {}),
        };
        const height = typeof a.cover_height === "number" ? a.cover_height : undefined;
        const position = typeof a.cover_position === "number" ? a.cover_position : undefined;
        if (title === undefined && icon === undefined && cover === undefined && Object.keys(format).length === 0 && height === undefined && position === undefined) throw new ToolError("Nothing to change: give a title, icon, cover or a page option.");
        let known: ReturnType<typeof heldWorkspaceFiles> | undefined;
        const asset = (ref: string) => {
          const info = ctx.fileInfo(ref, (known ??= heldWorkspaceFiles(store)).get(ref));
          if (!info) throw new ToolError(`Unknown file ${ref.slice(0, 24)}… — list_files shows the refs.`);
          if (info.mime && !info.mime.startsWith("image/")) throw new ToolError(`“${info.name}” is not an image.`);
          return { id: ref.slice("based-asset:".length), name: info.name, ...(info.mime ? { mime: info.mime } : {}), ...(info.size ? { size: Math.round(info.size) } : {}) };
        };
        // erst alles prüfen, dann schreiben
        let setIcon: (() => void) | undefined;
        if (icon !== undefined) {
          const v = icon.trim();
          if (v === "" || v === "none") setIcon = () => setPageIcon(store, id, undefined);
          else if (v.startsWith("phosphor:")) {
            const ref = parsePhosphorIcon(v);
            if (!ref) throw new ToolError("A Phosphor icon is written phosphor:<name>:<colour>, e.g. phosphor:rocket-launch:blue.");
            setIcon = () => setPageIcon(store, id, phosphorIcon(ref.name, ref.color));
          } else if (v.startsWith("based-asset:")) { const as = asset(v); setIcon = () => setPageIconImage(store, id, { asset: as }); }
          else if (/^https?:\/\//i.test(v)) setIcon = () => setPageIconImage(store, id, { url: v });
          else if (v.length > 16 || /^[\x20-\x7e]+$/.test(v)) throw new ToolError("icon takes an emoji, phosphor:<name>:<colour>, a file ref or an https image URL.");
          else setIcon = () => setPageIcon(store, id, v);
        }
        let coverValue: PageCoverValue | undefined | null = null;
        if (cover !== undefined) {
          const v = cover.trim();
          const grad = /^gradient:(\d+)$/.exec(v);
          if (v === "" || v === "none") coverValue = undefined;
          else if ((COVER_COLOR_IDS as readonly string[]).includes(v)) coverValue = { color: { _0: v } };
          else if (grad && Number(grad[1]) < COVER_GRADIENT_COUNT) coverValue = { gradient: { _0: Number(grad[1]) } };
          else if (v.startsWith("based-asset:")) coverValue = { asset: { _0: asset(v) } };
          else if (/^https?:\/\//i.test(v)) coverValue = { url: { _0: v } };
          else throw new ToolError(`cover takes ${COVER_COLOR_IDS.join(", ")}, gradient:0…${COVER_GRADIENT_COUNT - 1}, a file ref, an https image URL or none.`);
        }
        if ((height !== undefined || position !== undefined) && coverValue === undefined) throw new ToolError("cover_height and cover_position need a cover.");
        if ((height !== undefined || position !== undefined) && coverValue === null && b.props?.cover === undefined) throw new ToolError("This page has no cover; set `cover` too.");
        const dbID = b.type === "databasePage" ? b.props?.databaseID : undefined;
        const db = dbID ? store.databases.get(dbID) : undefined;
        if (title !== undefined) {
          store.transact("Agent: rename", (tx) => {
            if (db) tx.put({ kind: "database", data: { ...structuredClone(db), title } });
            else tx.update(id, (x) => { if (title === "") delete x.text; else x.text = title; });
          });
        }
        setIcon?.();
        if (coverValue !== null) setPageCover(store, id, coverValue);
        if (height !== undefined) setCoverHeight(store, id, height);
        if (position !== undefined) setCoverPosition(store, id, position);
        if (Object.keys(format).length > 0) setPageFormat(store, id, format);
        return `Updated “${ctx.title(id)}”`;
      },
    },
    {
      group: "pages", write: true, aliases: ID,
      spec: {
        name: "move_page",
        description:
          "Move one page (`id`) or several (`ids`): under another page (`parent_id`), to the top level of a section (`section`: private, or a teamspace name or id), " +
          "or right before/after another page (`before` / `after`, in that page's place). Without a destination: to the end of Private. Sub-pages move along.",
        inputSchema: obj({ id: pageID, ids: { type: "array", maxItems: 200, items: { type: "string" }, description: "Several page ids, kept in this order" }, parent_id: pageID, section: str("private, or a teamspace name or id"), before: pageID, after: pageID }),
      },
      run: (a) => {
        const ids = [...(optStr(a, "id") !== undefined ? [optStr(a, "id")!] : []), ...(Array.isArray(a.ids) ? (a.ids as string[]) : [])];
        if (ids.length === 0) throw new ToolError("Give `id` or `ids`.");
        for (const id of ids) ctx.page(id, true);
        const parent = optStr(a, "parent_id"), section = optStr(a, "section"), before = optStr(a, "before"), after = optStr(a, "after");
        if (before !== undefined && after !== undefined) throw new ToolError("Give before or after, not both.");
        if (parent !== undefined && section !== undefined) throw new ToolError("Give parent_id or section, not both.");
        let dest: PageDestination = parent !== undefined ? { kind: "page", id: ctx.page(parent, true).id } : { kind: "top", section: section !== undefined ? sectionFrom(store, section) : PRIVATE };
        let position: InsertPosition = { kind: "end" };
        const anchor = before ?? after;
        if (anchor !== undefined) {
          const sib = ctx.page(anchor);
          if (ids.includes(anchor)) throw new ToolError("A page can't be placed before or after itself.");
          if (sib.parent.startsWith("d:")) throw new ToolError("Database rows have no fixed order; sort the view instead.");
          const sibDest: PageDestination = sib.parent.startsWith("b:") ? { kind: "page", id: sib.parent.slice(2) } : { kind: "top", section: sectionOf(store, sib) };
          if (parent !== undefined && (sibDest.kind !== "page" || sibDest.id !== parent)) throw new ToolError("The page given as before/after is not a sub-page of parent_id.");
          if (section !== undefined && (sibDest.kind !== "top" || sectionName(store, sibDest.section) !== sectionName(store, sectionFrom(store, section)))) throw new ToolError("The page given as before/after is not at the top level of that section.");
          dest = sibDest;
          position = { kind: before !== undefined ? "before" : "after", id: anchor };
        }
        if (!movePages(store, ids, dest, position)) throw new ToolError(`Couldn't move ${ids.length === 1 ? `“${ctx.title(ids[0]!)}”` : "the pages"} there (into itself or one of its sub-pages?).`);
        const where = dest.kind === "page" ? `under “${ctx.title(dest.id)}”` : `to ${dest.section.kind === "private" && anchor === undefined && section === undefined ? "the top level" : sectionName(store, dest.section)}`;
        return `Moved ${ids.length === 1 ? `“${ctx.title(ids[0]!)}”` : `${ids.length} pages`} ${where}${anchor !== undefined ? ` ${before !== undefined ? "before" : "after"} “${ctx.title(anchor)}”` : ""}.`;
      },
    },
    {
      group: "pages", write: true, aliases: ID,
      spec: { name: "duplicate_page", description: "Duplicate a page with all its content (placed right after the original).", inputSchema: obj({ id: pageID }, ["id"]) },
      run: (a) => {
        const id = needStr(a, "id");
        ctx.page(id, true);
        const copy = duplicatePages(store, [id])[0];
        if (!copy) throw new ToolError(`Could not duplicate ${id}`);
        return `Duplicated as “${ctx.title(copy)}” (id: ${copy})`;
      },
    },
    {
      group: "pages", write: true, destructive: true, aliases: ID,
      spec: { name: "trash_page", description: "Move a page (with everything in it) to the Trash. Restorable with restore_page. Works for database rows too.", inputSchema: obj({ id: pageID }, ["id"]) },
      run: (a) => {
        const id = needStr(a, "id");
        ctx.page(id, true);
        return trashPages(store, [id]).length > 0 ? `Moved “${ctx.title(id)}” to the Trash.` : `“${ctx.title(id)}” is already in the Trash.`;
      },
    },
    {
      group: "pages", write: true, aliases: ID,
      spec: { name: "restore_page", description: "Bring a page back from the Trash.", inputSchema: obj({ id: pageID }, ["id"]) },
      run: (a) => {
        const id = needStr(a, "id");
        const b = ctx.page(id, true);
        if (b.trashedAt === undefined) return `“${ctx.title(id)}” is not in the Trash.`;
        restorePages(store, [id]);
        return `Restored “${ctx.title(id)}”.`;
      },
    },
    {
      group: "pages", write: true, destructive: true,
      ask: (a) => {
        const ids = a.ids as string[];
        // Erst prüfen, dann fragen: eine Rückfrage, die nicht ausführbar wäre, soll den Menschen nicht erreichen.
        for (const id of ids) {
          const b = store.blocks.get(id);
          if (!b || !isPageLike(b)) throw new ToolError(`No page with id ${id}`);
          if (!isTrashed(store, id)) throw new ToolError(`“${ctx.title(id)}” is not in the Trash. Move it there first (trash_page).`);
        }
        return `Delete forever: ${ids.slice(0, 3).map((id) => `“${ctx.title(id)}”`).join(", ")}${ids.length > 3 ? ` and ${ids.length - 3} more` : ""}`;
      },
      spec: {
        name: "delete_forever",
        description: "Delete pages in the Trash for good. Never runs on its own: it puts a question in the user's inbox and runs only after they allow it in Based.",
        inputSchema: obj({ ids: { type: "array", items: pageID, minItems: 1, maxItems: 200 } }, ["ids"]),
      },
      run: (a) => {
        const ids = a.ids as string[];
        for (const id of ids) {
          const b = store.blocks.get(id);
          if (!b || !isPageLike(b)) throw new ToolError(`No page with id ${id}`);
          if (!isTrashed(store, id)) throw new ToolError(`“${ctx.title(id)}” is not in the Trash. Move it there first (trash_page).`);
        }
        const names = ids.map((id) => ctx.title(id));
        deleteForever(store, ids);
        return `Deleted for good: ${names.map((n) => `“${n}”`).join(", ")}`;
      },
    },
    {
      group: "pages", write: true, destructive: true,
      ask: () => {
        const what = inTrash(store);
        if (!what) throw new ToolError("The Trash is already empty.");
        return `Empty the Trash (${what})`;
      },
      spec: { name: "empty_trash", description: "Delete everything in the Trash for good. Never runs on its own: asks the user in Based's inbox first.", inputSchema: obj({}) },
      run: () => {
        const what = inTrash(store);
        if (!what) return "The Trash is already empty.";
        emptyTrash(store);
        return `Emptied the Trash (${what} deleted for good).`;
      },
    },
    {
      group: "pages", write: false,
      spec: { name: "list_trash", description: "Pages in the Trash, most recently deleted first. Deleted projects: restore_project lists and restores them.", inputSchema: obj({ limit: limitSchema, offset: offsetSchema }) },
      run: (a) => pagedBy(trashedPages(store).filter(isPageLike), (b) => ctx.line(b.id), Math.max(1, optNum(a, "limit", 50)), optNum(a, "offset", 0)),
    },
    {
      group: "pages", write: false, aliases: ID,
      spec: { name: "backlinks", description: "Pages that link to or mention a page.", inputSchema: obj({ id: pageID, limit: limitSchema, offset: offsetSchema }, ["id"]) },
      run: (a) => {
        const id = needStr(a, "id");
        ctx.page(id, true);
        const ids = heldBacklinks(store, id);
        return ids.length === 0 ? "No backlinks." : pagedBy(ids, ctx.line, Math.max(1, optNum(a, "limit", 50)), optNum(a, "offset", 0));
      },
    },
    {
      group: "pages", write: true, aliases: ID,
      spec: { name: "set_favorite", description: "Add a page or source database to or remove it from Favorites.", inputSchema: obj({ id: str("Page id or database id from list_databases"), favorite: bool("true to add, false to remove") }, ["id", "favorite"]) },
      run: (a) => {
        const requested = needStr(a, "id");
        const id = store.databases.get(requested)?.blockID ?? requested;
        const block = store.blocks.get(id);
        if (block?.type !== "databaseInline" || !block.props?.databaseID || store.databases.get(block.props.databaseID)?.blockID !== id) ctx.page(id, true);
        const on = a.favorite === true;
        setFavorite(store, [id], on);
        return `${on ? "Added" : "Removed"} “${ctx.title(id)}” ${on ? "to" : "from"} Favorites.`;
      },
    },
  ];
}
