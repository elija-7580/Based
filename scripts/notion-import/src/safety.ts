// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wohin der Test-Import schreiben darf. Der echte Workspace liegt im WebKit-Speicher der Mac-App, neben ihr eine
// Server-Datei in „Application Support“, dazu vielleicht ein Sync-Ordner irgendwo. Der Import öffnet nur Dateien, die er
// im Ausgabeordner selbst angelegt hat; diese Prüfung sorgt dafür, dass der Ausgabeordner nie einer dieser Orte ist.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";

/** Der Ordner taugt nicht als Ziel. Die Meldung sagt, warum. */
export class RefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefusedError";
  }
}

export const MARKER = "notion-test-import.json";
const FORMAT = "based-notion-test-import";

export interface Marker {
  format: typeof FORMAT;
  version: 1;
  createdAt: string;
  /** Export-Dateien dieses Laufs (Pfad und Größe): das Fortsetzen braucht dieselben. */
  zips: { path: string; size: number }[];
  /** Lauf ohne Token: die Beschreibung der Datenbanken, mit der er begann. Fehlt beim Import über die API. */
  describe?: { path: string; size: number; sha256: string };
}
export const newMarker = (zips: Marker["zips"], describe?: Marker["describe"]): Marker =>
  ({ format: FORMAT, version: 1, createdAt: new Date().toISOString(), zips, ...(describe ? { describe } : {}) });

export interface SafetyContext { home?: string; env?: Record<string, string | undefined> }

/** Pfad mit aufgelösten Links, auch wenn der letzte Teil noch nicht existiert. */
export function realTarget(path: string): string {
  let at = resolve(path);
  const rest: string[] = [];
  for (;;) {
    try { return join(realpathSync.native(at), ...rest); } catch (e) {
      // Ein Link ins Leere: dort würde beim Anlegen etwas anderes entstehen als geprüft.
      if (isLink(at)) throw new RefusedError(`${at} is a broken link.`);
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    rest.unshift(basename(at));
    at = dirname(at);
  }
}
const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

// macOS unterscheidet in Pfaden nicht nach Groß/Klein und kennt zwei Unicode-Formen desselben Namens.
const fold = (p: string) => p.normalize("NFC").toLowerCase();
const inside = (path: string, root: string) => { const a = fold(path), b = fold(root); return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep); };

/** Orte, an denen Based (oder ein Cloud-Dienst) echte Daten hält. */
export function realDataRoots({ home = homedir(), env = process.env }: SafetyContext = {}): string[] {
  const roots = [
    // Mac: WebKit-Speicher der App, Server-Datei, Einstellungen, iCloud und andere Cloud-Ordner – der ganze Ordner.
    join(home, "Library"),
    // Linux: die App legt ihre Daten nach XDG ab.
    ...["next", "beta", "preview"].flatMap((n) => [join(env.XDG_DATA_HOME ?? join(home, ".local/share"), "com.friedrich-ulrich.based." + n), join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "com.friedrich-ulrich.based." + n)]),
  ];
  if (env.BASED_DB) roots.push(dirname(resolve(env.BASED_DB)));
  return roots.flatMap((r) => { try { return [r, realTarget(r)]; } catch { return [r]; } });
}

const SEGMENT = /^(snapshot-)?\d{12}\.jsonl$/;
const list = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };
const subfolders = (dir: string): string[] => { try { return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };

/** Sieht dieser Ordner nach echten Based-Daten aus? Nennt den Fund. */
function basedData(dir: string): string | undefined {
  const names = list(dir);
  if (names.includes(MARKER)) return undefined;
  return names.find((n) => /^(based|local-server)(\.[\w-]+)?\.sqlite$/i.test(n))
    // Sync-Ordner (packages/sync/src/folder.ts): devices/<Gerät>/000000000001.jsonl
    ?? names.find((n) => SEGMENT.test(n))
    ?? names.find((n) => n === "devices" && subfolders(join(dir, n)).some((d) => list(join(dir, n, d)).some((x) => SEGMENT.test(x) || x === "cursor.json")));
}

/**
 * Prüft den Ausgabeordner und gibt seinen echten Pfad zurück. Wirft `RefusedError`, wenn er in echten Based-Daten, in
 * einem Git-Arbeitsordner (das Repo ist öffentlich) oder in fremdem Inhalt läge. `resume`: nur ein Ordner, den dieser
 * Import selbst angelegt hat.
 */
export function checkOutput(out: string, resume: boolean, ctx: SafetyContext = {}): { dir: string; marker: Marker | undefined } {
  const dir = realTarget(out);
  if (dir === dirname(dir) || fold(dir) === fold(realTarget(ctx.home ?? homedir()))) throw new RefusedError(`${dir} can't be the output folder.`);
  for (const root of realDataRoots(ctx)) {
    if (inside(dir, root)) throw new RefusedError(`${dir} is inside ${root}, where apps keep real data. Choose a new folder elsewhere, for example in your home folder.`);
  }
  for (let at = dir; ; at = dirname(at)) {
    const found = basedData(at);
    if (found !== undefined) throw new RefusedError(`${at} looks like real Based data (${found}). Choose a new folder elsewhere.`);
    if (existsSync(join(at, ".git"))) throw new RefusedError(`${dir} is inside the Git folder ${at}. Private data must not end up in a repository.`);
    if (at === dirname(at)) break;
  }
  let names: string[] = [];
  if (existsSync(dir)) {
    if (!lstatSync(dir).isDirectory()) throw new RefusedError(`${dir} is not a folder.`);
    names = readdirSync(dir).filter((n) => n !== ".DS_Store");
  }
  if (!resume) {
    if (names.length > 0) throw new RefusedError(`${dir} is not empty. Use a new folder, or --resume to continue an interrupted test import.`);
    return { dir, marker: undefined };
  }
  return { dir, marker: readMarker(dir) };
}

export function readMarker(dir: string): Marker {
  let m: Partial<Marker> | undefined;
  try { m = JSON.parse(readFileSync(join(dir, MARKER), "utf8")) as Partial<Marker>; } catch { /* unten */ }
  if (m?.format !== FORMAT || m.version !== 1 || !Array.isArray(m.zips)) throw new RefusedError(`${dir} holds no test import (no readable ${MARKER}).`);
  return m as Marker;
}
