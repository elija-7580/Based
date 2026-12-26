// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erinnerungen, während sich gerade nichts speichern lässt (Platte voll): nichts geht verloren, der Server läuft weiter.
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { MailMarks, type DueReminder } from "../src/mail/marks.js";
import { MailStore } from "../src/mail/store.js";

afterEach(() => { vi.useRealTimers(); });

it("fällige Erinnerungen und Nachfass-Vorschläge kommen nach, sobald wieder Platz ist", () => {
  vi.useFakeTimers();
  const db = openNodeDatabase(":memory:");
  new MailStore(db);
  const due: DueReminder[] = [];
  const marks = new MailMarks(db, Date.now, (d) => due.push(...d), () => ({ anywhere: false }));
  const at = Date.now() + 1000;
  marks.remind("a", "later", { at, kind: "later", anywhere: false });
  db.run("INSERT INTO mail_followups(account_id, thread_id, at) VALUES('a', 'asked', ?)", [at]);
  // Lesen und Löschen geht noch, das Eintragen nicht mehr: so scheitert es mitten in der Runde.
  db.exec("CREATE TRIGGER full BEFORE INSERT ON mail_reminders BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  marks.start();
  vi.advanceTimersByTime(61_000);
  expect(due).toEqual([]);
  db.exec("DROP TRIGGER full");
  vi.advanceTimersByTime(61_000);
  expect(due.map((d) => [d.threadId, d.kind]).sort()).toEqual([["asked", "follow-up"], ["later", "later"]]);
  marks.stop();
  db.close();
});
