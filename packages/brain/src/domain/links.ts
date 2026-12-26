// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbindungen von Hand (Codex-Review 13.12.2026, F20/R6): Bisher zeigte „Connected“ nur Kanten, die schon in den
// Records stehen (Projekt am Lauf, Relation einer Zeile, Erwähnung). Wer eine Datei mit einer Aufgabe, einen Call mit
// einem Projekt oder eine Person mit einem Lauf verbinden wollte, hatte keinen Weg. Hier entsteht er für jede Art:
// eine Verbindung ist ein eigener Record `objectLink` unter „w“ (`props.link`: `v`, `a`, `b` je `{ type, id }`,
// optional `label`). Sie gilt in beide Richtungen; die Kennung kommt aus den beiden Kennungen in fester Reihenfolge
// (`derivedID`), darum entsteht dieselbe Verbindung nur einmal, egal von welcher Seite und auf welchem Gerät.
// Datenformat: neue Record-Art, nur additiv – ältere Apps lassen sie unangetastet (ADR 0002), nichts wird umgeschrieben.
import { notionUUID, derivedID, type WorkspaceStore } from "@based/core";
import { listRecords, putRecord, removeRecord, MAIN_AGENT_ID } from "../agents/records.js";
import type { ObjectRef, ObjectType } from "./relations.js";
import { objectRefOf } from "./relations.js";

export const OBJECT_LINK_TYPE = "objectLink";

export interface ObjectLinkData {
  v: 1;
  a: ObjectRef;
  b: ObjectRef;
  /** Wie die Verbindung heißt; fehlt = „Linked“. */
  label?: string;
  /** Stable evidence id for a task created from a transcript. */
  evidenceID?: string;
  /** Fingerprint of the complete source segment, without copying private transcript text. */
  sourceSegmentID?: string;
  [key: string]: unknown;
}

/** Arten, die man von Hand verbinden kann (alles mit eigener Heimat in der App). */
export const LINKABLE: readonly ObjectType[] = ["notion", "mail", "page", "row", "task", "project", "agent", "squad", "run", "routine", "plan", "person", "company", "file", "folder", "call"];

export const objectLinkID = (x: string, y: string) => derivedID(OBJECT_LINK_TYPE, x < y ? `${x}|${y}` : `${y}|${x}`);

const validRef = (v: unknown): v is ObjectRef => !!v && typeof v === "object" && typeof (v as ObjectRef).type === "string" && typeof (v as ObjectRef).id === "string";

/** Alle Verbindungen (gültig geformt), für den Index. */
export function objectLinks(store: WorkspaceStore): Array<{ id: string; data: ObjectLinkData }> {
  return listRecords<ObjectLinkData>(store, OBJECT_LINK_TYPE).filter((r) => validRef(r.data.a) && validRef(r.data.b)).map((r) => ({ id: r.id, data: r.data }));
}

export type LinkError = "same" | "missing" | "not-linkable";

/**
 * Zwei Dinge verbinden. Die Art wird aus dem Store bestimmt (nicht vom Aufrufer geglaubt), damit eine Verbindung
 * immer auf das zeigt, was das Ding wirklich ist. Gibt es sie schon, ändert sich nichts.
 */
export function linkObjects(store: WorkspaceStore, fromID: string, toID: string, label?: string, evidenceID?: string, sourceSegmentID?: string): { id: string; existed: boolean } | { error: LinkError } {
  if (fromID === toID) return { error: "same" };
  const a = refFor(store, fromID), b = refFor(store, toID);
  if (!a || !b) return { error: "missing" };
  if (!LINKABLE.includes(a.type) || !LINKABLE.includes(b.type)) return { error: "not-linkable" };
  const id = objectLinkID(a.id, b.id);
  const cur = store.blocks.get(id);
  if (cur?.type === OBJECT_LINK_TYPE) return { id, existed: true };
  const data: ObjectLinkData = { v: 1, a, b, ...(evidenceID ? { evidenceID } : {}), ...(sourceSegmentID ? { sourceSegmentID } : {}), ...(label?.trim() ? { label: label.trim() } : {}) };
  store.transact("Link", (tx) => putRecord(store, tx, OBJECT_LINK_TYPE, id, "", data));
  return { id, existed: false };
}

/** Verbindung lösen (Rückgängig über den Store wie jede Änderung). */
export function unlinkObjects(store: WorkspaceStore, fromID: string, toID: string): boolean {
  const id = objectLinkID(fromID, toID);
  const b = store.blocks.get(id);
  if (!b || b.type !== OBJECT_LINK_TYPE) return false;
  store.transact("Unlink", (tx) => removeRecord(tx, id));
  return true;
}

// Keep a bounded set of one-use tokens for the Undo buttons in open panels. A renderer
// must not be able to pick arbitrary operations in the workspace's undo history.
const unlinkSteps = new WeakMap<WorkspaceStore, Map<string, number>>();

export function unlinkWithUndo(store: WorkspaceStore, fromID: string, toID: string): string | undefined {
  const before = store.lastUndoStep;
  if (store.isReadOnly || !unlinkObjects(store, fromID, toID)) return;
  const step = store.lastUndoStep;
  if (step === undefined || step === before) return;
  const steps = unlinkSteps.get(store) ?? new Map<string, number>();
  const token = globalThis.crypto.randomUUID();
  steps.set(token, step);
  if (steps.size > 32) steps.delete(steps.keys().next().value!);
  unlinkSteps.set(store, steps);
  return token;
}

/** Restore the exact record (link direction, label and evidence) without reverting later edits. */
export function undoUnlink(store: WorkspaceStore, token: string): boolean {
  const steps = unlinkSteps.get(store);
  const step = steps?.get(token);
  if (store.isReadOnly || !steps || step === undefined) return false;
  steps.delete(token);
  return store.undoStep(step).applied > 0;
}

function refFor(store: WorkspaceStore, id: string): ObjectRef | undefined {
  // An unverified ID must never grant a link to an account on the mail server.
  if (id.startsWith("mail:")) return;
  if (id.startsWith("notion:")) {
    const uuid = notionUUID(id.slice(7));
    return uuid && id === "notion:" + uuid ? { type: "notion", id } : undefined;
  }
  if (id === MAIN_AGENT_ID) return { type: "agent", id };
  return objectRefOf(store, id);
}
