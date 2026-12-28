// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { diskFull, plainError } from "./diskFull.js";

it.each([
  [new DOMException("Failed to execute 'write' on 'FileSystemSyncAccessHandle': No space available for this operation", "InvalidStateError"), "full"],
  [new DOMException("The current transaction exceeded its quota limitations.", "QuotaExceededError"), "full"],
  [new Error("write: SQLITE_FULL: sqlite3 result code 13: database or disk is full"), "full"],
  [new Error("write: SQLITE_IOERR: sqlite3 result code 10: disk I/O error"), "maybe"],
  [new Error("Asset checksum mismatch"), undefined],
])("%s → %s", (e, kind) => {
  expect(diskFull(e)).toBe(kind);
  if (kind) expect(plainError(e)).toMatch(/disk (is|may be) full\. Free up some space/);
  else expect(plainError(e)).toBe((e as Error).message);
});
