// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { buildOutline, coverHeight, iconText, isBoardPage, pageCover, pageFormat, sectionKey } from "@based/core";
import { obj, offsetSchema, optNum, optStr, pageID, ToolError, type Args } from "./base.js";
import type { ToolCtx } from "./context.js";

export const workspaceSchema = obj({
  view: { type: "string", enum: ["summary", "tree"], description: "tree returns the sidebar in order with page ids, parents, styles and database ids. No database rows or page contents." },
  root: pageID,
  depth: { type: "integer", minimum: 0, maximum: 32, description: "Levels below each top page or the selected root. 0 shows the roots only. Default 8." },
  limit: { type: "integer", minimum: 1, maximum: 100, description: "Pages per result. Default 25." }, offset: offsetSchema,
});

/** Use the same outline as the client, including pages inside toggles and owned inline databases. */
export function layoutTree(ctx: ToolCtx, args: Args): string {
  const { store } = ctx;
  const outline = buildOutline(store);
  const root = optStr(args, "root");
  if (root !== undefined && !Object.hasOwn(outline.nodes, root)) throw new ToolError("Root must be a visible sidebar page or database id. For database rows use query_database.");
  const roots = root === undefined ? outline.sections.flatMap((s) => outline.children[sectionKey(s.id)] ?? []) : [root];
  const maxDepth = optNum(args, "depth", 8);
  const limit = optNum(args, "limit", 25), offset = optNum(args, "offset", 0);
  const favorites = new Set(outline.favorites);
  const visited = new Set<string>();
  const stack = roots.map((id) => ({ id, depth: 0 })).reverse();
  const pages = [];
  while (stack.length && pages.length <= limit) {
    const { id, depth } = stack.pop()!;
    const node = outline.nodes[id];
    if (!node || visited.has(id)) continue;
    visited.add(id);
    const children = outline.children[id] ?? [];
    if (depth < maxDepth) {
      for (let i = children.length - 1; i >= 0; i--) stack.push({ id: children[i]!, depth: depth + 1 });
    }
    if (visited.size <= offset) continue;
    const block = store.blocks.get(id)!;
    const format = pageFormat(store, id);
    const cover = pageCover(store, id);
    const icon = block.props?.icon as { asset?: { id?: string }; url?: string } | string | undefined;
    // Signed image URLs can grant access to files. Report the presence of a remote image only.
    const remoteIcon = typeof icon === "object" && !!icon?.url;
    const assetIcon = typeof icon === "object" && icon?.asset?.id;
    const coverToken = !cover ? "none" : "gradient" in cover ? "gradient:" + cover.gradient._0
      : "color" in cover ? cover.color._0 : "asset" in cover ? "based-asset:" + cover.asset._0.id : undefined;
    pages.push({
      id, title: ctx.title(id), parent: node.parent ?? null, section: node.section, depth, children: children.length,
      kind: isBoardPage(block) ? "board" : node.kind, database_id: block.props?.databaseID, favorite: favorites.has(id),
      style: {
        font: format.font, small_text: format.smallText, full_width: format.fullWidth, locked: format.locked,
        ...(remoteIcon ? { remote_icon: true } : { icon: assetIcon ? "based-asset:" + assetIcon : iconText(block) ?? "" }),
        ...(coverToken !== undefined ? { cover: coverToken } : { remote_cover: true }),
        ...(cover ? { cover_position: block.props?.format?.coverPosition ?? 0.5, cover_height: coverHeight(store, id) } : {}),
      },
    });
  }
  return JSON.stringify({
    workspace: outline.workspaceName, sections: outline.sections.map(({ id, name }) => ({ id, name })),
    pages: pages.slice(0, limit), nextOffset: pages.length > limit ? offset + limit : null,
  });
}
