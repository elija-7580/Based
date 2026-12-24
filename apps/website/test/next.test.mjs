// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Draft of the new home page (src/next): files it points to exist, nothing is loaded from elsewhere,
// the consent sentence matches the waitlist service, and the copy keeps to the writing rules.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NEXT = join(ROOT, "src", "next");
const html = readFileSync(join(NEXT, "index.html"), "utf8");
const css = readFileSync(join(NEXT, "site.css"), "utf8");
const js = readFileSync(join(NEXT, "site.js"), "utf8");

test("next: every app picture exists in light and dark", () => {
  const names = new Set([...html.matchAll(/data-shot="([a-z]+)"/g)].map((m) => m[1]).concat("home"));
  for (const n of names) for (const t of ["light", "dark"]) assert.ok(existsSync(join(NEXT, "shots", `${n}-${t}.webp`)), `${n}-${t}`);
  for (const m of html.matchAll(/(?:src|srcset|href)="((?!https?:|\/|#)[^"]+)"/g)) assert.ok(existsSync(join(NEXT, m[1])), m[1]);
});

test("next: nothing is loaded from another host", () => {
  assert.doesNotMatch(html, /<(?:script|link|img|source)[^>]+(?:src|srcset|href)="https?:/);
  assert.doesNotMatch(css, /url\(|@import/);
  assert.doesNotMatch(js, /fetch\("https?:/);
});

test("next: consent sentence is the one the waitlist stores", () => {
  const consent = /const CONSENT = "basednotes\.app [\d-]+: ([^"]+)"/.exec(readFileSync(join(ROOT, "server", "waitlist.mjs"), "utf8"))[1];
  const forms = html.split("data-waitlist").slice(1);
  assert.equal(forms.length, 2);
  for (const f of forms) assert.ok(f.includes(consent), "consent text next to each form");
});

test("next: copy keeps to the writing rules and one blue", () => {
  const text = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(text, /—|–|seamless|powerful|unlock|empower|revolution|supercharge/i);
  assert.equal((html.match(/class="btn primary"/g) || []).length, 2, "blue only on Join the beta; Allow turns blue for the next open row");
});
