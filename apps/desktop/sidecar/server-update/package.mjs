// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das Server-Paket aus der CI (ci/server-package.mjs, .github/workflows/server-package.yml): eine signierte Beschreibung
// und zwei Archive, Quelle und Web-App. Was nicht zur Signatur passt, wird nicht benutzt. Die Beschreibung nennt alle
// Vorfahren ihres Stands: So ist ohne Repo klar, ob ein Server älter ist.
import { createHash } from "node:crypto";
import { UpdateProblem } from "./config.mjs";
import { verifyMinisign } from "./minisign.mjs";

/** Wie `plugins.updater.pubkey` in tauri.conf.json (Test vergleicht beide). */
export const PUBLIC_KEY = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDYxQTU3NkVBOTUxMDRBQjgKUldTNFNoQ1Y2bmFsWVNuWTNTY3J0RWdjMUhVSUJRQ3JvNHZScFZnMW5PZG9NRkRBdTNlZGRSbFMK";
export const RELEASE = "https://github.com/elija-7580/Based/releases/download/server-latest";
const COMMIT = /^[a-f0-9]{40}$/;
const MANIFEST_BYTES = 8_000_000;
const ARCHIVE_BYTES = 200_000_000;
const MANIFEST_MS = 30_000;
const ARCHIVE_MS = 10 * 60_000;

const invalid = () => new UpdateProblem("package-invalid");

/** Lädt höchstens `max` Byte; `undefined` bei 404. */
async function load(name, max, ms, fetcher) {
  let r;
  try {
    r = await fetcher(`${RELEASE}/${name}`, { signal: AbortSignal.timeout(ms), cache: "no-store" });
  } catch {
    throw new UpdateProblem("package-unreachable");
  }
  if (r.status === 404) return undefined;
  if (!r.ok || !r.body) throw new UpdateProblem("package-unreachable");
  const parts = [];
  let size = 0;
  try {
    for await (const part of r.body) {
      size += part.length;
      if (size > max) throw invalid();
      parts.push(part);
    }
  } catch (e) {
    throw e instanceof UpdateProblem ? e : new UpdateProblem("package-unreachable");
  }
  return Buffer.concat(parts);
}

function archive(value, kind, commit) {
  const ok = value && value.name === `${kind}-${commit}.tar.gz` && /^[a-f0-9]{64}$/.test(value.sha256)
    && Number.isSafeInteger(value.size) && value.size > 0 && value.size <= ARCHIVE_BYTES;
  if (!ok) throw invalid();
  return { name: value.name, sha256: value.sha256, size: value.size };
}

function commits(text, commit) {
  const dates = new Map();
  for (const entry of String(text).split(",")) {
    const m = /^([a-f0-9]{40}) (\d{1,12})$/.exec(entry);
    if (!m) throw invalid();
    dates.set(m[1], Number(m[2]));
  }
  if (dates.keys().next().value !== commit) throw invalid();
  return dates;
}

/** Erst die Signatur, dann der Inhalt. */
export function openManifest(text, key = PUBLIC_KEY) {
  let m;
  try {
    const { manifest, signature } = JSON.parse(text);
    if (typeof manifest !== "string" || !verifyMinisign(Buffer.from(manifest), signature, key)) throw invalid();
    m = JSON.parse(manifest);
  } catch {
    throw invalid();
  }
  if (m?.kind !== "based-server-update" || m.schema !== 1 || !COMMIT.test(m.commit) || !Number.isSafeInteger(m.protocol)) throw invalid();
  return { commit: m.commit, protocol: m.protocol, source: archive(m.source, "source", m.commit), web: archive(m.web, "web", m.commit), dates: commits(m.history, m.commit) };
}

/** `undefined`: es gibt noch kein Paket. */
export async function fetchManifest({ key = PUBLIC_KEY, fetch: fetcher = fetch } = {}) {
  const body = await load("server-update.json", MANIFEST_BYTES, MANIFEST_MS, fetcher);
  return body && openManifest(body.toString("utf8"), key);
}

/** Archiv im Speicher, nur mit richtiger Größe und Prüfsumme. */
export async function fetchArchive(part, { fetch: fetcher = fetch } = {}) {
  const body = await load(part.name, part.size, ARCHIVE_MS, fetcher);
  if (!body) throw new UpdateProblem("package-unreachable");
  if (body.length !== part.size || createHash("sha256").update(body).digest("hex") !== part.sha256) throw invalid();
  return body;
}

/** Wie steht ein Stand zum angebotenen? „unknown“: neuer als das Paket, ein eigener Bau oder nicht lesbar. */
export function relation(manifest, commit) {
  if (commit === manifest.commit) return "current";
  return manifest.dates.has(commit) ? "older" : "unknown";
}

/** Wie steht die App zum laufenden Server? Nach der Reihenfolge der Commits auf main, neuester zuerst. */
export function compareApp(manifest, app, server) {
  if (app === server && app) return "same";
  const order = [...manifest.dates.keys()], a = order.indexOf(app), s = order.indexOf(server);
  if (a < 0 || s < 0) return "unknown";
  return a < s ? "newer" : "older";
}
