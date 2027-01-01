// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The new website (src/next). Builds it once and checks what a visitor, a search engine and the server rely on.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { PAGES, build, bundle, outFile, preview, quickEntry } from "../scripts/build-next.mjs";
import { CONSENT as SITE_CONSENT, SITE, text } from "../src/next/lib/html.mjs";
import { act } from "../src/next/demo/act.mjs";
import { MINIS } from "../src/next/demo/minis.mjs";
import { SCREENS, app, asked } from "../src/next/demo/views.mjs";
import { world } from "../src/next/demo/world.mjs";
import { AREAS } from "../src/next/lib/areas.mjs";
import { MARK } from "../src/next/lib/brand.mjs";
import { FACTS } from "../src/next/lib/facts.mjs";
import { NAMES, art } from "../src/next/lib/ink.mjs";
import { KEYS, MAP, ROWS } from "../src/next/lib/keys.mjs";
import { DESK, drawing, tone } from "../src/next/lib/look.mjs";
import { VIEW_NAMES } from "../src/next/lib/pairs.mjs";
import { SOURCES } from "../src/next/pages/more.mjs";
import { SENTENCES } from "../src/next/pages/product.mjs";

/** The sentence the server stores with every address. Reading the file keeps the server out of this test. */
const CONSENT = /const CONSENT = "basednotes\.app [\d-]+: ([^"]+)"/.exec(readFileSync(new URL("../server/waitlist.mjs", import.meta.url), "utf8"))[1];
const OUT = mkdtempSync(join(tmpdir(), "based-next-"));
after(() => rmSync(OUT, { recursive: true, force: true }));
build(OUT);
const pages = PAGES.map((p) => ({ ...p, html: readFileSync(join(OUT, outFile(p)), "utf8") }));
const each = (f) => { const bad = pages.flatMap((p) => [f(p)].flat().filter(Boolean).map((x) => `${p.path}: ${x}`)); assert.deepEqual(bad, []); };
const attrs = (html, re) => [...html.matchAll(re)].map((m) => m[1]);
const parse = (file) => { const M = {}; new vm.Script(file.replace(/^export /gm, "")).runInNewContext(M); return M; };

test("Every page has one headline, its own title and a description that fits a search result", () => {
  each((p) => attrs(p.html, /<h1[\s>]()/g).length === 1 ? null : "needs exactly one h1");
  each((p) => p.index === false || (p.title.length >= 25 && p.title.length <= 62) ? null : `title has ${p.title.length} characters: ${p.title}`);
  each((p) => p.index === false || (p.description.length >= 90 && p.description.length <= 162) ? null : `description has ${p.description.length} characters`);
  for (const k of ["title", "description", "path"]) assert.equal(new Set(PAGES.map((p) => p[k])).size, PAGES.length, `two pages share a ${k}`);
});

test("Headings go down one level at a time", () => {
  each((p) => { let last = 0; const main = p.html.slice(p.html.indexOf("<main"), p.html.indexOf("</main>")); return attrs(main, /<h([1-6])[\s>]/g).map(Number).map((n) => { const jump = n > last + 1; const was = last; last = n; return jump ? `h${n} after h${was}` : null; }); });
});

test("Canonical address, sharing picture and structured data are complete", () => {
  each((p) => p.index === false ? (p.html.includes('content="noindex"') ? null : "noindex missing") : p.html.includes(`<link rel="canonical" href="${SITE}${p.path}">`) ? null : "canonical missing");
  each((p) => { const og = /property="og:image" content="([^"]+)"/.exec(p.html)[1].replace(SITE, ""); return existsSync(join(OUT, og)) ? (p.index !== false && og === "/og.png" ? "has no sharing picture of its own, run og-next.mjs" : null) : `${og} missing`; });
  each((p) => {
    const g = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(p.html)[1])["@graph"], types = g.map((x) => x["@type"]), bad = [];
    if (!types.includes("Organization") || !types.includes("WebSite")) bad.push("organisation or site missing");
    if (p.crumbs && !types.includes("BreadcrumbList")) bad.push("breadcrumb missing");
    for (const [q] of p.faq ?? []) if (!p.html.includes(q)) bad.push(`answer only in the data: ${q}`);
    if (/"undefined"|"null"/.test(JSON.stringify(g))) bad.push("empty value");
    return bad;
  });
});

test("Every link and every file exists, and every page is linked from another one", () => {
  const files = new Set(readdirSync(OUT, { recursive: true }).map((f) => `/${f}`)), known = new Map(pages.map((p) => [p.path, p]));
  const seen = new Set();
  each((p) => attrs(p.html, /\s(?:href|src)="([^"]+)"/g).map((h) => {
    if (/^(https:|mailto:|\/api\/)/.test(h)) return null; // /api/ is answered by the server
    const [path, frag] = h.split("#"), to = path ? known.get(path) : p;
    if (path && path !== p.path) seen.add(path);
    if (path && !to) return files.has(path) ? null : `${h} leads nowhere`;
    return frag && !to.html.includes(`id="${frag}"`) ? `${h}: no such place` : null;
  }));
  each((p) => attrs(p.html, /srcset="([^"]+)"/g).flatMap((s) => s.split(", ").map((x) => x.split(" ")[0])).map((f) => files.has(f) ? null : `${f} missing`));
  assert.deepEqual(PAGES.filter((p) => p.index !== false && !seen.has(p.path)).map((p) => p.path), []);
});

test("Addresses that are online today keep working", () => {
  const old = attrs(readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8"), /<loc>https:\/\/[^/]+([^<]*)<\/loc>/g);
  assert.ok(old.length > 5);
  assert.deepEqual(old.filter((u) => !PAGES.some((p) => p.path === u)), []);
  for (const f of ["robots.txt", "favicon.svg", "googleabce878e470a9194.html", "mail/banner.png"]) assert.ok(existsSync(join(OUT, f)), f);
});

test("Sitemap and llms.txt list the pages a search engine should read", () => {
  const map = attrs(readFileSync(join(OUT, "sitemap.xml"), "utf8"), /<loc>([^<]+)<\/loc>/g), want = PAGES.filter((p) => p.index !== false).map((p) => SITE + p.path);
  assert.deepEqual(map, want);
  const llms = readFileSync(join(OUT, "llms.txt"), "utf8");
  for (const u of want) assert.ok(llms.includes(`(${u})`), u);
});

test("Nothing is loaded from another host, pictures have a size and a text", () => {
  each((p) => attrs(p.html, /<(?:script|img|source|iframe|link rel="(?:stylesheet|icon|preload)")[^>]*?\s(?:src|href|srcset)="(https?:[^"]+)"/g));
  assert.doesNotMatch(readFileSync(new URL("../src/next/site.css", import.meta.url), "utf8"), /url\(\s*["']?https?:|@import/);
  each((p) => [...p.html.matchAll(/<img[^>]*>/g)].map(([i]) => /\swidth="\d+"/.test(i) && /\sheight="\d+"/.test(i) && /\salt="/.test(i) ? null : i.slice(0, 90)));
});

test("The folder the server hands out is what the sources build", () => {
  const list = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => relative(dir, join(f.parentPath, f.name))).sort(), at = fileURLToPath(new URL("../public", import.meta.url));
  assert.deepEqual(list(at), list(OUT), "run: pnpm --filter @based/website build");
  assert.deepEqual(list(OUT).filter((f) => !readFileSync(join(at, f)).equals(readFileSync(join(OUT, f)))), [], "run: pnpm --filter @based/website build");
});

test("Visits are counted only after a yes, and the privacy policy describes this site", () => {
  const code = readFileSync(new URL("../src/next/client/visits.mjs", import.meta.url), "utf8");
  const visit = (stored, screen = {}) => {
    const store = new Map(stored ? [["based-analytics-consent", stored]] : []), clicks = {}, scripts = [], node = (k) => ({ hidden: true, addEventListener: (_, f) => { clicks[k] = f; }, focus() {}, closest: () => ({}), querySelector: (q) => node(q) }), slip = node("slip");
    const M = { matchMedia: () => ({ matches: Boolean(screen.phone) }), scrollY: 0, innerHeight: 660, addEventListener: (_, f) => { clicks.scroll = f; }, removeEventListener: () => {}, window: {}, location: { origin: "https://basednotes.app", pathname: "/download/", search: "?i=secret" }, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }, document: { head: { append: (s) => scripts.push(s.src) }, createElement: () => ({}), querySelector: (q) => (q === "[data-visits]" ? slip : node(q)) } };
    new vm.Script(`${code.replace(/^export /gm, "")}\nstart();`).runInNewContext(M);
    return { M, slip, clicks, scripts, store };
  };
  const first = visit(); assert.equal(first.slip.hidden, false); assert.deepEqual(first.scripts, []);
  first.clicks["[data-yes]"](); assert.deepEqual(first.scripts, ["/matomo.js"]); assert.equal(first.slip.hidden, true); assert.ok(!JSON.stringify(first.M.window).includes("secret"), "an invitation link must not reach the statistics");
  const phone = visit(undefined, { phone: true }); assert.equal(phone.slip.hidden, true, "on a phone the question must not cover the app on the first screen");
  phone.M.scrollY = 700; phone.clicks.scroll(); assert.equal(phone.slip.hidden, false);
  const no = visit(); no.clicks["[data-no]"](); assert.deepEqual(no.scripts, []); assert.equal(no.store.get("based-analytics-consent"), "declined");
  assert.deepEqual([visit("declined").scripts, visit("declined").slip.hidden, visit("accepted").scripts], [[], true, ["/matomo.js"]]);
  each((p) => /<aside class="vis[^>]* hidden>/.test(p.html) && p.html.includes("data-visits-again") ? null : "no way to change the answer");
  const said = text(pages.find((p) => p.path === "/privacy/").html); assert.match(said, /Matomo/); assert.match(said, /Privacy settings/); assert.doesNotMatch(said, /Schibsted/);
});

test("The waitlist shows the sentence the server stores", () => {
  assert.equal(SITE_CONSENT, CONSENT);
  each((p) => { const forms = attrs(p.html, /<form[^>]*data-waitlist()/g).length; return p.html.split(CONSENT).length - 1 >= forms ? null : "form without the consent sentence"; });
});

const html = (path) => pages.find((p) => p.path === path).html;
test("The facts stand as full sentences on the questions page and in llms.txt", () => {
  const faq = text(html("/faq/")), llms = readFileSync(join(OUT, "llms.txt"), "utf8");
  for (const [name, line] of FACTS) {
    assert.match(line, /Based Notes/, `${name}: names the product, so the sentence can stand alone`);
    assert.ok(faq.includes(line) && llms.includes(`- ${line}`), `${name}: missing on /faq/ or in llms.txt`);
  }
});

test("Structured data names author, publisher and the product a page is about", () => {
  const graph = (path) => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html(path))[1])["@graph"];
  for (const p of PAGES.filter((q) => q.article)) {
    const g = graph(p.path), a = g.find((n) => n["@type"] === "TechArticle"), ids = g.map((n) => n["@id"]);
    assert.ok(ids.includes(a.author["@id"]) && ids.includes(a.publisher["@id"]), `${p.path}: author and publisher are in the graph`);
    assert.ok(a.about && existsSync(join(OUT, new URL(a.image).pathname)), `${p.path}: about and picture`);
  }
  assert.equal(graph("/compare/notion/").find((n) => n["@type"] === "TechArticle").about[1].url, "https://www.notion.com/");
  for (const p of PAGES.filter((q) => q.crumbs?.[0]?.[0] === "/compare/")) for (const x of graph(p.path).find((n) => n["@type"] === "TechArticle").about) assert.ok(x.name && x.url, `${p.path}: product without name or address`);
});

test("The menu counts the import sources that exist", () => {
  const rest = Number(/Notion, Obsidian and (\d+) more/.exec(html("/"))[1]);
  assert.equal(rest + 2, SOURCES.length);
});

test("The new texts keep to the writing rules", () => {
  const RULES = /—|–|·|\bdelve|tapestry|testament|landscape|seamless|robust|leverage|elevate|\bunlock|empower|game.?changer|revolution|cutting.?edge|crucial|pivotal|vibrant|comprehensive|furthermore|moreover|ultimately|excited to|thrilled|not just|\bjourney|supercharge|effortless/i;
  // Docs and legal pages come from their own files and are checked where they are written.
  const own = pages.filter((p) => !/^\/(docs|imprint|privacy|download)\//.test(p.path));
  const bad = own.flatMap((p) => { const main = p.html.slice(p.html.indexOf("<main"), p.html.indexOf("</main>")).replace(/<script[\s\S]*?<\/script>/g, ""); const t = `${p.title}\n${p.description}\n${text(main)}`; const m = RULES.exec(t); return m ? [`${p.path}: …${t.slice(Math.max(0, m.index - 40), m.index + 40)}…`] : []; });
  assert.deepEqual(bad, []);
});

test("Name and price say the same on every page, and nothing is promised that was not decided", () => {
  const own = pages.filter((p) => !/^\/(docs|imprint|privacy|download)\//.test(p.path)), said = (p) => text(p.html.slice(p.html.indexOf("<main"), p.html.indexOf("</main>")));
  assert.deepEqual(own.filter((p) => /1,000 users|Based Cloud|hosted (version|plan) is (coming|planned)/i.test(said(p))).map((p) => p.path), []);
  const price = said(pages.find((p) => p.path === "/pricing/"));
  assert.match(price, /free for everyone/); assert.match(price, /Support for companies Coming soon/); assert.match(price, /Company licence Coming soon/);
  each((p) => p.html.includes('"offers"') && !/"price":"0"/.test(p.html) ? "the data for search engines names another price" : null);
});

test("What the site says about approvals is true in the code", () => {
  const code = readFileSync(new URL("../../../packages/brain/src/agents/permissions.ts", import.meta.url), "utf8"), must = /const MUST_ASK[\s\S]*?\]\]\);/.exec(code)[0];
  for (const tool of ["mail_send", "calendar_invite", "github_comment"]) assert.ok(must.includes(`"${tool}"`), `${tool} can run without a question, so the contract on the home page is wrong`);
});

test("The areas on the home page are the ones in the sidebar of the app, and each tab opens its own sheet", () => {
  const nav = readFileSync(new URL("../../web/src/shell/sidebarNav.ts", import.meta.url), "utf8"), css = readFileSync(new URL("../src/next/site.css", import.meta.url), "utf8");
  // CLI sessions live in Chat. Compare every default top-level area, with no exceptions.
  assert.match(nav, /id: "coding", name: "Coding", home: "none"/);
  assert.match(nav, /export const navAvailable = [^;]*&& id !== "coding" &&/);
  assert.deepEqual(AREAS.map(([, name]) => name).sort(), attrs(nav, /name: "([^"]+)", home: "top"/g).sort());
  for (const [id] of AREAS) {
    // The whole window of the app and the whole phone screen: another shape would be squeezed or cut, and the notes would point elsewhere.
    for (const [name, ...size] of [[id, 2320, 1364], [`${id}-1160`, 1160, 682], [`${id}-phone`, 780, 1360]]) {
      const webp = readFileSync(new URL(`../src/next/shots/area-${name}.webp`, import.meta.url));
      assert.deepEqual([webp.toString("latin1", 12, 16), webp.readUInt16LE(26) & 0x3fff, webp.readUInt16LE(28) & 0x3fff], ["VP8 ", ...size], `area-${name}.webp`);
    }
    assert.ok(css.includes(`.folder:has([value=${id}]:checked) [data-area=${id}]`), `the tab ${id} opens nothing`);
  }
});

test("On a phone the app is shown at phone width, and nothing is hidden for good", () => {
  const size = (f) => { const b = readFileSync(join(OUT, f)); return `${b.readUInt16LE(26) & 0x3fff} ${b.readUInt16LE(28) & 0x3fff}`; }; let seen = 0;
  each((p) => attrs(p.html, /<figure class="shot"([\s\S]*?)<img/g).map((f) => {
    if (f.startsWith(" data-wide")) return null;
    // Whole screens, 860 wide. A piece of a wide window is cut off on the right.
    const narrow = [...f.matchAll(/<source media="\(max-width: 640px\)[^"]*" srcset="([^"]+)" width="(\d+)" height="(\d+)">/g)]; seen += narrow.length;
    return narrow.length === 2 && narrow.every(([, file, w, h]) => w === "860" && size(file) === `${w} ${h}`) ? null : `no picture for phones: ${f.slice(0, 120)}`;
  }));
  assert.ok(seen > 20);
  // Footer and contract are folded by the script on a phone. The pages carry them open, for search engines and without a script.
  each((p) => attrs(p.html, /<details([^>]*data-fold[^>]*)>/g).every((d) => d.includes(" open")) && (p.html.match(/data-fold/g) ?? []).length >= 6 ? null : "a list starts folded");
  // iOS zooms into a page when a field has smaller letters.
  assert.match(readFileSync(new URL("../src/next/site.css", import.meta.url), "utf8"), /\.win input, \.win textarea, \.quick > input \{ font-size: 16px; \}/);
});

test("The home page says what the app is and shows it before anything else", () => {
  const main = html("/").slice(html("/").indexOf("<main")), at = (x) => { const i = main.indexOf(x); assert.ok(i > 0, x); return i; };
  assert.match(text(/<p class="lead">([\s\S]*?)<\/p>/.exec(main)[1]), /^Based Notes replaces the apps/);
  const order = ["<h1", "data-waitlist", "data-demo=", "It replaces seven apps", "Give work to an agent", 'class="folder"', "What is different here", "data-contract", "Who it is for", "Free for you."].map(at);
  assert.deepEqual(order, order.toSorted((x, y) => x - y));
});

test("The site addresses people and companies without presenting the company roadmap as shipped", () => {
  const home = text(html("/")), crm = text(html("/crm/")), macro = text(html("/compare/macro/"));
  assert.match(home, /Personal/);
  assert.match(home, /Freelancers and founders/);
  assert.match(home, /Small teams/);
  assert.match(home, /Team features are still in testing/);
  assert.match(home, /Compare Based with Macro/);
  assert.match(crm, /weighted forecasts/i);
  assert.match(crm, /Team-specific mail and agent connections/);
  assert.match(crm, /still need work/);
  assert.match(macro, /not a release promise/);
  assert.match(macro, /Team-wide connection and permission work is planned/);
});

test("The pen never replaces the printed words", () => {
  const h1 = (path) => text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(pages.find((p) => p.path === path).html)[1]).replace(/ (?=[.,])/g, "");
  assert.equal(h1("/"), "Replace seven apps with one workspace.");
  assert.equal(h1("/self-hosting/"), "Your office is on someone else's computer.");
  each((p) => attrs(p.html, /<i class="hand" data-pen="[^"]+"([^>]*)>/g).map((x) => x.includes('aria-hidden="true"') ? null : "a correction is read out twice"));
});

test("Guides name their sources, and other apps come before Based", () => {
  const guides = pages.filter((p) => /^\/guides\/.+/.test(p.path)); assert.equal(guides.length, 8);
  for (const g of guides) assert.ok(attrs(/<ul class="src">([\s\S]*?)<\/ul>/.exec(g.html)[1], /href="(https:[^"]+)"/g).length >= 2, g.path);
  const rows = attrs(guides.find((p) => p.path.includes("notion")).html, /<th scope="row">([^<]+)<\/th>/g);
  assert.equal(rows.indexOf("Based"), 5);
});

test("The counted reviews add up, and every comparison that uses them says how they were counted", () => {
  const guide = pages.find((p) => p.path === "/guides/app-complaints/").html;
  const rows = [...guide.matchAll(/(\d+) \((\d+)%\)/g)]; assert.equal(rows.length, 9);
  for (const [, n, share] of rows) assert.equal(Math.round(n / 528 * 100), Number(share));
  const used = pages.filter((p) => /^\/compare\/.+/.test(p.path) && p.html.includes("What unhappy")); assert.equal(used.length, 5);
  for (const p of used) {
    assert.ok(p.html.includes('href="/guides/app-complaints/">How they were counted'), p.path);
    const total = Number(/Counted in (\d+) App Store reviews/.exec(p.html)[1]);
    for (const [, n, of] of p.html.matchAll(/(\d+) of (\d+)<\/td>/g)) assert.ok(Number(of) === total && Number(n) <= total && total >= 20, p.path);
  }
});

test("Both fonts come with their licence", () => {
  const files = readdirSync(join(OUT, "assets"));
  for (const f of ["display", "pen"]) { assert.ok(files.some((x) => new RegExp(`^${f}\\.\\w+\\.woff2$`).test(x)), f); assert.match(readFileSync(join(OUT, "assets", `${f}-OFL.txt`), "utf8"), /SIL OPEN FONT LICENSE/i); }
});

test("The script is one valid file without imports, also in the preview", () => {
  const js = readdirSync(join(OUT, "assets")).find((f) => f.endsWith(".js"));
  for (const src of [bundle(), readFileSync(join(OUT, "assets", js), "utf8")]) { assert.doesNotMatch(src, /^\s*(import|export)\s/m); new vm.Script(src); }
  assert.ok(Buffer.byteLength(bundle()) < 120_000, "the script stays below 120 KB");
  const dir = mkdtempSync(join(tmpdir(), "based-preview-"));
  try { preview(dir); const html = readFileSync(join(dir, "index.html"), "utf8"); assert.equal(attrs(html, /<template data-page="([^"]+)"/g).length, PAGES.length - 1); assert.doesNotMatch(html, /(?:src|href)="\/(?!\/|api\/)/); } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("The demo draws every screen and changes only its own copy", () => {
  for (const id of Object.keys(SCREENS)) { const s = world(); s.uid = "t"; s.screen = id; s.bare = ""; assert.match(app(s), /class="a-main"/, id); }
  const a = world(), b = world(); a.uid = b.uid = "t";
  act(a, "allow", a.runs.find((r) => r.status === "needs").id, null);
  assert.equal(a.runs.filter((r) => r.status === "needs").length, b.runs.filter((r) => r.status === "needs").length - 1);
  assert.deepEqual(b.runs, world().runs);
});

test("The calendar page shows what the parser of the app makes of each sentence", () => {
  const { parseQuickEntry } = parse(quickEntry()), day = (ms) => new Date(ms).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).replace(",", ""), time = (ms) => new Date(ms).toTimeString().slice(0, 5);
  const main = text(pages.find((p) => p.path === "/calendar/").html);
  for (const [sentence, title, when, more] of SENTENCES) {
    const r = parseQuickEntry(sentence, new Date(2027, 0, 11, 9, 40)), span = `${time(r.startMs)} to ${time(r.endMs)}`, rule = r.recurrence;
    assert.equal(r.title, title, sentence);
    if (rule) assert.equal(when, `Every ${day(r.startMs).split(" ")[0]} until ${day(new Date(`${rule.until}T12:00`).getTime()).split(" ").slice(1).join(" ")}, ${span}`); else assert.equal(when, `${day(r.startMs)}, ${span}`);
    assert.equal(more?.toLowerCase(), r.location ? `at ${r.location.toLowerCase()}` : r.calendar ? `in the calendar ${r.calendar}` : undefined, sentence);
    assert.ok(main.includes(title) && main.includes(when), `${sentence} is missing on the page`);
  }
});

test("Comparisons say on both sides what they mean, also without the pen", () => {
  each((p) => attrs(p.html, /<div class="gp"[^>]*>([\s\S]*?)<\/div><\/div><\/section>/g).flatMap((g) => g.split('<div role="row">').slice(1)).map((row) => /\w/.test(text(row.split('role="cell">')[1] ?? "")) ? null : `a gap without a way around it: ${text(row).slice(0, 50)}`));
  each((p) => attrs(p.html, /(<td[^>]*class="mx-m"[^>]*>[\s\S]*?<\/td>)/g).map((c) => text(c) ? null : "a tick or a cross that a screen reader can't read"));
  const db = pages.find((p) => p.path === "/databases/").html;
  assert.equal(VIEW_NAMES.length, 10); for (const v of VIEW_NAMES) assert.ok(db.includes(`<h3>${v}</h3>`), v);
});

test("The four small examples do what the paragraph next to them says", () => {
  const go = (kind, ...steps) => { const m = MINIS[kind]; return m.draw(steps.reduce((s, [n, a]) => m.act(s, n, a), m.start())); };
  assert.match(go("rollup"), /€4,200/); assert.match(go("rollup", ["link", "2"]), /€4,850/); assert.match(go("rollup", ["link", "0"], ["link", "1"]), /€0/);
  assert.match(go("fill", ["ask"], ["pick", "3"], ["take"]), /3 values filled in/); assert.match(go("fill", ["ask"], ["drop"]), /The column is empty/);
  assert.match(go("history", ["see", "2"]), /3 blocks differ from now/); assert.match(go("history", ["see", "2"], ["restore"]), /before restore/); assert.equal(go("history", ["see", "2"], ["restore"], ["undo"]), go("history", ["see", "2"]));
  assert.match(go("issue", ["close"]), /Close this issue\?/); assert.match(go("issue", ["close"], ["no"]), /In progress/); assert.match(go("issue", ["close"], ["yes"]), /Closed on GitHub/);
});

test("Every page stands on a coloured desk, and the browser frame has the same colour", () => {
  const css = readFileSync(new URL("../src/next/site.css", import.meta.url), "utf8");
  for (const [t, [light, dark]] of Object.entries(DESK)) assert.deepEqual(attrs(css, new RegExp(`--${t}: (#\\w{6});`, "g")), [light, dark], `${t} differs between look.mjs and site.css`);
  each((p) => /<body[^>]* data-tone="(\w+)"/.exec(p.html)?.[1] === tone(p.path) && DESK[tone(p.path)] ? null : "has no colour");
  each((p) => attrs(p.html, /<meta name="theme-color" content="([^"]+)"/g).join() === DESK[tone(p.path)].join() ? null : "browser frame has another colour");
});

test("Drawings exist, are used and stay out of the way of a screen reader", () => {
  for (const n of NAMES) assert.match(art(n), /^<svg[^>]* aria-hidden="true"/, n);
  for (const p of PAGES) if (drawing(p.path)) assert.ok(NAMES.includes(drawing(p.path)), p.path);
  each((p) => p.html.includes("<!--art-->") ? "the place for the drawing is still empty" : null);
  const files = ["lib/look.mjs", "lib/html.mjs", "lib/paper.mjs", "lib/pairs.mjs", "pages/home.mjs", "pages/product.mjs", "pages/more.mjs"].map((f) => readFileSync(new URL(`../src/next/${f}`, import.meta.url), "utf8")).join();
  assert.deepEqual(NAMES.filter((n) => !files.includes(`"${n}"`)), [], "drawn but shown nowhere");
});

test("One mark everywhere: header, footer, browser tab and the files for others", () => {
  const outline = attrs(MARK, /\sd="([^"]+)"/g);
  assert.ok(outline.length > 3);
  each((p) => { const brand = /<a class="brand"[^>]*aria-label="Based Notes, home"[^>]*>([\s\S]*?)<\/a>/.exec(p.html)?.[1]; return brand && outline.every((d) => brand.includes(d)) ? null : "brand missing or drawn differently"; });
  each((p) => (p.html.split(outline.at(-1)).length === 3 ? null : "the mark belongs in the header and at the end of the footer"));
  for (const f of ["mark.svg", "mark-dark.svg"]) assert.ok(outline.every((d) => readFileSync(join(OUT, f), "utf8").includes(d)), `${f} shows another mark`);
});

test("Tab icons bring their own background and get a new address with every new picture", () => {
  const links = (h) => attrs(h, /<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g), want = links(readFileSync(join(OUT, "index.html"), "utf8"));
  assert.equal(want.length, 3);
  each((p) => links(p.html).join() === want.join() ? null : "other icons than the home page");
  for (const f of want) {
    const [, sum] = /^\/assets\/(?:tab|touch)\.([0-9a-f]{10})\.(?:svg|png)$/.exec(f);
    assert.equal(createHash("sha256").update(readFileSync(join(OUT, f))).digest("hex").slice(0, 10), sum, f);
  }
  // Safari ignores prefers-color-scheme inside an icon: a bare black B would vanish in its dark address bar.
  const svg = readFileSync(join(OUT, "favicon.svg"), "utf8");
  assert.match(svg, /<rect width="100" height="100"[^>]*fill="#FFFFFF"/); assert.doesNotMatch(svg, /prefers-color-scheme/);
  // Asked for by name, without reading the page.
  assert.equal(readFileSync(join(OUT, "favicon.ico")).readUInt16LE(2), 1);
  assert.equal(readFileSync(join(OUT, "apple-touch-icon.png")).readUInt32BE(16), 180);
});

test("The key for IndexNow lies where Bing looks for it", () => {
  const [key] = readdirSync(OUT).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
  assert.equal(readFileSync(join(OUT, key), "utf8"), key.slice(0, -4));
});

/** The app's own register, read as text: id of an entry to the keys it names. */
function register() {
  const src = (f) => readFileSync(new URL(`../../../${f}`, import.meta.url), "utf8");
  const shared = Object.fromEntries([...src("packages/ui/src/actionKeys.ts").matchAll(/^ {2}(\w+): "([^"]+)",$/gm)].map((m) => [m[1], m[2]]));
  const out = {};
  for (const line of src("apps/web/src/shell/keymap.ts").split("\n")) {
    const on = /\bon\("([\w.]+)", "(\w+)"/.exec(line), id = on?.[1] ?? /\{ id: "([\w.]+)"/.exec(line)?.[1];
    if (!id) continue;
    const keys = /\bkeys: (?:"((?:[^"\\]|\\.)*)"|ACTION_KEYS\.(\w+)|(ALLOW))/.exec(line);
    out[id] = keys ? keys[1]?.replace(/\\(.)/g, "$1") ?? (keys[3] ? `${shared.allow} / ${shared.allowAlways}` : shared[keys[2]]) : shared[on?.[2]];
  }
  return out;
}
const SIGN = { Mod: "⌘", Shift: "⇧", Alt: "⌥", Enter: "↵", Backspace: "⌫" };
/** "Mod+Shift+L" as a Mac writes it: ⇧⌘L. */
const mac = (k) => { const p = k.split(/\+(?=.)/), last = p.pop(); return ["Alt", "Shift", "Mod"].filter((m) => p.includes(m)).map((m) => SIGN[m]).join("") + (SIGN[last] ?? last); };

test("Every key on the website is the key in the app", () => {
  const reg = register(), bad = [];
  const has = (ids, want, where) => {
    const l = ids.split(" ").flatMap((id) => { if (!reg[id]) bad.push(`${where}: ${id} is not in the app's register`); return (reg[id] ?? "").split(" / "); })
      .flatMap((k) => k.includes("–") ? ["…", ..."123456789".slice(k[0] - 1, k.at(-1))] : mac(k).split(" "));
    if (!want.split(" ").every((k) => l.includes(k))) bad.push(`${where}: shows ${want}, the app has ${l.join(", ")}`);
  };
  for (const [group, rows] of KEYS) for (const [name, keys, ids] of rows) has(ids, keys, `${group}, ${name}`);
  for (const [area, keys] of Object.entries(MAP)) for (const [k, [name, ids]] of Object.entries(keys)) {
    assert.ok(ROWS.some((r) => r.includes(k)), `${area}: no key ${k} on the drawn keyboard`);
    has(ids, k === "=" ? "+" : k.toUpperCase(), `${area}, ${name}`);
  }
  assert.deepEqual(bad, []);
  // The buttons of the small demo carry the same ones.
  const w = { ...world(), palette: null }, html = Object.keys(SCREENS).map((x) => app({ ...w, screen: x })).join("");
  for (const [label, id] of [["Allow", "approval.allow"], ["Deny", "approval.deny"], ["Archive", "list.done"], ["Make a task", "mail.task"], ["Assign to agent", "mail.assign"], ["Retry", "team.run"]]) {
    const seen = new Set(attrs(html, new RegExp(`>${label}<kbd>([^<]+)</kbd>`, "g")));
    if (label !== "Retry") assert.ok(seen.size, `${label} has no key in the demo`);
    for (const k of seen) assert.ok(reg[id].split(" / ").includes(k), `${label} shows ${k}, the app has ${reg[id]}`);
  }
});

test("The demo takes steps back one by one, also after the message is gone", () => {
  const s = world(); s.screen = "mail"; const [a, b] = s.mails.map((m) => m.id);
  act(s, "archive", a); act(s, "archive", b); act(s, "hush", s.toast);
  act(s, "undo"); assert.deepEqual([a, b].map((id) => !!s.mails.find((m) => m.id === id).archived), [true, false]);
  act(s, "undo"); assert.ok(s.mails.every((m) => !m.archived)); assert.deepEqual(act(s, "undo"), []);
});

test("The demo lets nobody allow a mail they have not opened", () => {
  const s = world(); act(s, "arrive", "reply");
  for (const screen of ["home", "inbox"]) {
    s.screen = screen; const html = app(s);
    assert.ok(html.includes('data-do="allow:wiki"') && html.includes('data-do="run:reply"')); assert.ok(!html.includes('data-do="allow:reply"'), screen);
    assert.equal(asked(s).id, "wiki");
  }
  act(s, "run", "reply"); assert.equal(s.screen, "agents"); assert.equal(asked(s).id, "reply"); assert.ok(app(s).includes('data-do="allow:reply"'));
});
