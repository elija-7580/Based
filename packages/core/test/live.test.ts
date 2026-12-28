// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Nachgeführte Stände (store/live.ts, store/live-outline.ts) müssen nach jeder Änderung dasselbe sagen wie eine
// Rechnung über alle Blöcke – auch nach Undo, Probelauf, Abbruch, fremden Records und innerhalb einer Transaktion.
import { describe, expect, it } from "vitest";
import {
  backlinksTo, buildOutline, heldBacklinks, heldWorkspaceFiles, isPageLike, makeBlock, meetingBlocks, MemoryPersistence, rowCount, rowsOf, sidebarTree,
  workspaceFiles, WorkspaceStore, type Block, type Outline, type WireRecord,
} from "../src/index.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const stamp = { millis: 1, counter: 0, node: "s" };
const hash = (n: number) => String(n % 10).repeat(64);
const TYPES = ["page", "text", "text", "toggle", "databaseInline", "databasePage", "meeting"] as const;
const SKS = ["a0", "a1", "a2", "b0", "Zz"];

/** Ohne Papierkorb und Datenbank-Art: beides nennt `sidebarTree` nicht. */
const tree = (o: Pick<Outline, "workspaceName" | "sections" | "children" | "favorites" | "nodes">) => ({
  workspaceName: o.workspaceName, sections: o.sections, children: o.children, favorites: o.favorites,
  nodes: Object.fromEntries(Object.entries(o.nodes).map(([id, { libraryType: _, ...n }]) => [id, n])),
});

/** `ordered`: Reihenfolge zählt mit. Ein abgebrochener Schritt hängt Gelöschtes beim Zurückdrehen hinten an, ohne es zu melden. */
function check(s: WorkspaceStore, at: string, ordered: boolean) {
  expect(tree(sidebarTree(s)), `Gliederung ${at}`).toEqual(tree(buildOutline(s)));
  if (ordered) expect([...heldWorkspaceFiles(s)], `Dateien ${at}`).toEqual([...workspaceFiles(s)]);
  else expect([...heldWorkspaceFiles(s).keys()].sort(), `Dateien ${at}`).toEqual([...workspaceFiles(s).keys()].sort());
  const meetings: string[] = [];
  s.scanBlocks([], (b) => { if (b.type === "meeting") meetings.push(b.id); });
  const held = meetingBlocks(s).map((b) => b.id);
  expect(ordered ? held : held.sort(), `Meetings ${at}`).toEqual(ordered ? meetings : meetings.sort());
  for (const db of ["db1", "db2"]) expect(rowCount(s, db), `Zeilen ${db} ${at}`).toBe(rowsOf(s, db).length);
  for (const b of s.blocks.values()) if (isPageLike(b)) expect(heldBacklinks(s, b.id), `Backlinks ${b.id} ${at}`).toEqual(backlinksTo(s, b.id));
}

function randomBlock(rnd: () => number, id: string, ids: readonly string[]): Block {
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const r = rnd();
  const parent = r < 0.3 || !ids.length ? "w" : r < 0.5 ? "d:" + pick(["db1", "db2"]) : r < 0.55 ? "b:late" + Math.floor(rnd() * 3) : "b:" + pick(ids);
  const type = parent.startsWith("d:") ? "page" : pick(TYPES);
  const props: Record<string, unknown> = {};
  if (type.startsWith("database")) props.databaseID = pick(["db1", "db2"]);
  if (rnd() < 0.2) props.files = [{ id: hash(Math.floor(rnd() * 10)), name: rnd() < 0.8 ? "f" + id : "", size: 5 }];
  if (rnd() < 0.1) props.icon = "🙂";
  if (parent === "w" && rnd() < 0.2) props.teamspace = "ts1";
  const text = rnd() < 0.3 && ids.length ? [{ text: "x", pageMention: pick(ids) }] : "T" + id;
  return makeBlock({ id, type, parent, sk: pick(SKS), text, props } as Parameters<typeof makeBlock>[0], 1) as Block;
}

function start(seed: number, lazy: boolean) {
  const rnd = rng(seed);
  const ids: string[] = [];
  const records: WireRecord[] = [
    { kind: "workspace", data: { id: "workspace", name: "W", favorites: ["n5", "n11", "n17", "n23", "late1"], teamspaces: [{ id: "ts1", name: "Team" }], createdAt: 0, updatedAt: 0, stamp } } as never,
    ...["db1", "db2"].map((id, i) => ({ kind: "database", data: { id, blockID: "n" + i, title: id, properties: [], createdAt: 0, updatedAt: 0, stamp } }) as never),
  ];
  for (let i = 0; i < 30; i++) { records.push({ kind: "block", data: { ...randomBlock(rnd, "n" + i, ids), stamp } } as never); ids.push("n" + i); }
  return { rnd, ids, store: new WorkspaceStore({ persistence: new MemoryPersistence(records), node: "n", lazy }) };
}

describe("nachgeführte Stände", () => {
  for (const lazy of [false, true]) for (let seed = 1; seed <= 25; seed++) {
    it(`gleich wie neu gerechnet, ${lazy ? "nach Bedarf" : "voll"} geladen (Saat ${seed})`, () => {
      const { rnd, ids, store: s } = start(seed, lazy);
      const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
      let aborted = false;
      // Nach Bedarf geladene Blöcke stehen in anderer Reihenfolge im Speicher; dort zählt nur der Inhalt.
      const verify = lazy
        ? (at: string) => {
          expect(tree(sidebarTree(s)), at).toEqual(tree(buildOutline(s)));
          expect([...heldWorkspaceFiles(s).keys()].sort(), at).toEqual([...workspaceFiles(s).keys()].sort());
          for (const id of ids) if (isPageLike(s.blocks.get(id))) expect(heldBacklinks(s, id).sort(), at).toEqual(backlinksTo(s, id).sort());
          for (const db of ["db1", "db2"]) expect(rowCount(s, db), at).toBe(rowsOf(s, db).length);
        }
        : (at: string) => check(s, at, !aborted);
      verify("am Anfang");
      const step = (n: number) => {
        const r = rnd(), id = pick(ids);
        const live = s.blocks.get(id);
        s.transact("Step", (tx) => {
          if (r < 0.3 || !live) {
            const fresh = rnd() < 0.2 ? "late" + Math.floor(rnd() * 3) : "s" + n;
            tx.put({ kind: "block", data: randomBlock(rnd, fresh, ids) });
            if (!ids.includes(fresh)) ids.push(fresh);
          } else if (r < 0.4) tx.update(id, (b) => { b.sk = pick(SKS); });
          else if (r < 0.5) tx.update(id, (b) => { if (b.trashedAt === undefined) b.trashedAt = n; else delete b.trashedAt; });
          else if (r < 0.6) tx.update(id, (b) => { b.text = [{ text: "y", pageMention: pick(ids) }] as unknown as NonNullable<Block["text"]>; });
          else if (r < 0.7) tx.update(id, (b) => { b.type = b.parent.startsWith("d:") ? "page" : pick(TYPES); });
          else if (r < 0.8) tx.update(id, (b) => { b.parent = rnd() < 0.5 ? "w" : "d:" + pick(["db1", "db2"]); });
          else if (r < 0.9) tx.update(id, (b) => { b.props = { ...b.props, files: [{ id: hash(n), name: "neu" }] } as unknown as NonNullable<Block["props"]>; });
          else tx.remove(`block:${id}`);
        });
      };
      for (let n = 0; n < 40; n++) {
        const r = rnd();
        if (r < 0.75) step(n);
        else if (r < 0.85) s.undo();
        else if (r < 0.92) {
          aborted = true;
          // Probelauf: innen gilt der vorläufige Stand, danach wieder der alte.
          expect(() => s.atomic("Try", () => { step(n); step(n + 100); verify(`im Probelauf ${n}`); throw new Error("stop"); })).toThrow("stop");
        } else s.redo();
        verify(`nach Schritt ${n}`);
      }
    });
  }

  it("Schreiben in einer Seite und in Zeilen baut die Gliederung nicht neu", () => {
    const s = new WorkspaceStore({ node: "n" });
    const put = (id: string, type: string, parent: string) => s.transact("New", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type, parent, sk: "a0", text: id }, 1) }));
    put("P", "page", "w"); put("T", "text", "b:P"); put("R", "page", "d:db1");
    const first = sidebarTree(s);
    put("T2", "text", "b:P");
    s.transact("Type", (tx) => { tx.update("T", (b) => { b.text = "mehr"; }); tx.update("R", (b) => { b.text = "Zeile"; }); });
    expect(sidebarTree(s)).toBe(first);
    put("Q", "page", "b:P");
    expect(sidebarTree(s).children.P).toEqual(["Q"]);
  });
});
