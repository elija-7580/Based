// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Den eigenen Server aus der Mac-App aktualisieren (docs/server-update.md). Aufruf nur über `desktop` mit BASED_ACTION:
//   server-update-check    was läuft auf dem Server, was gibt es Neues
//   server-update-status   nur der Server (Fortschritt)
//   server-update-start    genau den bestätigten Wechsel BASED_UPDATE_FROM → BASED_UPDATE_COMMIT beginnen
// Weder Server noch Kommandozeile, MCP oder Agentenwerkzeuge führen hierher.
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { readTarget, UpdateProblem } from "./config.mjs";
import { compareApp, fetchArchive, fetchManifest, relation } from "./package.mjs";
import { runJob } from "./remote.mjs";
import { isSending, whileAppRuns } from "./sending.mjs";

const COMMIT = /^[a-f0-9]{40}$/;
const NONE = "-";
const PACKAGES = { "package-invalid": "invalid", "package-unreachable": "unreachable" };

async function serverState(target, io) {
  const { state } = await runJob(target, ["state", target.dir, NONE, NONE, NONE, NONE], [], io.env);
  if (!state) throw new UpdateProblem("failed");
  const { last, ...rest } = state;
  return last ? { ...rest, last } : rest;
}

async function check(target, env, io) {
  // Die stille Suche nennt den Stand, den sie zuletzt sah: Gibt es nichts Neues, braucht es keine Verbindung (und keine
  // Nachfrage eines Schlüsselbunds).
  if (env.BASED_UPDATE_KNOWN !== undefined) {
    const found = await fetchManifest(io).catch(() => undefined);
    if (!found || found.commit === env.BASED_UPDATE_KNOWN) return { unchanged: true };
  }
  const [server, pack] = await Promise.all([
    serverState(target, io),
    fetchManifest(io).then((manifest) => ({ manifest, packages: manifest ? "ok" : "none" }), (e) => ({ packages: PACKAGES[e.code] ?? "unreachable" })),
  ]);
  const { manifest, packages } = pack;
  if (!manifest) return { server, packages };
  const date = manifest.dates.get(server.commit);
  return {
    server: date === undefined ? server : { ...server, date }, packages,
    offer: { commit: manifest.commit, date: manifest.dates.get(manifest.commit), protocol: manifest.protocol },
    relation: relation(manifest, server.commit),
    app: compareApp(manifest, env.BASED_UPDATE_APP ?? "", server.commit),
  };
}

async function start(target, env, io, signal) {
  const to = env.BASED_UPDATE_COMMIT ?? "", from = env.BASED_UPDATE_FROM ?? "";
  if (!COMMIT.test(to) || !COMMIT.test(from)) throw new UpdateProblem("changed");
  const load = io.fetch ?? fetch;
  const online = { ...io, fetch: (url, init) => load(url, { ...init, signal: AbortSignal.any([init.signal, signal]) }) };
  const manifest = await fetchManifest(online);
  if (!manifest) throw new UpdateProblem("package-unreachable");
  // Bestätigt wurde ein bestimmter Wechsel. Gibt es inzwischen etwas anderes, fragt die App noch einmal.
  if (manifest.commit !== to || relation(manifest, from) !== "older") throw new UpdateProblem("changed");
  const [source, web] = await Promise.all([fetchArchive(manifest.source, online), fetchArchive(manifest.web, online)]);
  if (signal.aborted) throw new UpdateProblem("unreachable");
  const { started } = await runJob(target, ["start", target.dir, to, from, manifest.source.sha256, manifest.web.sha256], [["source.tar.gz", source], ["web.tar.gz", web]], io.env, signal);
  if (!started) throw new UpdateProblem("failed");
  return { started: true };
}

/** Ergebnis für die Oberfläche: nie eine Adresse, nie eine Meldung von ssh, nur feste Kürzel. */
export async function serverUpdate(action, env = process.env, io = {}) {
  const code = (e) => (e instanceof UpdateProblem ? e.code : "failed");
  const home = io.home ?? homedir();
  let target;
  try {
    target = readTarget(home);
  } catch (e) {
    return { ok: true, configured: true, problem: code(e) };
  }
  if (!target) return { ok: true, configured: false };
  if (action === "server-update-start") return whileAppRuns((signal) => start(target, env, io, signal), { ...io, home }).then((r) => ({ ok: true, ...r }), (e) => ({ ok: false, problem: code(e) }));
  // Erkennt ein anderes Ziel wieder, ohne die Adresse zu nennen.
  const id = createHash("sha256").update(`${target.host}\n${target.dir}`).digest("hex").slice(0, 16);
  // Vor der Frage an den Server: Endet die Übertragung dazwischen, zeigt dessen Antwort schon das laufende Update.
  const common = { ok: true, configured: true, target: id, ...(isSending(home) ? { sending: true } : {}) };
  const read = action === "server-update-status" ? serverState(target, io).then((server) => ({ server })) : check(target, env, io);
  return read.then((r) => ({ ...common, ...r }), (e) => ({ ...common, problem: code(e) }));
}
