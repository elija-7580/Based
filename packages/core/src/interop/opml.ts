// BSD-260 Teil 3: OPML (Gliederungen aus Workflowy, Dynalist, OmniOutliner, Logseq, Feed-Listen) ⇄ Based. Rein.
// Import: eine Seite (Titel aus <head><title> bzw. Dateiname), jede <outline> ein Listenpunkt mit Kindern;
// `_complete="true"` (Workflowy) → erledigtes To-do, `_note` → eingerückter Absatz, `url`/`htmlUrl`/`xmlUrl` → Link.
// Export: eine Seite als Gliederung – Textblöcke werden <outline text>, Kinder verschachtelt, To-dos mit
// `_complete`, Links als `url`, Unterseiten als eigene Zweige (Titel).
import { parseXML, type XNode } from "./xml-reader.js";
import type { Block, BlockProps, WireRecord } from "../model/records.js";
import type { WorkspaceStore } from "../store/store.js";
import { keyBetween, keysBetween } from "../sortkeys.js";
import { emptyReport, makeBlock, makeRecordID, type ImportReport } from "./builder.js";
import { decodeEntities, trimSpaces } from "./html.js";
import { plain, PLAIN, runsOf, toRichText, type Run } from "./runs.js";

export interface OutlineNode {
  text: string;
  note: string | undefined;
  url: string | undefined;
  complete: boolean;
  children: OutlineNode[];
}

/** OPML und Word benutzen denselben begrenzten XML-Leser ohne externe Ressourcen. */
export function parseOPML(xml: string): { title: string | undefined; outlines: OutlineNode[] } {
  const named = (name: string) => (n: XNode) => n.name.toLowerCase() === name;
  const root = parseXML(xml).children.find(named("opml"));
  if (!root) throw new Error("Not an OPML file (no <opml> element)");
  const title = root.children.find(named("head"))?.children.find(named("title"));
  const outline = (node: XNode): OutlineNode => {
    const a = node.attrs;
    return {
      text: a.text ?? a.title ?? "",
      note: a._note || undefined,
      url: a.url || a.htmlUrl || a.xmlUrl || undefined,
      complete: (a._complete ?? "").toLowerCase() === "true",
      children: node.children.filter(named("outline")).map(outline),
    };
  };
  return {
    title: title ? trimSpaces(title.children.map((n) => n.text).join("")) || undefined : undefined,
    outlines: root.children.find(named("body"))?.children.filter(named("outline")).map(outline) ?? [],
  };
}

/** Text einer Gliederung: Outliner speichern oft etwas HTML (<b>, <i>, <a>) im Attribut – als Klartext lesen. */
function runsOfOutline(n: OutlineNode): Run[] {
  const text = decodeEntities(n.text.replace(/<[^>]+>/g, ""));
  if (n.url && /^https?:\/\//.test(n.url)) return [{ t: text || n.url, m: { link: n.url } }];
  return text === "" ? [] : [{ t: text, m: PLAIN }];
}

/** OPML als eine Seite unter `w` (vorläufiger Schlüssel nach `afterKey`). */
export function importOPML(xml: string, fallbackTitle: string, opts: { now?: (() => number) | undefined; userID?: string | null | undefined; afterKey?: string | undefined } = {}): { records: WireRecord[]; rootKeys: string[]; report: ImportReport } {
  const now = opts.now ?? (() => (Date.now() - 978_307_200_000) / 1000);
  const userID = opts.userID === undefined ? "me" : opts.userID;
  const { title, outlines } = parseOPML(xml);
  const records: WireRecord[] = [];
  const report = emptyReport();
  const pageID = makeRecordID();
  const key = keyBetween(opts.afterKey, undefined);
  records.push({ kind: "block", data: makeBlock({ id: pageID, type: "page", parent: "w", sk: key, text: title ?? fallbackTitle, createdBy: userID }, now()) });
  report.pages = 1;
  report.rootIDs.push(pageID);
  let items = 0;
  const put = (nodes: OutlineNode[], parent: string, keys: string[] = keysBetween(nodes.length, undefined, undefined)) => {
    nodes.forEach((n, i) => {
      const id = makeRecordID();
      items += 1;
      const props: BlockProps = n.complete ? { checked: true } : {};
      records.push({ kind: "block", data: makeBlock({ id, type: n.complete ? "todo" : "bulletedList", parent, sk: keys[i]!, text: toRichText(runsOfOutline(n)), props, createdBy: userID }, now()) });
      // Notiz als erstes Kind (Absatz), dann die Unterpunkte.
      const kk = keysBetween(n.children.length + (n.note ? 1 : 0), undefined, undefined);
      if (n.note) records.push({ kind: "block", data: makeBlock({ id: makeRecordID(), type: "text", parent: "b:" + id, sk: kk[0]!, text: n.note, createdBy: userID }, now()) });
      put(n.children, "b:" + id, n.note ? kk.slice(1) : kk);
    });
  };
  put(outlines, "b:" + pageID);
  report.warnings.push(`OPML “${title ?? fallbackTitle}”: ${items} items`);
  return { records, rootKeys: [key], report };
}

// MARK: Export

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("\n", "&#10;");
const linkOf = (b: Block): string | undefined => {
  for (const r of runsOf(b.text)) if (typeof r.m.link === "string" && /^https?:\/\//.test(r.m.link)) return r.m.link;
  const u = b.props?.url;
  return typeof u === "string" && /^https?:\/\//.test(u) ? u : undefined;
};
const SKIP = new Set(["divider", "tableOfContents", "breadcrumb", "columnList", "column", "databaseInline", "databasePage", "linkedDatabase"]);

/** Eine Seite als OPML 2.0. */
export function exportOPML(store: WorkspaceStore, pageID: string): { name: string; xml: string } {
  const page = store.blocks.get(pageID);
  if (!page) throw new Error("This page doesn't exist.");
  const title = plain(runsOf(page.text)) || "Untitled";
  const lines: string[] = [];
  const walk = (parent: string, depth: number) => {
    for (const id of store.children(parent)) {
      const b = store.blocks.get(id);
      if (!b) continue;
      if (b.type === "column" || b.type === "columnList") { walk("b:" + b.id, depth); continue; }
      if (SKIP.has(b.type)) continue;
      const text = b.type === "page" ? plain(runsOf(b.text)) || "Untitled" : plain(runsOf(b.text));
      const kids = store.children("b:" + b.id).length > 0;
      if (text.trim() === "" && !kids) continue;
      const at: string[] = [`text="${esc(text)}"`];
      if (b.type === "todo" && b.props?.checked) at.push(`_complete="true"`);
      const link = linkOf(b);
      if (link) at.push(`type="link"`, `url="${esc(link)}"`);
      const pad = "  ".repeat(depth + 2);
      if (kids) {
        lines.push(`${pad}<outline ${at.join(" ")}>`);
        walk("b:" + b.id, depth + 1);
        lines.push(`${pad}</outline>`);
      } else lines.push(`${pad}<outline ${at.join(" ")}/>`);
    }
  };
  walk("b:" + pageID, 0);
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">', "  <head>", `    <title>${esc(title)}</title>`, "  </head>", "  <body>", ...lines, "  </body>", "</opml>", ""].join("\n");
  const name = (title.replace(/[\\/:*?"<>|]/g, "-").trim() || "Untitled") + ".opml";
  return { name, xml };
}
