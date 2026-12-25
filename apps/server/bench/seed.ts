// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Testdaten für die Lastmessung (bench/load.ts): Seiten mit Inhalt, Datenbanken, Aufgaben und Agentenläufe, immer
// gleich (fester Zufall). Nur für einen eigenen Testserver, nie für einen echten Workspace.
import { rmSync } from "node:fs";
import { createDatabase, keysBetween, WorkspaceStore, type Block, type PropertyValue } from "@based/core";
import { AgentStore, putRecord, RUN_TYPE } from "@based/brain";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";

const WORDS = "budget launch review design kunde angebot termin notiz server backup agent mail projekt plan analyse bericht entwurf vertrag team woche monat rechnung meeting idee fehler release sync daten feature roadmap".split(" ");

export interface SeedResult { pages: string[]; databases: string[]; runs: string[]; records: number }

export function seed(store: WorkspaceStore, records: number): SeedResult {
  let x = 42;
  const rnd = (n: number) => (x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) % n;
  const words = (n: number) => Array.from({ length: n }, () => WORDS[rnd(WORDS.length)]!).join(" ");
  const id = (kind: number, n: number) => `${kind.toString(16).padStart(8, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
  const put = (blocks: Block[]) => {
    for (let i = 0; i < blocks.length; i += 5_000) store.transact("Seed", (tx) => { for (const b of blocks.slice(i, i + 5_000)) tx.put({ kind: "block", data: b }); }, { undoable: false });
  };
  const at = 780_000_000;
  // Von hundert Records: rund 68 Inhaltsblöcke, 25 Datenbankzeilen, 5 Seiten, 2 Läufe.
  const pageCount = Math.round(records * 0.05), perPage = 14, rows = Math.round(records * 0.25), runs = Math.round(records * 0.02);
  const pages: string[] = [], blocks: Block[] = [], keys = keysBetween(pageCount, undefined, undefined), inner = keysBetween(perPage, undefined, undefined);
  for (let p = 0; p < pageCount; p++) {
    const page = id(1, p);
    pages.push(page);
    // Jede vierte Seite steht oben, die übrigen darunter (drei Ebenen).
    const parent = p % 4 === 0 ? "w" : `b:${id(1, Math.floor(p / 4))}`;
    blocks.push({ id: page, type: "page", parent, sk: keys[p]!, text: `Page ${p} ${words(4)}`, createdAt: at, updatedAt: at + p } as unknown as Block);
    for (let i = 0; i < perPage; i++) {
      const text = i % 5 === 4 && p > 0 ? [{ t: words(6) + " " }, { t: "Link", a: { l: `based://page/${id(1, rnd(p))}` } }] : words(12 + rnd(20));
      blocks.push({ id: id(2, p * perPage + i), type: i % 7 === 0 ? "heading2" : i % 3 === 0 ? "toDo" : "paragraph", parent: `b:${page}`, sk: inner[i]!, text, createdAt: at, updatedAt: at + p } as unknown as Block);
    }
  }
  put(blocks);
  const databases: string[] = [], perDatabase = 5_000;
  for (let done = 0, d = 0; done < rows; d++) {
    const made = createDatabase(store, { parent: "w", title: `Database ${d}`, sampleRows: 0 });
    databases.push(made.databaseID);
    const db = store.databases.get(made.databaseID)!;
    const n = Math.min(perDatabase, rows - done), sks = keysBetween(n, undefined, undefined);
    const select = db.properties.find((p) => p.type === "multiSelect" || p.type === "select");
    put(Array.from({ length: n }, (_, i) => {
      const values: Record<string, PropertyValue> = {};
      if (select?.options?.length) values[select.id] = (select.type === "select" ? { select: select.options[i % select.options.length]!.id } : { multiSelect: [select.options[i % select.options.length]!.id] }) as unknown as PropertyValue;
      return { id: id(3 + d, i), type: "page", parent: `d:${made.databaseID}`, sk: sks[i]!, text: `Row ${i} ${words(5)}`, values, createdAt: at, updatedAt: at + i } as unknown as Block;
    }));
    done += n;
  }
  const agents = new AgentStore(store), runIDs: string[] = [];
  const base = agents.createRun({ title: "Template", prompt: "x", status: "done" } as never).data;
  for (let i = 0; i < runs; i += 1_000) {
    store.transact("Seed", (tx) => {
      for (let r = i; r < Math.min(runs, i + 1_000); r++) {
        const run = id(0xa0, r);
        runIDs.push(run);
        putRecord(store, tx, RUN_TYPE, run, `Run ${r}`, { ...base, status: r % 9 === 0 ? "failed" : "done", prompt: words(40), result: words(120) });
      }
    }, { undoable: false });
  }
  return { pages, databases, runs: runIDs, records: store.exportRecords().length };
}

/** Datei neu anlegen und füllen. */
export function seedFile(path: string, records: number): SeedResult {
  for (const end of ["", "-wal", "-shm"]) rmSync(path + end, { force: true });
  const db = openNodeDatabase(path);
  const { store } = openWorkspace(db, { node: "seed", propertyRecords: true });
  const result = seed(store, records);
  db.close();
  return result;
}
