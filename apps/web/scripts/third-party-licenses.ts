// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Lizenztexte der Pakete, die mit Based ausgeliefert werden (Web-App und mitgelieferter Server): MIT, BSD und Apache
// verlangen, dass Copyright und Lizenztext beim Programm liegen. Der Build schreibt sie nach third-party-licenses.txt,
// gelesen aus den installierten Paketen – die Liste kann also nicht veralten. Settings → About zeigt sie.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

interface Manifest {
  name?: string;
  version?: string;
  license?: string | { type?: string };
  licenses?: { type?: string }[];
  author?: string | { name?: string };
  homepage?: string;
  repository?: string | { url?: string };
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

export interface PackageLicense {
  name: string;
  version: string;
  license: string;
  source: string;
  text: string;
  /** Falsch: weder Lizenzdatei im Paket noch ein üblicher Text dazu – dann fehlt etwas (der Test wird rot). */
  complete: boolean;
}

const licenseText = (file: string) => readFileSync(fileURLToPath(new URL(`licenses/${file}`, import.meta.url)), "utf8").trim();
const MIT = licenseText("MIT.txt");
const ISC = `Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`;
/** Rund zehn Pakete nennen ihre Lizenz nur beim Namen. Dann steht hier der übliche Text dazu. */
const STANDARD: Record<string, string> = { MIT, ISC, "Apache-2.0": licenseText("Apache-2.0.txt") };

const apps = ["../../web", "../../server"].map((p) => fileURLToPath(new URL(p, import.meta.url)));
const read = (dir: string) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;

/** Ordner eines Pakets, wie Node ihn von `from` aus findet. Optionale Pakete anderer Plattformen fehlen: undefined. */
function locate(from: string, name: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    if (dirname(dir) === dir) return undefined;
  }
}

function describe(dir: string, m: Manifest): PackageLicense {
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)([.-].*)?$/i.test(f) && !/\.(js|ts|json)$/i.test(f)).sort();
  const author = typeof m.author === "string" ? m.author : m.author?.name;
  const repo = typeof m.repository === "string" ? m.repository : m.repository?.url;
  const license = typeof m.license === "string" ? m.license : m.license?.type ?? m.licenses?.map((l) => l.type).join(" OR ");
  const standard = files.some((f) => !/^notice/i.test(f)) ? undefined : STANDARD[license ?? ""];
  const own = files.map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n");
  return {
    name: m.name ?? dir,
    version: m.version ?? "",
    license: license || "see source",
    source: (m.homepage ?? repo ?? "").replace(/^git\+/, ""),
    text: [standard && `Copyright ${author ?? `the ${m.name} authors`}`, standard, own].filter(Boolean).join("\n\n"),
    complete: !!standard || files.some((f) => !/^notice/i.test(f)),
  };
}

/** Übernommene Zeichnungen ohne Paket: Logos der KI-Anbieter und einiger Dienste (src/connections/logoMarks.ts). */
const DRAWN: PackageLicense[] = [{ name: "@lobehub/icons-static-svg", version: "1.107.0", license: "MIT", source: "https://github.com/lobehub/lobe-icons", text: "Copyright (c) 2023 LobeHub\n\n" + MIT, complete: true },
  { name: "@thesvg/icons", version: "4.1.11", license: "MIT", source: "https://github.com/glincker/thesvg", text: "Copyright (c) 2025 thesvg.org\n\n" + MIT, complete: true }];

/** Alle fremden Pakete, die von `roots` aus zur Laufzeit gebraucht werden, sortiert nach Name und Version. */
export function collectLicenses(roots: string[] = apps): PackageLicense[] {
  const seen = new Set<string>();
  const found = new Map<string, PackageLicense>(DRAWN.map((d) => [d.name, d]));
  const queue = roots.map((r) => realpathSync(r));
  for (let dir = queue.pop(); dir; dir = queue.pop()) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const m = read(dir);
    // Eigene Pakete (@based/*) stehen unter der Lizenz von Based selbst; nur ihre Abhängigkeiten zählen.
    if (m.name && !m.name.startsWith("@based/")) {
      const entry = describe(dir, m);
      found.set(`${entry.name}@${entry.version}`, entry);
    }
    for (const name of Object.keys({ ...m.dependencies, ...m.optionalDependencies })) {
      const next = locate(dir, name);
      if (next) queue.push(next);
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** Rust-Pakete der Mac-App, fertig im Repo: die Web-App baut ohne Rust. Neu erzeugen mit ci/rust-licenses.mjs. */
export const rustLicenses = (): string => licenseText("rust.txt");

export function renderLicenses(list: PackageLicense[]): string {
  const line = "-".repeat(72);
  const head = "Based includes the following open source packages. The packages of the Mac app that are written in Rust are at the end. The Mac app also contains Node.js and whisper.cpp; "
    + "their licenses are inside the app, in Contents/Resources/node and Contents/Resources/whisper. "
    + "The server image also contains ffmpeg from Debian; its license is in /usr/share/doc/ffmpeg.\n";
  return [head, ...list.map((p) => [line, `${p.name} ${p.version}`, `License: ${p.license}`, ...(p.source ? [p.source] : []), "", p.text].join("\n").trimEnd())].join("\n\n") + "\n";
}

export function thirdPartyLicenses(): Plugin {
  return {
    name: "based-third-party-licenses",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "third-party-licenses.txt", source: `${renderLicenses(collectLicenses())}\n${"=".repeat(72)}\n${rustLicenses()}\n` });
    },
  };
}
