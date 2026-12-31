// Build and waitlist checks for basednotes.app (node --test, no dependencies).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// The artboard markup sits as a string in the page script (build.mjs, htmlString). For the checks below it is put
// back behind the page as readable markup, one <template> per artboard.
function readPage(file) {
  const tpls = [];
  const s = readFileSync(file, "utf8").replace(/\{template:("[^"]*"),html:("(?:[^"\\]|\\.)*"),mobile:/g, (_, id, html) => {
    tpls.push(`<template id=${id}>${JSON.parse(html)}</template>`);
    return `{template:${id},mobile:`;
  });
  return tpls.length ? s.replace("<script>window.__dcPages=", tpls.join("\n") + "\n<script>window.__dcPages=") : s;
}

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test("build: every page exists, nothing points back to the design canvas or to Google", () => {
  const out = mkdtempSync(join(tmpdir(), "based-site-"));
  execFileSync(process.execPath, [join(ROOT, "scripts", "build.mjs")], { env: { ...process.env, WEBSITE_OUT: out, NO_PRERENDER: "1" }, stdio: "pipe" });
  for (const p of ["index.html", "workspace/index.html", "agents/index.html", "leaving-notion/index.html", "roadmap/index.html",
    "manifesto/index.html", "imprint/index.html", "privacy/index.html", "sitemap.xml", "robots.txt", "404.html"]) {
    assert.ok(statSync(join(out, p)).size > 0, p);
  }
  for (const f of walk(out).filter((x) => /\.(html|css|js)$/.test(x))) {
    const s = readPage(f);
    assert.ok(!s.includes("/_blob/"), `${f}: canvas asset left`);
    assert.ok(!s.includes(".dc.html"), `${f}: canvas link left`);
    assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(s), `${f}: Google Fonts left`);
    assert.ok(!s.includes("[LINK]"), `${f}: placeholder left`);
  }
  const home = readPage(join(out, "index.html"));
  assert.match(home, /window\.basedSite\.waitlist\(this, e\)/, "home sends the waitlist");
  assert.match(home, /dc-tpl-mobile/, "home carries the phone version");
  const runtime = readdirSync(join(out, "assets")).find((f) => f.startsWith("dc-lite."));
  assert.match(readFileSync(join(out, "assets", runtime), "utf8"), /mq\.addEventListener\("change"/,
    "home swaps desktop/phone version when the window crosses the breakpoint");
  assert.match(home, /href="\/privacy"/);
  // Logo intro: every page draws the mark once (stroke, dot); the old block mark of the canvas is gone.
  const workspace = readPage(join(out, "workspace", "index.html"));
  const legal = readPage(join(out, "imprint", "index.html"));
  for (const [name, html] of [["home", home], ["workspace", workspace], ["imprint", legal]]) {
    assert.match(html, /<html lang="[a-z-]+" class="lg-intro"/, `${name} plays the logo intro`);
    for (const cls of ["lg-stroke", "lg-dot"]) assert.ok(html.includes(`class="${cls}"`), `${name}: ${cls} in the header mark`);
    assert.ok(!html.includes('class="lg-stem"'), `${name}: no old mark left`);
  }
  const sheet = readFileSync(join(out, "assets", readdirSync(join(out, "assets")).find((f) => /^site\..*\.css$/.test(f))), "utf8");
  for (const k of ["bsdLgStroke", "bsdLgDot", "bsdLgTap"]) assert.match(sheet, new RegExp("@keyframes " + k + "\\{"), k);
  const siteJs = readFileSync(join(out, "assets", readdirSync(join(out, "assets")).find((f) => /^site\..*\.js$/.test(f))), "utf8");
  assert.match(siteJs, /classList\.remove\("lg-intro"\)/, "the mark rests when the intro is over");
  const imprint = readPage(join(out, "imprint", "index.html"));
  assert.match(imprint, /Offenlegung gemäß § 25 Mediengesetz/);
  assert.match(imprint, /hello@basednotes\.app/);
});

test("home: every template value is provided by its script (the quadrant went blank once)", () => {
  for (const f of ["Main.dc.html", "Mobile.dc.html"]) {
    const s = readFileSync(join(ROOT, "src", "pages", f), "utf8");
    const body = /<\/helmet>([\s\S]*?)<\/x-dc>/.exec(s)[1];
    const code = /data-dc-script[^>]*>([\s\S]*?)<\/script>/.exec(s)[1];
    const rv = code.slice(code.indexOf("renderVals"));
    const loops = new Set([...body.matchAll(/as="(\w+)"/g)].map((m) => m[1]));
    const roots = new Set([...body.matchAll(/\{\{\s*([A-Za-z_]\w*)/g)].map((m) => m[1])
      .filter((r) => !loops.has(r) && r !== "true" && r !== "false"));
    for (const r of roots) assert.match(rv, new RegExp("\\b" + r + "\\s*[:,\\n]"), `${f}: {{${r}}} has no value`);
  }
});

test("seo (BSD-457): short descriptions, structured data, FAQ indexed, download page hidden from search", () => {
  const out = mkdtempSync(join(tmpdir(), "based-site-seo-"));
  execFileSync(process.execPath, [join(ROOT, "scripts", "build.mjs")], { env: { ...process.env, WEBSITE_OUT: out, NO_PRERENDER: "1" }, stdio: "pipe" });
  const pages = ["index.html", "workspace/index.html", "agents/index.html", "leaving-notion/index.html", "roadmap/index.html",
    "manifesto/index.html", "faq/index.html", "download/index.html"];
  const titles = new Set();
  for (const p of pages) {
    const s = readPage(join(out, p));
    const d = /<meta name="description" content="([^"]*)">/.exec(s);
    assert.ok(d, `${p}: description`);
    assert.ok(d[1].length >= 50 && d[1].length <= 155, `${p}: description has ${d[1].length} characters`);
    const t = /<title>([^<]*)<\/title>/.exec(s)[1];
    assert.ok(t.length <= 65, `${p}: title has ${t.length} characters`);
    titles.add(t);
    for (const m of s.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);
  }
  assert.equal(titles.size, pages.length, "every page has its own title");

  const home = readPage(join(out, "index.html"));
  const app = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(home)[1]);
  assert.equal(app["@type"], "SoftwareApplication");
  assert.equal(app.offers.price, "0");

  const faq = readPage(join(out, "faq", "index.html"));
  assert.match(faq, /<html lang="en"[ >]/);
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(faq)[1]);
  assert.equal(ld["@type"], "FAQPage");
  assert.ok(ld.mainEntity.length >= 8);
  for (const q of ld.mainEntity) assert.ok(q.name.endsWith("?") && q.acceptedAnswer.text.length > 10, q.name);
  assert.doesNotMatch(faq, /noindex/);

  const download = readPage(join(out, "download", "index.html"));
  assert.match(download, /<meta name="robots" content="noindex">/);
  // BSD-553: invite-only. No public DMG link; the button goes to /api/download with the token from ?i=, without a
  // token the page says so and points to the waitlist.
  assert.doesNotMatch(download, /\.dmg"/, "no direct DMG link");
  assert.doesNotMatch(download, /releases\/download/);
  assert.match(download, /<div id="dl-invited" hidden>/);
  assert.match(download, /href = "\/api\/download\?i=" \+ encodeURIComponent\(t\)/);
  assert.match(download, /The beta is invite-only\.<\/strong>[\s\S]*href="\/#waitlist"/);
  assert.match(download, /Download Based Notes Beta for Mac/);
  assert.doesNotMatch(download, /Based Beta\b/);
  assert.match(readPage(join(out, "privacy", "index.html")), /personal download link with its expiry date/);

  const sitemap = readFileSync(join(out, "sitemap.xml"), "utf8");
  assert.match(sitemap, /basednotes\.app\/faq\/</);
  assert.doesNotMatch(sitemap, /download/);
  assert.match(readPage(join(out, "imprint", "index.html")), /<html lang="en"[ >]/);
  assert.match(readPage(join(out, "imprint", "index.html")), /§ 25 Mediengesetz/);
});

test("seo audit (1.12.2026): one h1 per page, no template markup for crawlers, addresses with the closing slash", () => {
  const out = mkdtempSync(join(tmpdir(), "based-site-audit-"));
  execFileSync(process.execPath, [join(ROOT, "scripts", "build.mjs")], { env: { ...process.env, WEBSITE_OUT: out, NO_PRERENDER: "1" }, stdio: "pipe" });
  const pages = { "index.html": "/", "workspace/index.html": "/workspace/", "agents/index.html": "/agents/",
    "leaving-notion/index.html": "/leaving-notion/", "roadmap/index.html": "/roadmap/", "manifesto/index.html": "/manifesto/",
    "faq/index.html": "/faq/", "imprint/index.html": "/imprint/", "privacy/index.html": "/privacy/",
    "docs/index.html": "/docs/", "docs/install/index.html": "/docs/install/", "docs/connect/index.html": "/docs/connect/",
    "docs/agents/index.html": "/docs/agents/", "docs/backups/index.html": "/docs/backups/" };
  for (const [file, path] of Object.entries(pages)) {
    const s = readFileSync(join(out, file), "utf8");
    // Without prerendering the artboard pages have no h1 in the markup at all; with it exactly one.
    assert.ok((s.match(/<h1[\s>]/g) ?? []).length <= 1, `${file}: more than one h1 in the markup`);
    assert.doesNotMatch(s, /<template/, `${file}: template element left`);
    assert.doesNotMatch(s, /(href|src)="[^"]*\{\{/, `${file}: a {{…}} address a crawler would follow`);
    assert.ok(s.includes(`<link rel="canonical" href="https://basednotes.app${path}">`), `${file}: canonical`);
    const d = /<meta name="description" content="([^"]*)">/.exec(s);
    assert.ok(d && d[1].length >= 50 && d[1].length <= 155, `${file}: description`);
  }
  const sitemap = readFileSync(join(out, "sitemap.xml"), "utf8");
  const locs = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.equal(locs.length, 14);
  for (const l of locs) assert.ok(l.endsWith("/"), `${l}: sitemap address would redirect`);

});

test("claims (BSD-434): no promise the Mac beta can't keep", () => {
  const out = mkdtempSync(join(tmpdir(), "based-site-claims-"));
  execFileSync(process.execPath, [join(ROOT, "scripts", "build.mjs")], { env: { ...process.env, WEBSITE_OUT: out, NO_PRERENDER: "1" }, stdio: "pipe" });
  const banned = [
    "Meeting notes transcribed on your Mac, offline", "Agents with your own keys, opt-in",
    "Sync between your Apple devices through iCloud", "The beta syncs your Apple devices", "Or run one locally",
    "or run models locally", "on your phone, in your inbox", "snapshots go to a drive you choose",
    "a drive or folder you choose", "sub-pages and comments", "Built in Vienna, EU servers", "<span>EU servers</span>",
    "Each one can be undone on its own", "undone one by one", "undone in one step", "three copies, restore in one click",
    "your encrypted cloud and snapshots in a folder", "Beta is Mac only with iCloud.", "never delete or share anything",
    "221 * ease", "178 * ease", "through the CLI or MCP"
  ];
  for (const p of ["index.html", "workspace/index.html", "agents/index.html", "leaving-notion/index.html", "roadmap/index.html", "manifesto/index.html"]) {
    const s = readPage(join(out, p));
    for (const b of banned) assert.ok(!s.includes(b), `${p}: "${b}"`);
  }
  const home = readPage(join(out, "index.html"));
  assert.match(home, /Sync between your Macs through iCloud Drive \(preview\)/);
  // BSD-502 (Elija 18.11.): transcription is part of the beta again (BSD-231), on desktop and phone, and the FAQ agrees
  assert.match(home, /<li>Meeting notes transcribed on your device<\/li>/, "desktop list");
  assert.match(home, /'Meeting notes transcribed on your device'/, "phone list");
  assert.ok(!home.includes("comes after the beta"), "no 'transcription after the beta' line");
  const faq = readPage(join(out, "faq", "index.html"));
  const notYet = /<h2>What is not in the beta yet\?<\/h2>\s*<p>([^<]*)<\/p>/.exec(faq)[1];
  assert.ok(!/meeting/i.test(notYet), "FAQ no longer lists meeting notes as missing");
  assert.match(faq, /<li>Meeting notes, transcribed on your Mac\./);
  assert.match(home, /Math\.round\(236 \* ease\)/);
});

test("framing (17.11.2026): own brand first, the notes app before agents", () => {
  const out = mkdtempSync(join(tmpdir(), "based-site-framing-"));
  execFileSync(process.execPath, [join(ROOT, "scripts", "build.mjs")], { env: { ...process.env, WEBSITE_OUT: out, NO_PRERENDER: "1" }, stdio: "pipe" });
  const home = readPage(join(out, "index.html"));
  assert.match(home, /aria-label="\{\{heroLabel\}\}"/);
  // Elija 17.11., 22:17: own brand first ("Your data. Based."), Notion only as the way in, "we build together" for the open section
  assert.match(home, /heroLabel: 'Your data\. Based\.'/, "desktop headline");
  assert.match(home, /Your data\.<br><span class="hl">Based\.<\/span>/, "phone headline");
  assert.ok(!/heroLabel: '[^']*Notion/.test(home), "no competitor name in the headline");
  assert.equal((home.match(/The notes app we build together\./g) || []).length, 2, "open section on desktop and phone");
  assert.ok(!home.includes("Notion, but yours"), "old headline is gone");
  assert.ok(!home.includes("Databases, docs and agents"), "old agent-first headline is gone");
  assert.ok(!home.includes("Based on nobody's cloud"), "closing line fits iCloud sync in the beta");
  // order: workspace, moving in, your data, Notion pains, open, agents later
  const order = ["Based workspace preview", "pillars-title", "yours-title", "pain-title", "open-title", "later-title", "cta-title"].map((k) => home.indexOf(k));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), "section order " + order.join(","));
  // Elija 17.11., 22:33: the agent preview stays on the site, marked as after the beta, below the notes app
  const later = home.indexOf("later-title");
  for (const t of ["Planned after the beta: one box for everything", "Start in your terminal. Finish on your phone.", "Planned after the beta: your day and your agents"]) {
    assert.ok(home.indexOf(t) > later, `"${t}" sits in the after-the-beta section`);
  }
  // header menus without Agents, footer keeps it
  for (const p of ["index.html", "workspace/index.html", "imprint/index.html"]) {
    const s = readPage(join(out, p));
    const header = /<header[\s\S]*?<\/header>/.exec(s)[0];
    assert.ok(!header.includes('href="/agents"'), `${p}: Agents in the header`);
    assert.match(/<footer[\s\S]*?<\/footer>/.exec(s)[0], /href="\/agents"/, `${p}: Agents in the footer`);
  }
  // no dashes as punctuation in the home copy (writing rules)
  assert.ok(!/[–—]/.test(home), "no en or em dashes on the home page");
});

test("donations in focus (17.11.2026): sponsor link in header and footer, card on the home page, FAQ answer", () => {
  const out = mkdtempSync(join(tmpdir(), "based-site-sponsor-"));
  execFileSync(process.execPath, [join(ROOT, "scripts", "build.mjs")], { env: { ...process.env, WEBSITE_OUT: out, NO_PRERENDER: "1" }, stdio: "pipe" });
  const SP = "https://github.com/sponsors/elija-7580";
  for (const p of ["index.html", "workspace/index.html", "faq/index.html"]) {
    const s = readPage(join(out, p));
    assert.ok(/<header[\s\S]*?<\/header>/.exec(s)[0].includes(SP), `${p}: sponsor link in the header`);
    assert.ok(/<footer[\s\S]*?<\/footer>/.exec(s)[0].includes(SP), `${p}: sponsor link in the footer`);
  }
  const home = readPage(join(out, "index.html"));
  assert.equal((home.match(/Keep it <span class="hl">independent\.<\/span>/g) || []).length, 2, "sponsor card on desktop and phone");
  assert.match(home, /You get nothing extra for it/, "worded as a donation");
  const faq = readPage(join(out, "faq", "index.html"));
  assert.match(faq, /<h2>How is Based funded\?<\/h2>/);
});

async function withServer(fn, extraEnv = {}, dir = mkdtempSync(join(tmpdir(), "based-wl-"))) {
  // Port 0: the system picks a free port (a random one collided under load, „server exited 1“)
  const child = spawn(process.execPath, ["--no-warnings", join(ROOT, "server", "waitlist.mjs")], {
    env: { ...process.env, PORT: "0", WAITLIST_DB: join(dir, "w.sqlite"), WAITLIST_ORIGINS: "https://basednotes.app", BETA_DIR: join(dir, "beta"), ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  const port = await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => { const m = /waitlist service on :(\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); });
    child.on("exit", (c) => reject(new Error(`server exited ${c}: ${stderr.trim().split("\n").slice(-3).join(" | ")}`)));
  });
  const post = (path, body, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body)
  });
  const get = (path, init = {}) => fetch(`http://127.0.0.1:${port}${path}`, init);
  try {
    await fn(post, dir, get);
  } finally {
    // BSD-476: wait until the service has closed the database before the next process opens it
    const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await exited;
  }
  return dir;
}

test("waitlist: stores valid sign-ups once, rejects bad input, ignores bots", async () => {
  const dir = await withServer(async (post) => {
    assert.equal((await post("/api/waitlist", { email: "Ada@Example.org", name: "Ada", role: "study" })).status, 200);
    assert.equal((await post("/api/waitlist", { email: "ada@example.org", name: "Ada L.", role: "dev" })).status, 200);
    assert.equal((await post("/api/waitlist", { email: "not-an-email" })).status, 422);
    assert.equal((await post("/api/waitlist", { email: "bot@example.org", website: "http://spam" })).status, 200);
    assert.equal((await post("/api/waitlist", { email: "x@example.org" }, { origin: "https://evil.example" })).status, 403);
    assert.equal((await post("/api/ideas", { text: "Typst export", area: "Workspace" })).status, 200);
    assert.equal((await post("/api/ideas", { text: "   " })).status, 422);
  });
  const csv = execFileSync(process.execPath, ["--no-warnings", join(ROOT, "server", "waitlist.mjs"), "export"],
    { env: { ...process.env, WAITLIST_DB: join(dir, "w.sqlite") }, encoding: "utf8" });
  const rows = csv.trim().split("\n").slice(1);
  assert.equal(rows.length, 1, csv);
  assert.match(rows[0], /"ada@example.org","Ada L.","dev"/);
});

test("waitlist: rate limit per address", async () => {
  await withServer(async (post) => {
    const codes = [];
    for (let i = 0; i < 10; i++) codes.push((await post("/api/waitlist", { email: `r${i}@example.org` })).status);
    assert.deepEqual(codes.slice(0, 8), Array(8).fill(200));
    assert.equal(codes[9], 429);
  });
});

// ---- BSD-553: invite-only beta download ---------------------------------------------------
const cli = (dir, ...args) => execFileSync(process.execPath, ["--no-warnings", join(ROOT, "server", "waitlist.mjs"), ...args],
  { env: { ...process.env, WAITLIST_DB: join(dir, "w.sqlite"), BETA_DIR: join(dir, "beta") }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const tokenOf = (link) => /^https:\/\/basednotes\.app\/download\?i=([A-Za-z0-9_-]{43})$/.exec(link.trim())[1];
const invitesCsv = (dir) => cli(dir, "invites").trim().split("\n").slice(1);

function betaDir() {
  const dir = mkdtempSync(join(tmpdir(), "based-dl-"));
  mkdirSync(join(dir, "beta"));
  writeFileSync(join(dir, "beta", "Based-Notes-Beta.dmg"), DMG);
  return dir;
}
const DMG = Buffer.from("fake disk image ".repeat(1000));

test("invites (BSD-553): one personal link per address, reused until --new, wave file, revoke", () => {
  const dir = betaDir();
  const a = tokenOf(cli(dir, "invite", "Tester@Example.org"));
  assert.equal(tokenOf(cli(dir, "invite", "tester@example.org")), a, "an active invite is reused");
  const b = tokenOf(cli(dir, "invite", "tester@example.org", "--new"));
  assert.notEqual(b, a);
  assert.throws(() => cli(dir, "invite", "no-email"), /not an email/);
  writeFileSync(join(dir, "wave.txt"), "# wave 1\nAda <ada@example.org>\n\nlin@example.org\n");
  const wave = cli(dir, "invite", "--wave", join(dir, "wave.txt")).trim().split("\n");
  assert.equal(wave.length, 3, wave.join("\n"));
  assert.match(wave[1], /^"ada@example\.org","https:\/\/basednotes\.app\/download\?i=[A-Za-z0-9_-]{43}","new"$/);
  const piped = execFileSync(process.execPath, ["--no-warnings", join(ROOT, "server", "waitlist.mjs"), "invite", "--wave", "-"],
    { env: { ...process.env, WAITLIST_DB: join(dir, "w.sqlite") }, input: "lin@example.org\n", encoding: "utf8" });
  assert.match(piped, /"lin@example\.org","[^"]+","existing"/, "stdin works and reuses the active invite");
  const rows = invitesCsv(dir);
  assert.equal(rows.length, 4);
  assert.match(rows.find((r) => r.includes(a)), /"tester@example\.org","revoked","0","5"/);
  assert.match(rows.find((r) => r.includes(b)), /"tester@example\.org","active","0","5"/);
  assert.match(cli(dir, "revoke", "lin@example.org"), /revoked 1/);
  assert.throws(() => cli(dir, "revoke", "nobody@example.org"));
  // 30 days valid
  const db = new DatabaseSync(join(dir, "w.sqlite"));
  const r = db.prepare("SELECT created_at, expires_at FROM invites WHERE token = ?").get(b);
  db.close();
  assert.equal(Math.round((Date.parse(r.expires_at) - Date.parse(r.created_at)) / 86400000), 30);
});

test("downloads are closed by default, including valid invitations and resumed downloads", async () => {
  const dir = betaDir();
  const token = tokenOf(cli(dir, "invite", "internal@example.org"));
  await withServer(async (_post, _dir, get) => {
    assert.equal((await get("/api/health")).status, 200);
    for (const options of [{}, { method: "HEAD" }, { headers: { range: "bytes=10-" } }]) {
      const res = await get("/api/download?i=" + token, options);
      assert.equal(res.status, 403);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("content-disposition"), null);
    }
    assert.match(await (await get("/api/download")).text(), /Downloads are paused/);
    assert.match(invitesCsv(dir)[0], /"active","0","5"/);
  }, { BETA_DOWNLOADS_ENABLED: undefined }, dir);
});

test("download (BSD-553): token checked, DMG served, counted, max. 5, revoke and expiry stop it", async () => {
  const dir = betaDir();
  const token = tokenOf(cli(dir, "invite", "t@example.org"));
  const other = tokenOf(cli(dir, "invite", "u@example.org"));
  await withServer(async (_post, _dir, get) => {
    assert.equal((await get("/api/download")).status, 403, "no token");
    assert.equal((await get("/api/download?i=" + "x".repeat(43))).status, 403, "wrong token");
    assert.match(await (await get("/api/download?i=bad")).text(), /invite-only/);

    const head = await get("/api/download?i=" + token, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get("content-length")), DMG.length);
    let res = await get("/api/download?i=" + token);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/x-apple-diskimage");
    assert.match(res.headers.get("content-disposition"), /attachment; filename="Based-Notes-Beta\.dmg"/);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(DMG), "same bytes");
    assert.match(invitesCsv(dir).find((r) => r.includes(token)), /"active","1","5"/, "HEAD not counted, GET counted");

    // a resumed download continues the counted one
    res = await get("/api/download?i=" + token, { headers: { range: "bytes=100-" } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), `bytes 100-${DMG.length - 1}/${DMG.length}`);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(DMG.subarray(100)));
    assert.match(invitesCsv(dir).find((r) => r.includes(token)), /"active","1","5"/);

    for (let i = 2; i <= 5; i++) assert.equal((await get("/api/download?i=" + token)).status, 200, `download ${i}`);
    res = await get("/api/download?i=" + token);
    assert.equal(res.status, 403, "6th download");
    assert.match(await res.text(), /used 5 times/);
    assert.match(invitesCsv(dir).find((r) => r.includes(token)), /"used up","5","5"/);

    cli(dir, "revoke", "u@example.org");
    res = await get("/api/download?i=" + other);
    assert.equal(res.status, 403, "revoked");
    assert.match(await res.text(), /withdrawn/);

    const late = tokenOf(cli(dir, "invite", "late@example.org"));
    const db = new DatabaseSync(join(dir, "w.sqlite"));
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("UPDATE invites SET expires_at = ? WHERE token = ?").run(new Date(Date.now() - 1000).toISOString(), late);
    db.close();
    res = await get("/api/download?i=" + late);
    assert.equal(res.status, 403, "expired");
    assert.match(await res.text(), /expired/);
    assert.match(invitesCsv(dir).find((r) => r.includes(late)), /"expired","0","5"/);
  }, { BETA_DOWNLOADS_ENABLED: "1" }, dir);

  // purge drops invites 30 days after they expired, keeps the rest
  const db = new DatabaseSync(join(dir, "w.sqlite"));
  db.prepare("UPDATE invites SET expires_at = ? WHERE email = 'late@example.org'").run(new Date(Date.now() - 31 * 86400000).toISOString());
  db.close();
  assert.match(cli(dir, "purge"), /invites 1/);
  assert.equal(invitesCsv(dir).length, 2);
});

test("download (BSD-557): a Range request is a free resume only shortly after a counted download", async () => {
  const dir = betaDir();
  const token = tokenOf(cli(dir, "invite", "r@example.org"));
  const setRow = (downloads, hoursAgo) => {
    const db = new DatabaseSync(join(dir, "w.sqlite"));
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("UPDATE invites SET downloads = ?, last_download_at = ? WHERE token = ?").run(downloads, new Date(Date.now() - hoursAgo * 3600000).toISOString(), token);
    db.close();
  };
  const row = () => invitesCsv(dir).find((r) => r.includes(token));
  await withServer(async (_post, _dir, get) => {
    const range = { headers: { range: "bytes=1-" } };
    assert.equal((await get("/api/download?i=" + token)).status, 200);
    assert.match(row(), /"active","1","5"/);
    let res = await get("/api/download?i=" + token, range);
    assert.equal(res.status, 206, "resume right after the download");
    await res.arrayBuffer();
    assert.match(row(), /"active","1","5"/, "not counted");

    // hours later the same Range request is a new download: counted, whole file
    setRow(1, 7);
    res = await get("/api/download?i=" + token, range);
    assert.equal(res.status, 200);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(DMG));
    assert.match(row(), /"active","2","5"/);

    // used up: no endless downloads via Range …
    setRow(5, 7);
    res = await get("/api/download?i=" + token, range);
    assert.equal(res.status, 403);
    assert.match(await res.text(), /used 5 times/);
    // … but the last download may still be resumed right after it
    setRow(5, 0.1);
    res = await get("/api/download?i=" + token, range);
    assert.equal(res.status, 206);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(DMG.subarray(1)));
    assert.match(row(), /"used up","5","5"/);
  }, { BETA_DOWNLOADS_ENABLED: "1" }, dir);
});

test("download (BSD-557): a database from before gets last_download_at, invites stay", () => {
  const dir = betaDir();
  const db = new DatabaseSync(join(dir, "w.sqlite"));
  db.exec(`CREATE TABLE invites (token TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
    downloads INTEGER NOT NULL DEFAULT 0, max_downloads INTEGER NOT NULL DEFAULT 5, revoked_at TEXT)`);
  db.prepare("INSERT INTO invites VALUES (?, ?, ?, ?, 2, 5, NULL)").run("o".repeat(43), "old@example.org", new Date().toISOString(), new Date(Date.now() + 86400000).toISOString());
  db.close();
  assert.match(invitesCsv(dir)[0], /"old@example\.org","active","2","5"/);
  const after = new DatabaseSync(join(dir, "w.sqlite"));
  assert.ok(after.prepare("PRAGMA table_info(invites)").all().some((c) => c.name === "last_download_at"));
  after.close();
});

test("download (BSD-553): no build on the server yet → 503, nothing counted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-dl-"));
  const token = tokenOf(cli(dir, "invite", "t@example.org"));
  await withServer(async (_post, _dir, get) => {
    assert.equal((await get("/api/download?i=" + token)).status, 503);
  }, { BETA_DOWNLOADS_ENABLED: "1" }, dir);
  assert.match(invitesCsv(dir)[0], /"active","0","5"/);
});

test("beta workflow (BSD-553): DMG via rsync to the server, public only without secrets, updates unchanged", () => {
  const repo = join(ROOT, "..", "..");
  const tpl = readFileSync(join(repo, "ci", "github-actions-desktop-beta.yml"), "utf8");
  const active = readFileSync(join(repo, ".github", "workflows", "desktop-beta.yml"), "utf8");
  assert.equal(active.split("\n").slice(3).join("\n"), tpl.split("\n").slice(3).join("\n"), "active = template");
  const deploy = tpl.slice(tpl.indexOf("- name: DMG auf den Server"), tpl.indexOf("- name: Release veröffentlichen"));
  for (const s of ["BETA_DEPLOY_HOST", "BETA_DEPLOY_USER", "BETA_DEPLOY_KEY"]) assert.match(deploy, new RegExp(`${s}: \\$\\{\\{ secrets\\.${s} \\}\\}`));
  assert.match(deploy, /echo "server=false"[^\n]*\n\s*exit 0/, "no secrets: old way, nothing breaks");
  assert.match(deploy, /"\$RSYNC" -t -e "\$SSH" dist\/Based-Notes-Beta\.dmg "\$BETA_DEPLOY_USER@\$BETA_DEPLOY_HOST:Based-Notes-Beta\.dmg"/);
  const release = tpl.slice(tpl.indexOf("- name: Release veröffentlichen"));
  assert.match(release, /\[ "\$SERVER" = "false" \] && ASSETS\+=\(dist\/Based-Notes-Beta\.dmg\)/);
  assert.match(release, /\[ "\$SERVER" = "false" \] && UP\+=\(dist\/Based-Notes-Beta\.dmg dist\/Based-Beta\.dmg\)/);
  assert.match(release, /\[ -f dist\/Based-Notes-Beta\.app\.tar\.gz \] && ASSETS\+=\(dist\/Based-Notes-Beta\.app\.tar\.gz dist\/Based-Notes-Beta\.app\.tar\.gz\.sig\)/, "update package stays");
  assert.match(release, /\[ -f dist\/latest\.json \] && UP\+=\(dist\/latest\.json\)/, "latest.json stays on beta-latest");
  const setup = readFileSync(join(repo, "ci", "setup-beta-deploy.sh"), "utf8");
  assert.match(setup, /restrict,command="%s -wo %s"/, "deploy key may only write into the beta folder");
  for (const f of ["docker-compose.yml", "edge/docker-compose.yml"]) {
    const c = readFileSync(join(repo, "deploy", "website", f), "utf8");
    assert.match(c, /BETA_DIR: \/beta/, f);
    assert.match(c, /based-beta\}?:\/beta:ro/, f);
  }
});

test("waitlist: with WAITLIST_RELOAD=1 the service stops cleanly once its file has changed (Docker restarts it)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-wl-reload-"));
  const copy = join(dir, "waitlist.mjs");
  writeFileSync(copy, readFileSync(join(ROOT, "server", "waitlist.mjs")));
  for (const f of ["report.mjs", "mail.mjs", "mail.png"]) writeFileSync(join(dir, f), readFileSync(join(ROOT, "server", f))); // what it imports and reads
  const child = spawn(process.execPath, ["--no-warnings", copy], {
    env: { ...process.env, PORT: "0", WAITLIST_DB: join(dir, "w.sqlite"), WAITLIST_RELOAD: "1", WAITLIST_RELOAD_MS: "100" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("no start")), 10_000);
      child.stdout.on("data", () => { if (/waitlist service on/.test(out)) { clearTimeout(t); resolve(); } });
    });
    // Unchanged: keeps running.
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(child.exitCode, null);
    writeFileSync(copy, readFileSync(copy, "utf8") + "\n// new version\n");
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("timeout"), 5000))]);
    assert.equal(code, 0);
    assert.match(out, /changed - restarting/);
  } finally {
    if (child.exitCode === null) child.kill();
  }
});

test("deploy: the service sees new code (folder mounted, reload switched on)", () => {
  for (const f of ["../../deploy/website/docker-compose.yml", "../../deploy/website/edge/docker-compose.yml"]) {
    const yml = readFileSync(join(ROOT, f), "utf8");
    assert.match(yml, /apps\/website\/server:\/app:ro/, f);
    assert.doesNotMatch(yml, /waitlist\.mjs:\/app\/waitlist\.mjs/, f);
    assert.match(yml, /WAITLIST_RELOAD: "1"/, f);
    assert.match(yml, /restart: unless-stopped/, f);
  }
});

test("docs (11.12.2026): server wiki with links between its pages, the commands from deploy/, and a footer link", () => {
  const out = mkdtempSync(join(tmpdir(), "based-site-docs-"));
  execFileSync(process.execPath, [join(ROOT, "scripts", "build.mjs")], { env: { ...process.env, WEBSITE_OUT: out, NO_PRERENDER: "1" }, stdio: "pipe" });
  const names = ["", "install/", "connect/", "agents/", "backups/"];
  for (const n of names) {
    const s = readFileSync(join(out, "docs", n, "index.html"), "utf8");
    for (const other of names) assert.ok(s.includes(`<a href="/docs/${other}"`), `docs/${n}: link to /docs/${other}`);
    assert.equal((s.match(/aria-current="page"/g) ?? []).length, 1, `docs/${n}: one current page in the docs links`);
    assert.doesNotMatch(s, /[\u2014\u2013]/, `docs/${n}: no dashes as punctuation`);
    assert.doesNotMatch(s, /noindex/);
  }
  // The steps on the page are the ones the repository ships: same file names, same variables.
  const install = readFileSync(join(out, "docs", "install", "index.html"), "utf8");
  const compose = readFileSync(join(ROOT, "..", "..", "deploy", "docker-compose.yml"), "utf8");
  const example = readFileSync(join(ROOT, "..", "..", "deploy", ".env.example"), "utf8");
  for (const v of ["BASED_DOMAIN", "BASED_TOKEN"]) {
    assert.ok(install.includes(v) && compose.includes(v) && example.includes(v), v);
  }
  assert.match(install, /cp \.env\.example \.env/);
  assert.match(install, /docker compose up -d --build/);
  // Two ways to reach the server: Tailscale without Caddy (the services exist under these names), or the own domain.
  assert.match(install, /docker compose up -d --build based backup/);
  assert.match(compose, /^ {2}based:/m); assert.match(compose, /^ {2}backup:/m); assert.match(compose, /^ {2}caddy:/m);
  assert.match(compose, /"127\.0\.0\.1:8787:8787"/);
  assert.match(install, /tailscale serve --bg --https=443 http:\/\/127\.0\.0\.1:8787/);
  // Etappe 6: das Tor fürs Teilen hat seinen eigenen Port; Funnel zeigt nur darauf.
  assert.match(compose, /"127\.0\.0\.1:8788:8788"/); assert.match(install, /tailscale funnel --bg --https=8443 http:\/\/127\.0\.0\.1:8788/);
  assert.ok(install.includes("BASED_SHARE_URL") && compose.includes("BASED_SHARE_URL") && example.includes("BASED_SHARE_URL"));
  const dockerfile = readFileSync(join(ROOT, "..", "..", "deploy", "Dockerfile"), "utf8");
  for (const arg of ["BASED_AGENT_CLIS", "BASED_EXTRA_CLIS"]) assert.ok(install.includes(arg) && dockerfile.includes("ARG " + arg), arg);
  const backups = readFileSync(join(out, "docs", "backups", "index.html"), "utf8");
  const script = readFileSync(join(ROOT, "..", "..", "deploy", "backup.sh"), "utf8");
  assert.ok(script.includes("/backup/based-$day.sqlite") && backups.includes("based-2026-12-11.sqlite"));
  assert.ok(script.includes("/backup/collab-$day.sqlite") && backups.includes("collab-2026-12-11.sqlite"));
  for (const v of ["BASED_ANTHROPIC_API_KEY", "BASED_AGENT_MODEL", "BASED_ALLOWED_ORIGINS", "TZ"]) {
    assert.ok(backups.includes(v) && compose.includes(v) && example.includes(v), v);
  }
  // Every page of the site reaches the docs from the footer.
  assert.match(readPage(join(out, "index.html")), /<a href="\/docs\/" class="navlink">Run your own server<\/a>/);
});
