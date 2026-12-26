// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { message } from "./run.js";
import { RefusedError } from "./safety.js";
import { view } from "./view.js";

const usage = `Look at a test import in the web app, in its own browser profile without network access.

  node scripts/notion-import/bin/view.mjs --out FOLDER PAGE_ID_OR_NOTION_LINK [...]
  node scripts/notion-import/bin/view.mjs --out FOLDER --pages ids.txt
  node scripts/notion-import/bin/view.mjs --out FOLDER --open

  --out FOLDER     Folder of the test import; screenshots go to FOLDER/screens
  --pages FILE     Page IDs or links, one per line (# starts a comment)
  --open           Show the browser window and leave it open
  --theme dark     Dark screenshots (default: light)
  --width 1280     Window width
  --port 4317      Local port
  --web-dist DIR   Use a web app that is already built`;

export async function main(argv: string[]): Promise<number> {
  try {
    const { values: v, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: "string" }, pages: { type: "string" }, open: { type: "boolean" }, theme: { type: "string" }, width: { type: "string" }, port: { type: "string" }, "web-dist": { type: "string" }, help: { type: "boolean", short: "h" } } });
    if (v.help) { console.log(usage); return 0; }
    const pages = [...positionals, ...(v.pages !== undefined ? readFileSync(v.pages, "utf8").split("\n").map((l) => l.replace(/(^|\s)#.*$/, "").trim()).filter((l) => l !== "") : [])];
    const number = (s: string | undefined, name: string) => { if (s === undefined) return undefined; const n = Number(s); if (!Number.isInteger(n) || n <= 0) throw new RefusedError(`--${name} must be a number.`); return n; };
    const width = number(v.width, "width"), port = number(v.port, "port");
    if (v.out === undefined || (pages.length === 0 && !v.open) || (v.theme !== undefined && v.theme !== "light" && v.theme !== "dark")) { console.error(usage); return 2; }
    process.umask(0o077);
    const r = await view({ out: v.out, pages, open: v.open === true, log: (l) => console.log(l), ...(v.theme ? { theme: v.theme as "light" | "dark" } : {}),
      ...(width !== undefined ? { width } : {}), ...(port !== undefined ? { port } : {}), ...(v["web-dist"] !== undefined ? { webDist: v["web-dist"] } : {}) });
    for (const s of r.shots) console.log(`${s.file}${s.cut ? " (page is longer than the picture)" : ""}`);
    if (r.missing.length > 0) console.error(`Not in the test import: ${r.missing.join(", ")}`);
    if (r.blocked.length > 0) console.log(`Blocked, as intended (no network in this profile): ${r.blocked.join(", ")}`);
    return r.missing.length > 0 ? 1 : 0;
  } catch (e) {
    console.error(`${e instanceof RefusedError ? "Refused" : "Failed"}: ${message(e)}`);
    return e instanceof RefusedError ? 2 : 1;
  }
}
