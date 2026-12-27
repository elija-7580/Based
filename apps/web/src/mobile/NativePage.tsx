// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Seite mit Text in der iPhone-App: Titel, Zeichen und Backlinks als Teil `page`, der Text darunter über PageText.
// Gezeichnet in apps/mobile/ios/App/Screens (PageScreen.swift, PageTextView.swift).
import { isBoardPage, pageCover, plainText, setPageIcon, type Block, type WorkspaceStore } from "@based/core";
import { ASSET_URL_PREFIX, isEmojiIcon, findMentions, peerCarets, slashItemsFor, useLiveText, watchAppearance, type PeerCaret, type SlashItem } from "@based/editor";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useBacklinks } from "../components/Backlinks.js";
import { objectSearch, pageDirectory } from "../editorSlot.js";
import { usePageCollab } from "../editorView.js";
import type { IconName } from "../icons.js";
import { hiddenBlockTypes } from "../shell/beta.js";
import { stopTypedAhead, takeFreshPage } from "../shell/freshPage.js";
import { pushOpenLinks } from "../shell/openLinks.js";
import { usePresenceMe } from "../shell/presenceMe.js";
import type { StoreClient } from "../worker/client.js";
import { coverSource, iconSource, look } from "./nativePaint.js";
import { picture } from "./nativePicture.js";
import { nativeRows, pageLead, sendPart, symbolLead, useNativePart, type NativeLead, type NativeNote } from "./nativeScreens.js";
import { useNativeThings } from "./NativeThings.js";
import { pageLink } from "./pageLink.js";
import { nativePageFits, PageText, type PageEdit } from "./pageText.js";

/** Zeichen von iOS zu den Einträgen hinter „/“; die Namen sind die aus slash.ts. */
const SLASH: Partial<Record<SlashItem["icon"], string>> = {
  text: "textformat", heading1: "textformat.size.larger", heading2: "textformat.size", heading3: "textformat.size.smaller", bulletedList: "list.bullet", numberedList: "list.number",
  todo: "checklist", toggle: "chevron.right.circle", quote: "text.quote", toggleHeading1: "chevron.right.circle", toggleHeading2: "chevron.right.circle", toggleHeading3: "chevron.right.circle",
  section: "rectangle.topthird.inset.filled", callout: "exclamationmark.bubble", code: "chevron.left.forwardslash.chevron.right", divider: "minus", table: "tablecells", page: "doc.badge.plus",
  database: "tablecells.badge.ellipsis", boardPen: "scribble.variable", image: "photo", video: "video", audio: "waveform", file: "paperclip", bookmark: "bookmark", embed: "safari", columns: "rectangle.split.2x1",
  equation: "function", mermaid: "point.3.connected.trianglepath.dotted", html: "globe", meeting: "person.2.wave.2", tableOfContents: "list.bullet.indent", button: "button.programmable",
};

/** Bild als Zeichen oder Cover, wie es im Record steht. */
const sourceOf = (value: { asset?: { id: string }; url?: string } | undefined) => (value?.asset ? ASSET_URL_PREFIX + value.asset.id : value?.url);

/** Steht diese Seite ganz in iOS? Was dort noch fehlt (pageThings.ts, `NEEDS_WEB`), zeichnet das Web. */
export function pageDrawnNatively(store: WorkspaceStore, page: Block, readOnly = false): boolean {
  return page.type === "page" && !isBoardPage(page) && nativePageFits(store, page.id, readOnly);
}

export function NativePage({ client, store, page, title, detail, readOnly, notes, onNote, find, onOpenPage, onWeb }: {
  client: StoreClient; store: WorkspaceStore; page: Block; title: string; detail?: string | undefined; readOnly: boolean; /** Papierkorb, Sperre, Import … (pageNotes.ts). */ notes: NativeNote[]; onNote: (note: string, button: string) => void; /** ⌘F und „Find in page“ zählen hoch. */ find?: number | undefined; onOpenPage: (id: string) => void; /** Diese Seite im Editor des Webs öffnen, bei den Einstellungen dieses Knopfs. */ onWeb: (blockID: string) => void;
}) {
  const pageID = page.id;
  const collab = usePageCollab(pageID), me = usePresenceMe(!!collab);
  const presence = useLiveText(store, pageID, collab, me);
  // Wo die anderen gerade schreiben. Die Hülle zeichnet es über den Text und meldet dafür die eigene Schreibmarke.
  const [peers, setPeers] = useState<PeerCaret[]>([]);
  useEffect(() => {
    if (!presence) return;
    const read = () => setPeers(peerCarets(presence, me));
    read();
    presence.on("change", read);
    return () => { presence.off("change", read); setPeers([]); };
  }, [presence, me]);
  useNativePart("peers", presence && { page: pageID, peers }, {
    caret: (block: string | null, from: number, to: number) => presence?.setLocalStateField("cursor", block ? { block, from, to } : null),
  });
  const open = useEffectEvent((link: string) => {
    const id = /^based:\/\/page\/([^/?#]+)$/.exec(link)?.[1];
    // Ein kaputt gespeicherter Link führt zu einer Seite, die es nicht gibt; das sagt dann sie.
    if (id) { let whole = id; try { whole = decodeURIComponent(id); } catch { /* so, wie er dasteht */ } onOpenPage(whole); }
    else if (link.startsWith("based://")) { const objects = objectSearch(); if (objects) objects.open(link); else pushOpenLinks([link]); }
  });
  const openMade = useEffectEvent((id: string) => onOpenPage(id));
  const text = useRef<PageText | undefined>(undefined);
  const [stuck, setStuck] = useState(false);
  const { things, linkDatabase, on: thingActs } = useNativeThings({ client, store, pageID, readOnly, later: () => text.current?.later(), open: onOpenPage, web: onWeb });
  useEffect(() => {
    const pages = pageDirectory(), objects = objectSearch(), hidden = hiddenBlockTypes();
    const lead = (id: string): NativeLead => { const ref = pages?.get(id); return pageLead(ref?.icon, ref?.kind === "database" || store.blocks.get(id)?.type === "databasePage"); };
    const made = new PageText({
      // Passte ein Stück nicht zu dem, was die Hülle hat, ist nichts davon angekommen: noch einmal von vorn.
      store, pageID, send: (patch) => sendPart("text", patch, () => made.missed(patch.first === true)),
      page: (id) => ({ title: pages?.get(id)?.title ?? "", lead: lead(id) }),
      // Formeln im Text und „Ask AI“ brauchen eigene Fenster; die gibt es in iOS noch nicht.
      slash: slashItemsFor(false, hidden).filter((i) => !i.inline), things, linkDatabase,
      slashLead: (item) => ({ symbol: SLASH[item.icon] ?? "plus" }),
      mentions: (query) => findMentions(store, pageID, query, { pages, objects, mayCreate: true }),
      mentionLead: (item) => (item.kind === "page" ? pageLead(item.ref.icon, item.ref.kind === "database") : item.kind === "date" ? symbolLead("calendar") : item.kind === "new" ? symbolLead("plus") : symbolLead((item.ref.icon ?? "link") as IconName)),
      open: (id) => openMade(id), stuck: setStuck,
    });
    text.current = made;
    made.start();
    const off = pages?.subscribe(() => made.later());
    return () => { off?.(); made.stop(); setStuck(false); if (text.current === made) text.current = undefined; };
  }, [store, pageID, things, linkDatabase]);
  useEffect(() => { if (readOnly) text.current?.later(); else text.current?.unpeek(); }, [readOnly]);

  // Neu angelegt: Die Schreibmarke steht im Titel, wie am Rechner.
  const [focus, setFocus] = useState<{ at: "title" | "end"; rev: number }>();
  useLayoutEffect(() => {
    if (!takeFreshPage(pageID)) return;
    stopTypedAhead(pageID);
    setFocus({ at: "title", rev: Date.now() });
  }, [pageID]);

  // „Untitled“ steht auch für „kein Titel“. Wer eine Seite so nennt, findet das Wort in ihr wieder.
  const saved = title === "Untitled" && !plainText(page.text).trim() ? "" : title;
  const rename = async (next: string): Promise<boolean> => {
    // Ohne den erwarteten alten Titel: Wer tippt, sieht seinen Text, auch wenn der Titel woanders geändert wurde. Mit ihm
    // lehnte der Worker die nächste Taste ab, wenn die Antwort auf eine frühere dazwischenkam, und der letzte Buchstabe fehlte.
    // Die Antwort sagt, ob er angekommen ist.
    return !readOnly && await client.command({ op: "rename", id: pageID, title: next }).then((done) => done !== false, () => false);
  };

  const links = useBacklinks(client, pageID);
  const showLinks = page.props?.format?.hideBacklinks !== true;
  const rows = nativeRows();
  const icon = page.props?.icon as { asset?: { id: string }; url?: string } | string | undefined;
  // Verläufe, Farben und Zeichen aus dem Icon-Satz malt das Web in den Farben von gerade (nativePaint.ts).
  useSyncExternalStore(watchAppearance, look);
  const c = pageCover(store, pageID), cover = c && ("asset" in c ? sourceOf({ asset: c.asset._0 }) : "url" in c ? c.url._0 : coverSource(c));
  const picturedIcon = typeof icon === "object" ? sourceOf(icon) : typeof icon === "string" ? iconSource(icon) : undefined;
  useNativePart("page", {
    page: pageID, title: saved, ...(typeof icon === "string" && isEmojiIcon(icon) ? { icon } : {}), ...(picturedIcon ? { iconImage: picturedIcon } : {}), ...(detail ? { detail } : {}), ...(cover ? { cover } : {}), ...(readOnly ? { readOnly: true as const } : {}),
    links: showLinks ? links.map((p) => rows.row({ id: p.id, title: p.title || "Untitled", lead: pageLead(p.icon, p.kind === "database", p.id) }, () => onOpenPage(p.id))) : [],
    ...(showLinks && links.length ? { linksTitle: `${links.length} ${links.length === 1 ? "backlink" : "backlinks"}` } : {}),
    ...(focus && !readOnly ? { focus } : {}), ...(find ? { find } : {}), ...(notes.length ? { notes } : {}), ...(stuck ? { stuck: true as const } : {}),
  }, {
    ...rows.on, ...thingActs,
    edit: (feed: string, rev: number, seq: number, edit: PageEdit, firm?: boolean) => { if (readOnly) text.current?.refuse(feed, seq); else text.current?.edit(feed, rev, seq, edit, firm); },
    fold: (id: string) => { if (readOnly) text.current?.peek(id); }, note: onNote,
    copy: (from: number, to: number, rev: number, feed?: string) => text.current?.copy(from, to, rev, feed), again: () => text.current?.retry(),
    title: rename, open, image: picture, link: (typed: string) => pageLink(typed) ?? null,
    icon: (emoji: string) => { if (!readOnly) setPageIcon(store, pageID, emoji || undefined); },
  });
  return <div hidden data-native-page={"page:" + pageID} />;
}
