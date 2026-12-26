// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Den Test-Workspace ansehen: die Web-App aus diesem Repo, ausgeliefert von diesem Prozess, in einem eigenen
// Browser-Profil im Ausgabeordner. Die App bekommt eine Kopie (Archiv-Import); der Test-Workspace selbst bleibt, wie er
// ist. Der Browser erreicht nur diese eine Adresse: kein echter Workspace, kein Server, kein Notion.
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { SafetyContext } from "./safety.js";
import { openStore, openTestWorkspace, writeJSON, type TestWorkspace } from "./test-workspace.js";
import { viewArchive } from "./view-archive.js";

const WEB = fileURLToPath(new URL("../../../apps/web/", import.meta.url));
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };

export interface ViewOptions {
  out: string;
  pages: string[];
  /** Fertig gebaute Web-App (sonst wird sie nach `web/` im Ausgabeordner gebaut). */
  webDist?: string;
  /** Fenster offen lassen, bis es jemand schließt. */
  open?: boolean;
  theme?: "light" | "dark";
  width?: number;
  port?: number;
  log?: (line: string) => void;
  safety?: SafetyContext;
}
export interface Shot { page: string; title: string; file: string; height: number; cut: boolean }
export interface ViewResult { shots: Shot[]; missing: string[]; blocked: string[] }

/** Notion-ID mit oder ohne Striche, auch aus einem Notion-Link. */
export function pageID(raw: string): string {
  const hex = /([0-9a-f]{32})(?:[?#].*)?$/i.exec(raw.trim().replaceAll("-", ""))?.[1]?.toLowerCase();
  return hex === undefined ? raw.trim() : `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Statische Dateien nur an diesen Rechner. Ein eigener Server statt `vite preview`: nichts läuft weiter, wenn dieser Prozess endet. */
export function serve(dir: string, port: number): Promise<Server> {
  const server = createServer((req, res) => {
    let path: string;
    try { path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname); } catch { res.writeHead(400).end(); return; }
    const file = normalize(join(dir, path === "/" ? "index.html" : path));
    if ((req.method !== "GET" && req.method !== "HEAD") || !file.startsWith(normalize(dir + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size, "cache-control": "no-store" });
    if (req.method === "HEAD") res.end(); else createReadStream(file).pipe(res);
  });
  return new Promise((done, fail) => { server.once("error", fail); server.listen(port, "127.0.0.1", () => done(server)); });
}

async function webApp(ws: TestWorkspace, given: string | undefined, log: (l: string) => void): Promise<string> {
  if (given !== undefined) {
    if (!existsSync(join(given, "index.html"))) throw new Error(`No built web app in ${given}.`);
    return given;
  }
  const dir = join(ws.dir, "web"), stamp = join(dir, ".commit");
  const run = promisify(execFile);
  const commit = (await run("git", ["rev-parse", "HEAD"], { cwd: WEB })).stdout.trim();
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === commit) return dir;
  log("Building the web app (about a minute)…");
  // AI aus, Seitenbaum in der Seitenleiste an. Nicht nach apps/web/dist: dort liegt vielleicht ein Build der echten App.
  await run("pnpm", ["exec", "vite", "build", "--outDir", dir, "--emptyOutDir", "--logLevel", "error"], { cwd: WEB, env: { ...process.env, NODE_ENV: "production", BASED_PAGE_TREE_DEFAULT: "on" }, maxBuffer: 1 << 26 });
  writeFileSync(stamp, commit);
  return dir;
}

export async function view(o: ViewOptions): Promise<ViewResult> {
  const log = o.log ?? (() => undefined);
  const ws = openTestWorkspace(o.out, undefined, o.safety);
  let server: Server | undefined;
  let context: BrowserContext | undefined;
  try {
    if (!existsSync(ws.paths.db)) throw new Error("This test import has no workspace yet. Run the import first.");
    const wanted = [...new Set(o.pages.map(pageID))];
    const { store, close } = openStore(ws);
    let archive: ReturnType<typeof viewArchive>;
    const titles = new Map<string, string>();
    try {
      for (const id of wanted) {
        const b = store.blocks.get(id);
        if (!b || b.trashedAt !== undefined) continue;
        const t = b.text ?? store.databases.get(b.props?.databaseID ?? "")?.title ?? "";
        titles.set(id, typeof t === "string" ? t : t.map((r) => r.t ?? "").join(""));
      }
      archive = viewArchive(store, [...titles.keys()], ws.paths.assets, { allAssets: o.open === true });
    } finally { close(); }
    const missing = wanted.filter((id) => !titles.has(id));
    log(`Copy for the browser: ${archive.records} records, ${archive.assets} files${archive.partial ? ", content of the listed pages only (large workspace)" : ""}${archive.missing + archive.skippedAssets > 0 ? `, ${archive.missing} files missing, ${archive.skippedAssets} left out for size` : ""}.`);

    const dist = await webApp(ws, o.webDist, log);
    const port = o.port ?? 4317;
    server = await serve(dist, port);
    const origin = `http://127.0.0.1:${port}`;

    // Dasselbe Archiv ist im Profil schon importiert? Dann gleich öffnen.
    const profile = join(ws.dir, "browser"), stamp = join(profile, "based-import.json");
    const print = `${archive.print}:${port}`;
    const known = existsSync(stamp) && (JSON.parse(readFileSync(stamp, "utf8")) as { print?: string }).print === print;
    if (!known) rmSync(profile, { recursive: true, force: true });
    mkdirSync(profile, { recursive: true, mode: 0o700 });

    const width = o.width ?? 1280;
    context = await chromium.launchPersistentContext(profile, { headless: !o.open, viewport: o.open ? null : { width, height: 820 }, colorScheme: o.theme ?? "light", serviceWorkers: "block",
      args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });
    const blocked = new Set<string>();
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.origin === origin || u.protocol === "blob:" || u.protocol === "data:") return route.continue();
      blocked.add(u.origin);
      return route.abort();
    });
    await context.routeWebSocket(/.*/, (s) => { blocked.add(new URL(s.url()).origin); void s.close(); });
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(origin + "/");
    await page.locator('[data-testid="based-root"][data-ready]').waitFor({ timeout: 120_000 });
    if (!known) {
      const file = join(ws.dir, "view.based.zip");
      writeFileSync(file, archive.zip, { mode: 0o600 });
      try { await importArchive(page, file, log); } finally { rmSync(file, { force: true }); }
      writeJSON(stamp, { print });
    }

    const shots: Shot[] = [];
    if (titles.size > 0) mkdirSync(join(ws.dir, "screens"), { recursive: true, mode: 0o700 });
    for (const [id, title] of titles) {
      const file = join(ws.dir, "screens", `${id}${o.theme === "dark" ? "-dark" : ""}.png`);
      shots.push({ page: id, title, file, ...await capture(page, id, file, width, o.open === true) });
      log(`Screenshot ${shots.length} of ${titles.size}.`);
    }
    if (shots.length > 0) writeJSON(join(ws.dir, "screens", `index${o.theme === "dark" ? "-dark" : ""}.json`), shots);
    if (o.open) {
      log("The window stays open until you close it.");
      await new Promise<void>((done) => context!.once("close", () => done()));
    }
    return { shots, missing, blocked: [...blocked] };
  } finally {
    await context?.close().catch(() => undefined);
    server?.closeAllConnections();
    server?.close();
    ws.release();
  }
}

/** Wie ein Mensch: Einstellungen → General → Import…, Archiv wählen, auf die Zusammenfassung warten. */
async function importArchive(page: Page, file: string, log: (l: string) => void) {
  log("Importing the copy in the browser…");
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await dialog.getByLabel("Choose files to import").setInputFiles(file);
  const summary = dialog.getByTestId("import-summary");
  await summary.waitFor({ timeout: 20 * 60_000 });
  await dialog.getByRole("button", { name: "Done" }).click();
}

const MAX_HEIGHT = 16_000; // darüber bricht Chromium Bilder ab

/** Ganze Seite: die App scrollt innen, deshalb wächst das Fenster, bis nichts mehr zu scrollen ist. */
async function capture(page: Page, id: string, file: string, width: number, open: boolean): Promise<{ height: number; cut: boolean }> {
  if (!open) await page.setViewportSize({ width, height: 820 });
  await page.evaluate((h) => { location.hash = h; }, "page-" + encodeURIComponent(id));
  await settle(page);
  let height = 820, rest = 0;
  for (let i = 0; i < 6; i++) {
    rest = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll<HTMLElement>("main, main *, .panel, .panel *")]
      .filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight > 300).map((e) => e.scrollHeight - e.clientHeight)));
    if (open || rest <= 1 || height >= MAX_HEIGHT) break;
    height = Math.min(MAX_HEIGHT, height + rest);
    await page.setViewportSize({ width, height });
    await settle(page);
  }
  // Sonst zeigt das Bild die Schaltflächen, die unter dem Mauszeiger erscheinen.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(150);
  await page.screenshot({ path: file, animations: "disabled" });
  return { height, cut: rest > 1 };
}

/** Warten, bis sich das Bild nicht mehr ändert (Schriften, Bilder, nachgeladene Blöcke), höchstens zehn Sekunden. */
async function settle(page: Page) {
  let before = "";
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(250);
    const now = await page.evaluate(async () => {
      await document.fonts.ready;
      const loading = [...document.images].filter((x) => !x.complete).length;
      return `${location.hash} ${document.body.innerText.length} ${document.querySelectorAll("*").length} ${loading}`;
    });
    if (now === before && now.endsWith(" 0") && i >= 3) return;
    before = now;
  }
}
