// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { desktopCodingArgs } from "../sidecar/coding-root.mjs";

function temporaryHome(t) {
  const home = mkdtempSync(join(tmpdir(), "based-desktop-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test("a fresh desktop gets a private project folder and keeps its files on restart", t => {
  const home = temporaryHome(t);
  const projects = join(home, "Based Projects");
  assert.deepEqual(desktopCodingArgs(home, {}), ["--coding-root", projects]);
  assert.equal(lstatSync(projects).mode & 0o777, 0o700);
  writeFileSync(join(projects, "draft.md"), "work");
  assert.deepEqual(desktopCodingArgs(home, {}), ["--coding-root", projects]);
  assert.equal(readFileSync(join(projects, "draft.md"), "utf8"), "work");
});

test("configured desktop paths take precedence without adding a default", t => {
  const home = temporaryHome(t);
  const custom = join(home, "My projects");
  assert.deepEqual(desktopCodingArgs(home, { BASED_CODING_ROOT: custom }), ["--coding-root", custom]);
  assert.deepEqual(desktopCodingArgs(home, { BASED_CODING_ROOTS: custom }), []);
  assert.deepEqual(readdirSync(home), []);
});

test("a link to home and a file at the spare name cannot expose home or overwrite data", t => {
  const home = temporaryHome(t);
  const projects = join(home, "Based Projects");
  const spare = join(home, "Based Projects (Local)");
  symlinkSync(home, projects, "dir");
  writeFileSync(spare, "keep");
  assert.deepEqual(desktopCodingArgs(home, {}), []);
  assert.ok(lstatSync(projects).isSymbolicLink());
  assert.equal(readFileSync(spare, "utf8"), "keep");
});

test("a shared folder keeps its permissions and Based uses its own private folder", t => {
  const home = temporaryHome(t);
  const projects = join(home, "Based Projects");
  const spare = join(home, "Based Projects (Local)");
  mkdirSync(projects);
  chmodSync(projects, 0o755);
  assert.deepEqual(desktopCodingArgs(home, {}), ["--coding-root", spare]);
  assert.equal(lstatSync(spare).mode & 0o777, 0o700);
  assert.equal(lstatSync(projects).mode & 0o777, 0o755);
});
