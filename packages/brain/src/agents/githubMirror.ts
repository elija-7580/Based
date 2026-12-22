// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub an der Aufgabe (Abnahme Runde 2, Abschnitt 5; BSD-678): Labels, verknüpfte Pull Requests mit CI-Status und
// Kommentare eines Issues stehen an seiner Zeile im Aufgaben-Tracker. Richtung nur GitHub → Based; zurück schreibt
// allein der Server nach einer ausdrücklichen Freigabe (apps/server/src/github.ts).
//
// Alles, was von GitHub kommt (Titel, Label-Namen, Kommentartext, Namen), ist fremder Text: er wird angezeigt, aber
// nie als Auftrag an einen Agenten gegeben. Ein gespiegelter Kommentar startet deshalb auch mit „@Agent“ keinen Lauf.
//
// Datenformat (docs/data-format.md, 22. 12. 2026): nur additiv. Die Felder „Labels“ (Mehrfachauswahl) und „Pull
// request“ (Text mit Link) entstehen im Tracker erst, wenn ein Issue ein Label bzw. einen Pull Request hat. Ein
// Kommentar ist ein gewöhnlicher `taskComment` mit `author: "github:<login>"` und abgeleiteter Kennung.
import { addOption, addProperty, databaseOfRow, derivedID, isTrashed, pv, setValue, type Database, type PropertyValue, type WorkspaceStore } from "@based/core";
import { fromMs, getRecord, putRecord, removeRecord, updateRecord, type Rec } from "./records.js";
import type { GithubChecks, GithubPull, GithubPullState, TaskData } from "./task.js";
import { COMMENT_MAX, COMMENT_TYPE, GITHUB_AUTHOR, type CommentData } from "./taskComments.js";
import { githubIssueRowID } from "./taskCreate.js";

export const GITHUB_LABELS_PROPERTY = "Labels";
export const GITHUB_PULLS_PROPERTY = "Pull request";
export const GITHUB_MAX_LABELS = 20;
export const GITHUB_MAX_PULLS = 10;

export interface IssueRef { projectID: string; repo: string; number: number }

const PULL_STATE: Record<GithubPullState, string> = { open: "open", draft: "draft", merged: "merged", closed: "closed" };
const CHECKS: Record<GithubChecks, string> = { passing: "checks passing", failing: "checks failing", running: "checks running" };

/** „#12 open · checks failing“ – eine Zeile je Pull Request, für Zelle, Karte und Detail. */
export function pullLine(p: Pick<GithubPull, "number" | "state" | "checks">): string {
  // Nach dem Merge oder Schließen sagt der CI-Status nichts mehr über die Aufgabe.
  const checks = p.checks && (p.state === "open" || p.state === "draft") ? ` · ${CHECKS[p.checks] ?? p.checks}` : "";
  return `#${p.number} ${PULL_STATE[p.state] ?? p.state}${checks}`;
}
export const pullURL = (repo: string, number: number) => `https://github.com/${repo}/pull/${number}`;
export const issueURL = (repo: string, number: number) => `https://github.com/${repo}/issues/${number}`;

/** Der Auftrag (Request), der das Issue trägt, zu einer Zeile des Trackers – oder nichts, wenn sie kein Issue spiegelt. */
export function githubTaskOfRow<T extends { id: string; data: Pick<TaskData, "githubIssue" | "projectID"> }>(tasks: readonly T[], rowID: string): T | undefined {
  return tasks.find((t) => t.data.githubIssue && t.data.projectID && githubIssueRowID(t.data.projectID, t.data.githubIssue.repo, t.data.githubIssue.number) === rowID);
}

function liveRow(store: WorkspaceStore, ref: IssueRef): { id: string; db: Database } | undefined {
  if (store.isReadOnly) return undefined;
  const id = githubIssueRowID(ref.projectID, ref.repo, ref.number);
  const db = store.blocks.has(id) ? databaseOfRow(store, id) : undefined;
  if (!db || db.locked || isTrashed(store, id)) return undefined;
  return { id, db };
}

const same = (a: PropertyValue | undefined, b: PropertyValue | null) => JSON.stringify(a ?? null) === JSON.stringify(b);

function property(store: WorkspaceStore, db: Database, name: string, type: string, create: boolean): string | undefined {
  const found = db.properties.find((p) => p.type === type && p.name.trim().toLowerCase() === name.toLowerCase());
  if (found || !create) return found?.id;
  return addProperty(store, db.id, name, type);
}

/**
 * Labels und Pull Requests des Issues an seine Zeile schreiben. Nur angegebene Teile werden angefasst; ein Feld
 * entsteht erst mit dem ersten Wert. Nichts geschieht, wenn die Zeile fehlt (gelöscht, nie gespiegelt) oder der
 * Tracker gesperrt ist. Die Rückgabe sagt, ob sich etwas geändert hat.
 */
export function mirrorIssueExtras(store: WorkspaceStore, ref: IssueRef, extras: { labels?: readonly string[] | undefined; pulls?: readonly GithubPull[] | undefined }): boolean {
  const row = liveRow(store, ref);
  if (!row) return false;
  let changed = false;
  store.atomic("GitHub details", () => {
    if (extras.labels) {
      const names = [...new Set(extras.labels.map((l) => l.trim()).filter(Boolean))].slice(0, GITHUB_MAX_LABELS);
      const propID = property(store, row.db, GITHUB_LABELS_PROPERTY, "multiSelect", names.length > 0);
      if (propID) {
        const ids = names.map((n) => addOption(store, row.db.id, propID, n)).filter((x): x is string => !!x);
        const next = ids.length ? pv("multiSelect", ids) : null;
        if (!same(store.blocks.get(row.id)?.values?.[propID], next)) { setValue(store, row.id, propID, next); changed = true; }
      }
    }
    if (extras.pulls) {
      const pulls = extras.pulls.slice(0, GITHUB_MAX_PULLS);
      const propID = property(store, row.db, GITHUB_PULLS_PROPERTY, "text", pulls.length > 0);
      if (propID) {
        const runs = pulls.flatMap((p, i) => [...(i ? [{ t: ", " }] : []), { t: pullLine(p), m: { link: pullURL(ref.repo, p.number) } }]);
        const next = runs.length ? pv("text", runs) : null;
        if (!same(store.blocks.get(row.id)?.values?.[propID], next)) { setValue(store, row.id, propID, next); changed = true; }
      }
    }
  });
  return changed;
}

export interface IssueComment {
  id: number;
  /** GitHub-Login. */
  author: string;
  body: string;
  /** Unix-Millisekunden. */
  createdAt: number;
}

export const githubCommentID = (rowID: string, commentID: number) => derivedID("github-comment", rowID, String(commentID));
const clean = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" ? "\n" : " ")).trim().slice(0, max);

/**
 * Kommentare des Issues als Kommentare der Aufgabe (lesbar im Verlauf der Zeile). Neu angelegt oder im Text
 * nachgezogen; ein in Based gelöschter Kommentar kommt nicht wieder. `removed`: auf GitHub gelöschte Kommentare.
 * Schreibt nie über `addTaskComment`, also ohne @Erwähnungen auszuwerten.
 */
export function mirrorIssueComments(store: WorkspaceStore, ref: IssueRef, comments: readonly IssueComment[], removed: readonly number[] = []): number {
  const row = liveRow(store, ref);
  if (!row) return 0;
  let n = 0;
  store.transact("GitHub comments", (tx) => {
    for (const c of comments) {
      const author = clean(c.author, 60).replace(/\s/g, "") || "unknown";
      const body = clean(c.body, Math.min(COMMENT_MAX, 4000));
      if (!Number.isSafeInteger(c.id) || !body) continue;
      const id = githubCommentID(row.id, c.id);
      const existing = getRecord<CommentData>(store, COMMENT_TYPE, id) as Rec<CommentData> | undefined;
      if (existing) {
        if (existing.data.body !== body) { updateRecord<CommentData>(tx, COMMENT_TYPE, id, (d) => { d.body = body; d.editedAt = store.now(); }); n++; }
        continue;
      }
      if (store.blocks.has(id) || store.persistence?.tombstone(`block:${id}`)) continue;
      const data: CommentData = { v: 1, rowID: row.id, author: GITHUB_AUTHOR + author, body };
      putRecord(store, tx, COMMENT_TYPE, id, "", data, Number.isFinite(c.createdAt) ? fromMs(c.createdAt) : undefined);
      n++;
    }
    for (const gone of removed) {
      const id = githubCommentID(row.id, gone);
      if (getRecord<CommentData>(store, COMMENT_TYPE, id)) { removeRecord(tx, id); n++; }
    }
  }, { undoable: false });
  return n;
}
