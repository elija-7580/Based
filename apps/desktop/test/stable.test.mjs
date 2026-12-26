// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Based Notes“ (stabil): eigene App neben Based Next und der Beta, eigener Update-Kanal, immer signiert und notarisiert.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { shortNotes, topSection } from "../scripts/beta-notes.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const conf = JSON.parse(read("../src-tauri/tauri.conf.json"));
const beta = JSON.parse(read("../src-tauri/tauri.beta.conf.json"));
const stable = JSON.parse(read("../src-tauri/tauri.stable.conf.json"));

test("Overlay: eigener Name, eigene Bundle-ID, Updater nur auf stable-latest", () => {
  assert.equal(stable.productName, "Based Notes");
  // Nicht com.friedrich-ulrich.based: so heißt die alte Swift-App.
  assert.equal(new Set([conf.identifier, beta.identifier, stable.identifier, "com.friedrich-ulrich.based"]).size, 4);
  assert.equal(stable.identifier, "com.friedrich-ulrich.based.notes");
  assert.equal(stable.app.windows[0].title, "Based Notes");
  // Das Overlay ersetzt das Fenster-Array ganz: alles außer dem Titel muss gleich bleiben.
  assert.deepEqual({ ...stable.app.windows[0], title: conf.app.windows[0].title }, conf.app.windows[0]);
  assert.equal(stable.plugins.updater.pubkey, conf.plugins.updater.pubkey);
  assert.deepEqual(stable.plugins.updater.endpoints, ["https://github.com/elija-7580/Based/releases/download/stable-latest/latest.json"]);
});

test("Skript: Kanal stable, passende Namen, ohne Secrets kein Bau", () => {
  const script = read("../scripts/release-stable.sh");
  assert.match(script, new RegExp(`APP_NAME="${stable.productName}"`));
  assert.match(script, /BASED_CHANNEL=stable BASED_SIGN_NODE=1/);
  assert.match(script, /releases\/download\/stable-v\$V\/Based-Notes\.app\.tar\.gz/);
  assert.ok(script.indexOf("notarytool submit") < script.indexOf("stapler staple"));
  const run = spawnSync("bash", [fileURLToPath(new URL("../scripts/release-stable.sh", import.meta.url)), "build"], { encoding: "utf8", env: { PATH: process.env.PATH, V: "1.0.0", RUNNER_TEMP: "/nonexistent" } });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /Secret APPLE_CERTIFICATE fehlt/);
});

test("Notizen: oberster Abschnitt passt in den Update-Dialog (≤ 8 Zeilen, je ≤ 110 Zeichen)", () => {
  const notes = read("../../../docs/releases/RELEASE_NOTES.md"), top = topSection(notes);
  assert.ok(top.length >= 1 && top.length <= 8, `${top.length} lines`);
  for (const l of top) {
    assert.ok(l.length <= 110, `${l.length} chars: ${l}`);
    assert.match(l, /^- \S/, `one point per line, no wrapped lines: ${l}`);
  }
  assert.ok(shortNotes(notes).split("\n").length <= 3);
});
