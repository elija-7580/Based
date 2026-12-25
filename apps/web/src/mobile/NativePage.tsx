// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Seite mit Text in der iPhone-App: Titel, Zeichen und Backlinks als Teil `page`, der Text darunter über PageText.
// Gezeichnet in apps/mobile/ios/App/Screens (PageScreen.swift, PageTextView.swift).
import { pageCover, setPageIcon, type Block, type WorkspaceStore } from "@based/core";
import { ASSET_URL_PREFIX, isEmojiIcon, findMentions, slashItemsFor, useLiveText, type SlashItem } from "@based/editor";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { assets } from "../assetBridge.js";
import { useBacklinks } from "../components/Backlinks.js";
import { objectSearch, pageDirectory, usePageCollab } from "../editorSlot.js";
import type { IconName } from "../icons.js";
import { hiddenBlockTypes } from "../shell/beta.js";
import { stopTypedAhead, takeFreshPage } from "../shell/freshPage.js";
import { pushOpenLinks } from "../shell/openLinks.js";
import type { StoreClient } from "../worker/client.js";
import { nativeRows, pageLead, sendPart, symbolLead, useNativePart, type NativeLead } from "./nativeScreens.js";
import { nativePageFits, PageText, type PageEdit } from "./pageText.js";

/** Zeichen von iOS zu den Einträgen hinter „/“; die Namen sind die aus slash.ts. */
const SLASH: Partial<Record<SlashItem["icon"], string>> = {
  text: "textformat", heading1: "textformat.size.larger", heading2: "textformat.size", heading3: "textformat.size.smaller", bulletedList: "list.bullet", numberedList: "list.number",
  todo: "checklist", toggle: "chevron.right.circle", quote: "text.quote", toggleHeading1: "chevron.right.circle", toggleHeading2: "chevron.right.circle", toggleHeading3: "chevron.right.circle",
  section: "rectangle.topthird.inset.filled", callout: "exclamationmark.bubble", code: "chevron.left.forwardslash.chevron.right", divider: "minus", table: "tablecells", page: "doc.badge.plus",
  database: "tablecells.badge.ellipsis", boardPen: "scribble.variable", image: "photo", video: "video", audio: "waveform", file: "paperclip", bookmark: "bookmark", embed: "safari", columns: "rectangle.split.2x1",
  equation: "function", mermaid: "point.3.connected.trianglepath.dotted", html: "globe", meeting: "person.2.wave.2", tableOfContents: "list.bullet.indent", button: "button.programmable",
};

/** Das Bild einer Quelle als base64, für Seiten, Zeichen und Cover. */
async function picture(source: string): Promise<string | null> {
  const files = assets();
  const url = source.startsWith(ASSET_URL_PREFIX) ? await Promise.race([files?.resolveFileUrl(source), new Promise<undefined>((done) => setTimeout(done, 20_000))]) : undefined;
  if (!url) return null;
  const blob = await (await fetch(url)).blob();
  return new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(",")[1] ?? null);
    reader.onerror = () => done(null);
    reader.readAsDataURL(blob);
  });
}

/** Bild als Zeichen oder Cover, wie es im Record steht. */
const sourceOf = (value: { asset?: { id: string }; url?: string } | undefined) => (value?.asset ? ASSET_URL_PREFIX + value.asset.id : value?.url);

/** Steht diese Seite ganz in iOS? Was dort noch fehlt (Tabellen, Datenbanken in der Seite, Verläufe als Cover), zeichnet das Web. */
export function pageDrawnNatively(store: WorkspaceStore, page: Block): boolean {
  const cover = pageCover(store, page.id), icon = page.props?.icon as unknown;
  return page.type === "page" && !page.parent.startsWith("d:") && (!cover || "asset" in cover || "url" in cover)
    && (typeof icon !== "string" || !icon || isEmojiIcon(icon)) && nativePageFits(store, page.id);
}

export function NativePage({ client, store, page, title, detail, readOnly, find, onOpenPage }: {
  client: StoreClient; store: WorkspaceStore; page: Block; title: string; detail?: string | undefined; readOnly: boolean; /** ⌘F und „Find in page“ zählen hoch. */ find?: number | undefined; onOpenPage: (id: string) => void;
}) {
  const pageID = page.id;
  useLiveText(store, pageID, usePageCollab(pageID));
  const open = useEffectEvent((link: string) => {
    const id = /^based:\/\/page\/([^/?#]+)$/.exec(link)?.[1];
    if (id) onOpenPage(decodeURIComponent(id));
    else if (link.startsWith("based://")) { const objects = objectSearch(); if (objects) objects.open(link); else pushOpenLinks([link]); }
  });
  const openMade = useEffectEvent((id: string) => onOpenPage(id));
  const text = useRef<PageText | undefined>(undefined);
  useEffect(() => {
    const pages = pageDirectory(), objects = objectSearch(), hidden = hiddenBlockTypes();
    const lead = (id: string): NativeLead => { const ref = pages?.get(id); return pageLead(ref?.icon, ref?.kind === "database" || store.blocks.get(id)?.type === "databasePage"); };
    const made = new PageText({
      store, pageID, send: (patch) => sendPart("text", patch),
      page: (id) => ({ title: pages?.get(id)?.title ?? "", lead: lead(id) }),
      // Eine Ansicht verknüpfen, Formeln im Text und „Ask AI“ brauchen eigene Fenster; die gibt es in iOS noch nicht.
      slash: slashItemsFor(false, hidden).filter((i) => !i.linkDatabase && !i.inline),
      slashLead: (item) => ({ symbol: SLASH[item.icon] ?? "plus" }),
      mentions: (query) => findMentions(store, pageID, query, { pages, objects, mayCreate: true }),
      mentionLead: (item) => (item.kind === "page" ? pageLead(item.ref.icon, item.ref.kind === "database") : item.kind === "date" ? symbolLead("calendar") : item.kind === "new" ? symbolLead("plus") : symbolLead((item.ref.icon ?? "link") as IconName)),
      open: (id) => openMade(id),
    });
    text.current = made;
    made.start();
    const off = pages?.subscribe(() => made.later());
    return () => { off?.(); made.stop(); if (text.current === made) text.current = undefined; };
  }, [store, pageID]);

  // Neu angelegt: Die Schreibmarke steht im Titel, wie am Rechner.
  const [focus, setFocus] = useState<{ at: "title" | "end"; rev: number }>();
  useLayoutEffect(() => {
    if (!takeFreshPage(pageID)) return;
    stopTypedAhead(pageID);
    setFocus({ at: "title", rev: Date.now() });
  }, [pageID]);

  const saved = title === "Untitled" ? "" : title;
  // Der Titel, von dem die Hülle gerade ausgeht: Antworten auf schnelles Tippen kommen später an als die nächste Taste.
  const written = useRef(saved);
  useEffect(() => { written.current = saved; }, [saved]);
  const rename = (next: string) => {
    const expected = written.current;
    written.current = next;
    // Wurde der Titel inzwischen woanders geändert, gilt, was hier geschrieben wird: Wer tippt, sieht seinen Text.
    void client.command<boolean>({ op: "rename", id: pageID, title: next, expectedTitle: expected }).then((ok) => { if (!ok && written.current === next) void client.command({ op: "rename", id: pageID, title: next }); }, () => undefined);
  };

  const links = useBacklinks(client, pageID);
  const showLinks = page.props?.format?.hideBacklinks !== true;
  const rows = nativeRows();
  const icon = page.props?.icon as { asset?: { id: string }; url?: string } | string | undefined;
  const cover = useMemo(() => {
    const c = pageCover(store, pageID);
    return c && ("asset" in c ? sourceOf({ asset: c.asset._0 }) : "url" in c ? c.url._0 : undefined);
  }, [store, pageID, page]);
  const picturedIcon = typeof icon === "object" ? sourceOf(icon) : undefined;
  useNativePart("page", {
    page: pageID, title: saved, ...(typeof icon === "string" && icon ? { icon } : {}), ...(picturedIcon ? { iconImage: picturedIcon } : {}), ...(detail ? { detail } : {}), ...(cover ? { cover } : {}), ...(readOnly ? { readOnly: true as const } : {}),
    links: showLinks ? links.map((p) => rows.row({ id: p.id, title: p.title || "Untitled", lead: pageLead(p.icon, p.kind === "database") }, () => onOpenPage(p.id))) : [],
    ...(showLinks && links.length ? { linksTitle: `${links.length} ${links.length === 1 ? "backlink" : "backlinks"}` } : {}),
    ...(focus ? { focus } : {}), ...(find ? { find } : {}),
  }, {
    ...rows.on,
    edit: (feed: string, rev: number, seq: number, edit: PageEdit) => { if (!readOnly) text.current?.edit(feed, rev, seq, edit); },
    copy: (from: number, to: number) => text.current?.copy(from, to),
    title: rename, open, image: picture,
    icon: (emoji: string) => { if (!readOnly) setPageIcon(store, pageID, emoji || undefined); },
  });
  return <div hidden data-native-page={"page:" + pageID} />;
}
