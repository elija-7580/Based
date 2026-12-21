// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export const token = () => randomBytes(32).toString("base64url");
export const digest = text => createHash("sha256").update(text).digest("hex");
export function check(ok) { if (!ok) throw new Error("Private action unavailable."); }

// One owner per companion. No passwords, session keys, request payloads or vault results on disk.
export function openState(directory, now = Date.now) {
  if (directory) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const meta = lstatSync(directory);
    check(meta.isDirectory() && meta.uid === process.getuid() && !(meta.mode & 0o077));
  }
  const db = new DatabaseSync(directory ? join(directory,"private.sqlite") : ":memory:");
  db.exec(`
    PRAGMA busy_timeout=2000;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS pairing (slot INTEGER PRIMARY KEY CHECK(slot=1), hash TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS owner (slot INTEGER PRIMARY KEY CHECK(slot=1), id TEXT, publicKey BLOB, counter INTEGER);
    CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY, at INTEGER, event TEXT, agent TEXT, scope TEXT, action TEXT, request TEXT);
    CREATE INDEX IF NOT EXISTS audit_time ON audit(at);
  `);
  const enrolled = () => db.prepare("SELECT id, publicKey, counter FROM owner WHERE slot=1").get();
  function audit(event, { agent, scope, action, id } = {}) {
    db.prepare("INSERT INTO audit(at,event,agent,scope,action,request) VALUES (?,?,?,?,?,?)")
      .run(now(), event, agent ?? null, scope ?? null, action ?? null, id ?? null);
    db.prepare("DELETE FROM audit WHERE at < ?").run(now() - 30 * 86400000);
  }
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try { fn(); db.exec("COMMIT"); }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  const canPair = hash => !!db.prepare("SELECT 1 FROM pairing WHERE hash=? AND expires>?").get(hash,now()) && !enrolled();
  return {
    audit, enrolled, canPair,
    recent: () => db.prepare("SELECT * FROM audit WHERE at>=? ORDER BY seq DESC LIMIT 100").all(now() - 30 * 86400000),
    pair(reset = false, deliver = () => {}) {
      const code = token();
      transaction(() => {
        if (reset) db.exec("DELETE FROM owner");
        check(!enrolled());
        db.prepare("INSERT OR REPLACE INTO pairing VALUES (1,?,?)").run(digest(code), now() + 600000);
        audit(reset ? "owner-reset" : "pairing-opened");
        deliver(code);
      });
      return code;
    },
    enroll(hash, credential) {
      transaction(() => {
        check(canPair(hash));
        db.prepare("INSERT INTO owner VALUES (1,?,?,?)").run(credential.id, credential.publicKey, credential.counter);
        db.exec("DELETE FROM pairing");
        audit("passkey-added");
      });
    },
    advance(credential, counter) {
      check(db.prepare("UPDATE owner SET counter=? WHERE id=? AND counter=?").run(counter,credential.id,credential.counter).changes === 1);
    },
    close: () => db.close(),
  };
}
