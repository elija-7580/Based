// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme F3 (22.12.2026): ein realistischer Notion-Export (fixtures/notion-real-export.ts) kommt vollständig an –
// in jeder Form, in der Notion ihn schreibt. Jede Abweichung ist aus Sicht des Nutzers Datenverlust.
import { describe, expect, it } from "vitest";
import { ImportFiles, importNotionItems, MemoryAssetSink, MemoryPersistence, plainText, WorkspaceStore, type Block, type Database, type ImportReport } from "../src/index.js";
import { dashed, htmlExport, labWorld, markdownExport, nestedZip, type ExportStyle, type RBody, type RDatabase, type RPage, type RWorld } from "./fixtures/notion-real-export.js";

function load(zip: Uint8Array): { s: WorkspaceStore; r: ImportReport } {
  const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const f = new ImportFiles([["Export-0a1b2c3d-1111-4222-8333-444455556666.zip", zip]]);
  const r = importNotionItems(s, [{ files: f, path: "Export-0a1b2c3d-1111-4222-8333-444455556666.zip" }], { assets: new MemoryAssetSink(), warnMissingFiles: true });
  return { s, r };
}

const live = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => !b.deletedAt);
const kids = (s: WorkspaceStore, parent: string) => s.children(parent).map((id) => s.blocks.get(id)!).filter((b) => !b.deletedAt);
/** Aller Text unter einem Container (Seiteninhalt samt Verschachtelung, ohne Unterseiten und Datenbanken). */
function textUnder(s: WorkspaceStore, parent: string): string {
  return kids(s, parent).filter((b) => b.type !== "page" && b.type !== "databaseInline" && b.type !== "databasePage")
    .map((b) => plainText(b.text) + " " + textUnder(s, "b:" + b.id)).join(" ");
}
const bodyTexts = (items: RBody[]): string[] => items.flatMap((b) => ("text" in b ? [b.text, ...(b.t === "toggle" ? bodyTexts(b.children) : [])] : []));
const relIDs = (b: Block, propID: string): string[] => (b.values?.[propID] as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];

/** Vergleicht den importierten Workspace mit der Beschreibung; gibt jede Abweichung als Satz zurück. */
function audit(w: RWorld, s: WorkspaceStore, format: "md" | "html", style: ExportStyle): string[] {
  const out: string[] = [];
  const dbs = [...s.databases.values()].filter((d) => !d.deletedAt);
  const rowsOf = (d: Database) => kids(s, "d:" + d.id).filter((b) => b.type === "page");
  const containers = live(s).filter((b) => b.type === "databaseInline" || b.type === "databasePage");

  // 1. Jede Datenbank genau einmal, mit Namen, Spalten und allen Zeilen.
  const found = new Map<string, Database>();
  for (const [id, d] of w.dbs) {
    // Ohne Namen in Notion: der Name der Ansicht, wenn der Export ihn nennt – sonst bleibt sie namenlos wie dort.
    const want = d.title !== "" ? d.title : style.viewCSV ? d.views?.[0] ?? "" : "";
    const hits = dbs.filter((x) => plainText(x.title) === want && rowsOf(x).length === d.rows.length && (d.rows.length > 0 || x.blockID === dashed(id)));
    if (hits.length === 0) {
      const same = dbs.filter((x) => plainText(x.title) === want).map((x) => rowsOf(x).length);
      out.push(`database “${want}”: expected ${d.rows.length} rows, found ${same.length ? "databases with " + same.join("/") + " rows" : "no such database"}`);
      continue;
    }
    found.set(id, hits[0]!);
  }
  const expectedDBs = w.dbs.size;
  if (dbs.length !== expectedDBs) out.push(`expected ${expectedDBs} databases, found ${dbs.length}: ${dbs.map((d) => `“${plainText(d.title)}” (${rowsOf(d).length})`).join(", ")}`);
  const nameless = [...w.dbs.values()].filter((d) => d.title === "" && !style.viewCSV).length;
  if (dbs.filter((d) => plainText(d.title).trim() === "").length > nameless) out.push(`${dbs.filter((d) => plainText(d.title).trim() === "").length - nameless} database(s) have no name`);
  for (const d of dbs) if (/[0-9a-f]{32}/i.test(plainText(d.title))) out.push(`a database is named after its file: “${plainText(d.title)}”`);

  // 2. Zeilen: Titel, Inhalt, Werte, Relationen in beide Richtungen.
  const rowBlock = new Map<string, Block>();
  for (const [id, d] of w.dbs) {
    const db = found.get(id);
    if (!db) continue;
    const blocks = rowsOf(db);
    const used = new Set<string>();
    for (const r of d.rows) {
      const wantBody = bodyTexts(r.body);
      // Zeile über die Notion-ID, sonst über Titel (+ Inhalt bei gleichem Titel).
      const b = blocks.find((x) => x.id === dashed(r.id)) ?? blocks.find((x) => !used.has(x.id) && plainText(x.text) === r.title && wantBody.every((t) => textUnder(s, "b:" + x.id).includes(t)))
        ?? blocks.find((x) => !used.has(x.id) && plainText(x.text) === r.title);
      if (!b) { out.push(`${d.title}: row “${r.title}” is missing`); continue; }
      used.add(b.id);
      rowBlock.set(r.id, b);
      const got = textUnder(s, "b:" + b.id);
      for (const t of wantBody) if (!got.includes(t)) out.push(`${d.title} → “${r.title}”: row content lost: “${t}”`);
      for (const p of d.props) {
        if (p.type === "title") continue;
        const sp = db.properties.find((x) => x.name === p.name);
        if (!sp) { out.push(`${d.title}: column “${p.name}” is missing`); continue; }
        const v = r.values[p.name];
        if (v === undefined || v === false) continue;
        if (p.type === "created") continue; // Systemspalte, steht am Block
        if (b.values?.[sp.id] === undefined) out.push(`${d.title} → “${r.title}”: value of “${p.name}” is missing`);
        if (p.type === "person" && Array.isArray(v) && format === "html") {
          // Personen mit genau ihrem Namen (nicht „E“ vom Bildchen + „Elija“). Die CSV kennt den Typ nicht (Text oder Auswahl).
          const names = (b.values?.[sp.id] as { person?: { _0: string[] } } | undefined)?.person?._0;
          if (JSON.stringify(names) !== JSON.stringify(v)) out.push(`${d.title} → “${r.title}”: “${p.name}” is ${JSON.stringify(names)}, expected ${JSON.stringify(v)}`);
        }
        if (p.type === "files") {
          const files = (b.values?.[sp.id] as { files?: { _0: { name: string; asset?: unknown }[] } } | undefined)?.files?._0;
          if (!files?.[0]?.asset) out.push(`${d.title} → “${r.title}”: file in “${p.name}” is not stored`);
        }
      }
    }
  }
  // Spaltentypen: was der Export hergibt. CSV kennt keine Typen – Personen, Rollups und Formeln bleiben dort Werte.
  const TYPES: Partial<Record<string, string>> = { status: "status", date: "date", number: "number", checkbox: "checkbox", url: "url", email: "email", files: "files", multi: "multiSelect", select: "select" };
  for (const [id, d] of w.dbs) {
    const db = found.get(id);
    if (!db || d.rows.length === 0) continue;
    for (const p of d.props) {
      const sp = db.properties.find((x) => x.name === p.name), want = TYPES[p.type];
      if (!sp || want === undefined || sp.type === want) continue;
      // Eine Auswahl mit lauter verschiedenen Werten ist in der CSV von Text nicht zu unterscheiden.
      if (format === "md" && p.type === "select" && sp.type === "text") continue;
      out.push(`${d.title}: column “${p.name}” is ${sp.type}, expected ${want}`);
    }
    const st = db.properties.find((x) => x.type === "status" && x.options?.some((o) => o.name === "Done"));
    if (st) {
      const done = st.options!.find((o) => o.name === "Done")!;
      if (st.statusGroups?.find((g) => g.optionIDs.includes(done.id))?.name !== "Complete") out.push(`${d.title}: status “Done” is not in the group “Complete”`);
    }
  }
  for (const [id, d] of w.dbs) {
    const db = found.get(id);
    if (!db) continue;
    for (const p of d.props) {
      if (p.type !== "relation") continue;
      const sp = db.properties.find((x) => x.name === p.name);
      if (!sp) continue;
      const target = found.get(p.target!);
      if (sp.type !== "relation") { out.push(`${d.title}: “${p.name}” is ${sp.type}, not a relation`); continue; }
      if (target && sp.relation?.databaseID !== target.id) out.push(`${d.title}: relation “${p.name}” points to another database than “${w.dbs.get(p.target!)!.title}”`);
      for (const r of d.rows) {
        const v = r.values[p.name];
        const b = rowBlock.get(r.id);
        if (!b || v === undefined || typeof v !== "object" || Array.isArray(v) || !("rel" in v)) continue;
        const want = v.rel.map((x) => rowBlock.get(x)?.id).sort();
        const got = relIDs(b, sp.id).slice().sort();
        if (JSON.stringify(want) !== JSON.stringify(got)) out.push(`${d.title} → “${r.title}”: relation “${p.name}” has ${got.length} of ${want.length} links${want.length === got.length ? " (wrong rows)" : ""}`);
      }
    }
  }

  // 3. Seiten: Inhalt, Unterseiten, Bilder, Datenbanken und verknüpfte Ansichten an ihrem Platz.
  const pageBlock = (p: RPage, parent?: string): Block | undefined => live(s).find((b) => b.type === "page" && plainText(b.text) === p.title && !b.parent.startsWith("d:") && (parent === undefined || b.parent === parent));
  const checkBody = (label: string, items: RBody[], block: Block) => {
    const got = textUnder(s, "b:" + block.id);
    for (const t of bodyTexts(items)) if (!got.includes(t)) out.push(`${label}: content lost: “${t}”`);
    const below = (parent: string): Block[] => kids(s, parent).flatMap((b) => [b, ...(b.type === "page" || b.type === "databaseInline" || b.type === "databasePage" ? [] : below("b:" + b.id))]);
    const all = below("b:" + block.id);
    const walk = (list: RBody[]) => {
      for (const b of list) {
        if (b.t === "toggle") walk(b.children);
        else if (b.t === "img") { if (!all.some((x) => x.type === "image" && x.props?.asset !== undefined)) out.push(`${label}: image “${b.file}” is not stored`); }
        else if (b.t === "sub") {
          const sub = w.pages.get(b.page)!;
          const sb = all.find((x) => x.type === "page" && plainText(x.text) === sub.title);
          if (!sb) out.push(`${label}: subpage “${sub.title}” is not below its page`);
          else checkBody(`${label} / ${sub.title}`, sub.body, sb);
        } else if (b.t === "db") {
          const d = w.dbs.get(b.db)!, db = found.get(b.db);
          if (db && !all.some((x) => x.type === "databaseInline" && x.props?.databaseID === db.id)) out.push(`${label}: inline database “${d.title || d.views?.[0]}” is not on its page`);
        } else if (b.t === "linked") {
          const d = w.dbs.get(b.db)!, db = found.get(b.db);
          const here = all.filter((x) => x.type === "databaseInline");
          if (db && !here.some((x) => x.props?.databaseID === db.id)) {
            const shown = here.map((x) => { const y = s.databases.get(x.props?.databaseID ?? ""); return y ? `“${plainText(y.title)}” (${rowsOf(y).length} rows)` : "nothing"; });
            out.push(`${label}: linked view “${b.view}” does not show the rows of “${d.title}” (page shows: ${shown.join(", ") || "no database"})`);
          }
        } else if (b.t === "mention") {
          const target = rowBlock.get(b.page);
          const ok = target !== undefined && all.some((x) => Array.isArray(x.text) && x.text.some((r) => (r.mention as { page?: { _0?: string } } | undefined)?.page?._0 === target.id || r.m?.link === "based://page/" + target.id));
          if (!ok) out.push(`${label}: link to “${plainText(target?.text)}” is not a page link`);
        }
      }
    };
    walk(items);
  };
  for (const [id, p] of w.pages) {
    if (!w.roots.includes(id)) continue;
    const b = pageBlock(p, "w");
    if (!b) { out.push(`page “${p.title}” is missing at the top level`); continue; }
    if (p.icon !== undefined && format === "html" && b.props?.icon !== p.icon) out.push(`page “${p.title}”: icon lost`);
    checkBody(p.title, p.body, b);
  }
  for (const [id, d] of w.dbs) for (const r of d.rows) { const b = rowBlock.get(r.id); if (b) checkBody(`${d.title} → “${r.title}”`, r.body.filter((x) => !("text" in x)), b); void id; }

  // 4. Nichts doppelt: jede Zeile der Beschreibung genau einmal im Workspace, keine verwaisten Container.
  const wantRows = [...w.dbs.values()].reduce((n, d) => n + d.rows.length, 0);
  const gotRows = live(s).filter((b) => b.type === "page" && b.parent.startsWith("d:")).length;
  if (gotRows !== wantRows) out.push(`expected ${wantRows} rows in all databases, found ${gotRows}`);
  for (const c of containers) if (!s.databases.has(c.props?.databaseID ?? "")) out.push(`a database block points to nothing (${c.id})`);
  const wantPages = w.pages.size;
  const gotPages = live(s).filter((b) => b.type === "page" && !b.parent.startsWith("d:")).length;
  if (gotPages !== wantPages) out.push(`expected ${wantPages} pages outside databases, found ${gotPages}: ${live(s).filter((b) => b.type === "page" && !b.parent.startsWith("d:")).map((b) => plainText(b.text)).join(", ")}`);
  return out;
}

const STYLES: [string, ExportStyle][] = [
  ["Ordner mit ID", { folderIDs: true, viewCSV: false }],
  ["Ordner ohne ID", { folderIDs: false, viewCSV: false }],
  ["Ordner mit ID, Ansichts-CSV", { folderIDs: true, viewCSV: true }],
  ["Ordner ohne ID, Ansichts-CSV", { folderIDs: false, viewCSV: true }],
];

describe("Notion-Export eines echten Workspaces kommt vollständig an", () => {
  for (const [name, style] of STYLES) {
    it(`Markdown & CSV · ${name}`, () => {
      const w = labWorld();
      const { s, r } = load(nestedZip(markdownExport(w, style)));
      const problems = audit(w, s, "md", style);
      if (process.env.BASED_AUDIT) console.log(`\n== MD ${name}\n` + problems.join("\n") + "\nwarnings: " + r.warnings.join(" | "));
      expect(problems).toEqual([]);
    });
    it(`HTML · ${name}`, () => {
      const w = labWorld();
      const { s, r } = load(nestedZip(htmlExport(w, style)));
      const problems = audit(w, s, "html", style);
      if (process.env.BASED_AUDIT) console.log(`\n== HTML ${name}\n` + problems.join("\n") + "\nwarnings: " + r.warnings.join(" | "));
      expect(problems).toEqual([]);
    });
  }
});

describe("Notion-Export: Zeilenseiten gehen nicht verloren", () => {
  const enc = new TextEncoder();
  const D = "d".repeat(32), id = (n: number) => n.toString(16).padStart(32, "a");
  const zipOf = (files: Record<string, string>) => nestedZip(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, enc.encode(v)])));
  const rows = (s: WorkspaceStore) => { const db = [...s.databases.values()][0]!; return kids(s, "d:" + db.id).map((b) => ({ b, title: plainText(b.text), text: textUnder(s, "b:" + b.id), db })); };

  it("ein gekürzter Dateiname mit ersetzten Sonderzeichen findet seine Zeile über die Überschrift", () => {
    const long = "Quarterly review: what went well / what did not — and the follow-ups for the whole team (Q4)";
    const { s } = load(zipOf({
      [`Notes ${D}.csv`]: `Name,Kind\n"${long}",A\nShort,B\n`,
      [`Notes ${D}/Quarterly review what went well what did not — an ${id(1)}.md`]: `# ${long}\n\nKind: A\n\nThe long row keeps its body.\n`,
      [`Notes ${D}/Short ${id(2)}.md`]: "# Short\n\nKind: B\n\nShort body.\n",
    }));
    const r = rows(s);
    expect(r.map((x) => x.title)).toEqual([long, "Short"]);
    expect(r[0]!.text).toContain("The long row keeps its body.");
    expect(r[0]!.b.id).toBe(dashed(id(1)));
  });

  it("zwei Zeilen mit gleichem Titel bekommen je ihren eigenen Inhalt (Eigenschaftszeilen entscheiden)", () => {
    const { s } = load(zipOf({
      [`Notes ${D}.csv`]: "Name,Kind,Day\nStandup,B,\"January 6, 2026\"\nStandup,A,\"January 5, 2026\"\n",
      [`Notes ${D}/Standup ${id(1)}.md`]: "# Standup\n\nKind: A\nDay: January 5, 2026\n\nBody of A.\n",
      [`Notes ${D}/Standup ${id(2)}.md`]: "# Standup\n\nKind: B\nDay: January 6, 2026\n\nBody of B.\n",
    }));
    const r = rows(s);
    const kind = r[0]!.db.properties.find((p) => p.name === "Kind")!;
    const name = (b: Block) => plainText((b.values?.[kind.id] as { text: { _0: string } }).text._0);
    expect(r.map((x) => `${name(x.b)}:${x.text.trim()}`)).toEqual(["B:Body of B.", "A:Body of A."]);
  });

  it("Zeilenseiten, die die exportierte Ansicht nicht zeigt, werden Zeilen (mit Werten) statt zu verschwinden", () => {
    const { s, r } = load(zipOf({
      [`Notes ${D}.csv`]: "Name,Kind,Done\nVisible,A,No\nAlso visible,A,No\n",
      [`Notes ${D}/Visible ${id(1)}.md`]: "# Visible\n\nKind: A\nDone: No\n\nVisible body.\n",
      [`Notes ${D}/Also visible ${id(3)}.md`]: "# Also visible\n\nKind: A\nDone: No\n",
      [`Notes ${D}/Filtered out ${id(2)}.md`]: "# Filtered out\n\nKind: Archive\nDone: Yes\n\nHidden by the view, still mine.\n",
    }));
    const all = rows(s);
    expect(all.map((x) => x.title)).toEqual(["Visible", "Also visible", "Filtered out"]);
    expect(all[2]!.text).toContain("Hidden by the view, still mine.");
    expect(all[2]!.text).not.toContain("Kind:");
    const kind = all[0]!.db.properties.find((p) => p.name === "Kind")!;
    expect(kind.options!.map((o) => o.name)).toContain("Archive");
    expect(all[2]!.b.values?.[kind.id]).toBeDefined();
    expect(all[2]!.b.id).toBe(dashed(id(2)));
    expect(r.warnings.join(" ")).toContain("1 row page wasn't listed in the CSV");
  });

  it("ein zweiter Import desselben Exports legt nichts doppelt an", () => {
    for (const make of [markdownExport, htmlExport]) {
      const w = labWorld();
      const zip = nestedZip(make(w, { folderIDs: true, viewCSV: true }));
      const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
      const run = () => importNotionItems(s, [{ files: new ImportFiles([["Export.zip", zip]]), path: "Export.zip" }], { assets: new MemoryAssetSink() });
      run();
      const before = live(s).length, dbs = s.databases.size;
      run();
      expect([live(s).length, s.databases.size]).toEqual([before, dbs]);
    }
  });
});

export { audit, load };
export type { RDatabase };
