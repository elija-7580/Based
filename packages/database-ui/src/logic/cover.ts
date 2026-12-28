// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { plainText, propertyOf, valueCase, type Block, type Database, type DatabaseView, type WorkspaceStore } from "@based/core";
import { hrefOf, optionTone, storedFiles, type StoredFile } from "./values.js";

/** Was oben auf einer Karte steht. Bild und Zeichen dürfen fehlen, dann bleibt die Fläche leer. */
export type CardCover = { image: string | undefined } | { /** Hochgeladenes Bild: die Kennung für `FileHost.open`. */ asset: string } | { emoji: string | undefined } | { color: string } | { text: string };

const isPicture = (a: StoredFile["asset"]) => !!a && (a.mime ? a.mime.startsWith("image/") : /\.(png|jpe?g|gif|webp|avif|svg|heic)$/i.test(a.name));

/** Vorschau einer Karte: Seiteninhalt, Icon, Cover oder Bild aus einer Files-Property. Ohne Inhalt keine leere Fläche. */
export function cardCover(store: WorkspaceStore, db: Database, view: DatabaseView, row: Block): CardCover | undefined {
  const c = valueCase(view.cardCover as never);
  const kind = c?.[0] ?? (view.type === "gallery" ? "pageContent" : "none");
  if (kind === "none") return undefined;
  if (kind === "property") {
    const p = propertyOf(db, String(c?.[1]));
    const f = p ? storedFiles(row, p).find((x) => x.url || isPicture(x.asset)) : undefined;
    if (f && !f.url) return { asset: f.asset!.id };
    return { image: f?.url ? hrefOf(f.url) : undefined };
  }
  if (kind === "pageIcon") {
    const icon = row.props?.icon;
    return { emoji: typeof icon === "string" ? icon : icon?.emoji };
  }
  if (kind === "pageCover") {
    const cover = valueCase(row.props?.cover as never);
    if (cover?.[0] === "color") return { color: optionTone(String(cover[1])) };
    return { image: cover?.[0] === "url" ? hrefOf(String(cover[1])) : undefined };
  }
  const text = store.children("b:" + row.id).slice(0, 6).map((id) => plainText(store.blocks.get(id)?.text)).filter(Boolean).join("\n");
  return text ? { text } : undefined;
}
