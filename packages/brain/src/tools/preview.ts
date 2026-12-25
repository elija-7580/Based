// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Probelauf für Schreib-Werkzeuge (`dry_run: true`) und Vorschau an Rückfragen: was ein Aufruf ändern würde, als
// kurze Zeilen für Modell und Mensch. Idee aus AnyTypes Agenten-API v2 (Regel C9 „?dry_run=true on every mutation →
// would-be diff summary“); AnyType steht unter einer eigenen Source-Available-Lizenz, deshalb nur die Idee, kein Code.
import { containingPage, plainText, type WireRecord, type WorkspaceStore } from "@based/core";

export interface RecordChange { key: string; before: WireRecord | undefined; after: WireRecord | undefined }

const MAX_LINES = 12;
const clip = (s: string, n = 80) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

type BlockData = Extract<WireRecord, { kind: "block" }>["data"];

function blockText(b: BlockData): string {
  return clip(plainText(b.text ?? []).replace(/\s+/g, " ").trim());
}

/** Titel der Seite, in der ein Block steht (für „auf Seite …“); im Probelauf neu angelegte Seiten gibt es danach nicht. */
function pageOf(store: WorkspaceStore, b: BlockData): string | undefined {
  if (b.type === "page") return undefined;
  const parent = b.parent.startsWith("b:") ? b.parent.slice(2) : undefined;
  const page = parent ? containingPage(store, parent) : undefined;
  const title = page ? plainText(store.blocks.get(page)?.text ?? []).trim() : "";
  return page ? title || "Untitled" : undefined;
}

/**
 * Zeilen „+ neu“, „~ geändert“, „− gelöscht/Papierkorb“ je Block; andere Records (Datenbanken, Ansichten,
 * Properties, Workspace) als Zählung. Höchstens zwölf Blockzeilen, der Rest als „… N more“. Ausnahme: Seiten, die
 * verschwinden, stehen zuerst und vollständig da – wer das Löschen erlaubt, sieht jede betroffene Seite (25.12.2026).
 */
export function describeChanges(store: WorkspaceStore, changes: RecordChange[]): string {
  const gone: string[] = [];
  const lines: string[] = [];
  const other = new Map<string, number>();
  let blocks = 0;
  for (const c of changes) {
    const rec = c.after ?? c.before;
    if (!rec) continue;
    if (rec.kind !== "block") {
      const label = rec.kind === "view" ? "view" : rec.kind === "property" ? "property" : rec.kind;
      other.set(label, (other.get(label) ?? 0) + 1);
      continue;
    }
    const before = c.before?.kind === "block" ? c.before.data : undefined;
    const after = c.after?.kind === "block" ? c.after.data : undefined;
    const leaves = !!before && (!after || (after.trashedAt !== undefined && before.trashedAt === undefined));
    if (leaves && before.type === "page") {
      gone.push(`− page: “${blockText(before) || "Untitled"}”${after ? " (to trash)" : ""}`);
      continue;
    }
    let line: string;
    if (!before && after) line = `+ ${after.type}${blockText(after) ? `: “${blockText(after)}”` : ""}`;
    else if (before && leaves) line = `− ${before.type}${blockText(before) ? `: “${blockText(before)}”` : ""}${after ? " (to trash)" : ""}`;
    else if (before && after) {
      const t0 = blockText(before), t1 = blockText(after);
      if (t0 !== t1) line = `~ ${after.type}: “${t0}” → “${t1}”`;
      else if (before.type !== after.type) line = `~ ${before.type} → ${after.type}${t1 ? `: “${t1}”` : ""}`;
      else if (before.parent !== after.parent || before.sk !== after.sk) line = `~ moved ${after.type}${t1 ? `: “${t1}”` : ""}`;
      else line = `~ ${after.type}${t1 ? `: “${t1}”` : ""} (properties)`;
    } else continue;
    blocks++;
    const page = pageOf(store, (after ?? before)!);
    if (lines.length < MAX_LINES) lines.push(page ? `${line} — on “${clip(page, 40)}”` : line);
  }
  if (blocks > lines.length) lines.push(`… ${blocks - lines.length} more block change${blocks - lines.length === 1 ? "" : "s"}`);
  const counts = [...other].map(([k, n]) => `${n} ${k}${n === 1 ? "" : "s"}`);
  if (counts.length) lines.push(`Also changes: ${counts.join(", ")}.`);
  const all = [...gone, ...lines];
  return all.length ? all.join("\n") : "No changes.";
}

/** Werkzeug im Probelauf: läuft, wird zurückgedreht; Antwort = was es gesagt hätte plus was es geändert hätte. */
export function dryRunText(store: WorkspaceStore, name: string, run: () => string): string {
  const { result, changes } = store.dryRun(`Dry run: ${name}`, run);
  return `Dry run – nothing was changed. The call would answer:\n${result}\n\nWould change:\n${describeChanges(store, changes)}\n\nRun the same call without dry_run to do it.`;
}
