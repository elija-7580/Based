// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Building blocks of the pages: frame with header and footer, picture, demo window, tables, questions.
// Pages (pages/*.mjs) are plain objects; scripts/build-next.mjs turns them into files.
import { world } from "../demo/world.mjs";
import { MINIS } from "../demo/minis.mjs";
import { app, circle, esc } from "../demo/views.mjs";
import { MARK } from "./brand.mjs";
import { NAME, PRICE } from "./facts.mjs";
import { art } from "./ink.mjs";
import { DESK, drawing, tone } from "./look.mjs";

export { circle, esc };
export const SITE = "https://basednotes.app";
export const GITHUB = "https://github.com/elija-7580/Based";
export const SPONSORS = "https://github.com/sponsors/elija-7580";
/** Word for word what server/waitlist.mjs stores with an address. */
export const CONSENT = "We only use your email to confirm this and to tell you when the beta opens. Unsubscribe any time.";

/** Fonts of the page, with their hash filled in by build-next.mjs. */
export const FONTS = { display: "/fonts/display.woff2", pen: "/fonts/pen.woff2" };

/** Every page in the menus, with the line that stands under its name. */
export const NAV = {
  Product: [
    ["Agents and work", [["/agents/", "Agents", "They do the work, you decide"], ["/tasks/", "Tasks and projects", "List, board, Gantt, GitHub issues"], ["/mcp/", "MCP", "Claude, ChatGPT and Cursor in your workspace"], ["/integrations/", "Integrations", "Accounts, models and tools"]]],
    ["Your workspace", [["/notes/", "Notes and docs", "Pages with blocks and links"], ["/databases/", "Databases", "One table, ten views"], ["/drive/", "Drive", "Files, folders, PDF search"], ["/crm/", "People and CRM", "Contacts, companies, follow-ups"]]],
    ["Your day", [["/mail/", "Mail", "Gmail, iCloud, Fastmail, any IMAP"], ["/calendar/", "Calendar", "Type an event as a sentence"], ["/meetings/", "Meetings", "Transcript, summary, tasks"], ["/mobile/", "iPhone and Watch", "Ideas and approvals on the go"]]],
  ],
  Compare: [
    ["Workspaces", [["/compare/notion/", "Notion"], ["/compare/evernote/", "Evernote"], ["/compare/macro/", "Macro"], ["/compare/appflowy/", "AppFlowy"], ["/compare/anytype/", "Anytype"], ["/compare/obsidian/", "Obsidian"]]],
    ["Work, mail and calendar", [["/compare/linear/", "Linear"], ["/compare/plane/", "Plane"], ["/compare/multica/", "Multica"], ["/compare/superhuman/", "Superhuman Mail"], ["/compare/busycal/", "BusyCal"], ["/compare/fantastical/", "Fantastical"], ["/compare/things/", "Things"]]],
  ],
  Resources: [
    ["Start", [["/import/", "Import your data", "Notion, Obsidian and 13 more"], ["/leaving-notion/", "Leaving Notion", "How the move works, step by step"], ["/self-hosting/", "Self-hosting", "Docker on your own server"], ["/docs/", "Docs", "Install, connect, back up"]]],
    ["Guides", [["/guides/app-complaints/", "What people hate about their apps", "528 bad reviews, sorted"], ["/guides/apps-without-subscription/", "Apps without a subscription", "Notes, tasks and calendar"], ["/guides/notes-without-ai/", "Notes apps without AI", "Where the switch is"], ["/guides/too-many-apps/", "Too many apps", "Count your errands, then merge"], ["/guides/ai-email-approval/", "AI that asks before it sends", "Three ways to set it up"], ["/guides/local-ai/", "Local AI for mail and notes", "With Ollama on your machine"], ["/guides/self-hosted-notion-alternatives/", "Self-hosted Notion alternatives", "Six of them, with licences"], ["/guides/open-source-workspaces/", "Open source workspaces", "Mail, tasks and docs in one"]]],
    ["About", [["/security/", "Security", "What leaves your server"], ["/keyboard/", "Keyboard", "Every shortcut on one page"], ["/roadmap/", "Roadmap", "What works, what comes next"], ["/inspirations/", "Inspirations", "The products I learned from"], ["/manifesto/", "Manifesto", "Why I build this"], ["/faq/", "Questions", "Short answers"]]],
  ],
};
const FOOT = [
  ["Product", [["/workspace/", "Overview"], ["/agents/", "Agents"], ["/tasks/", "Tasks and projects"], ["/notes/", "Notes and docs"], ["/databases/", "Databases"], ["/mail/", "Mail"], ["/calendar/", "Calendar"], ["/meetings/", "Meetings"], ["/crm/", "People and CRM"], ["/drive/", "Drive"], ["/mobile/", "iPhone and Watch"]]],
  ["Under the hood", [["/self-hosting/", "Self-hosting"], ["/security/", "Security"], ["/mcp/", "MCP server"], ["/integrations/", "Integrations"], ["/keyboard/", "Keyboard"], ["/import/", "Import"], ["/docs/", "Docs"], ["/docs/install/", "Install the server"], ["/docs/connect/", "Connect your devices"], ["/docs/agents/", "Agents on the server"], ["/docs/backups/", "Backups and updates"]]],
  ["Compare", [["/compare/", "All comparisons"], ["/compare/notion/", "Notion"], ["/compare/macro/", "Macro"], ["/compare/linear/", "Linear"], ["/compare/multica/", "Multica"], ["/compare/plane/", "Plane"], ["/compare/appflowy/", "AppFlowy"], ["/compare/anytype/", "Anytype"]]],
  ["More to compare", [["/compare/obsidian/", "Obsidian"], ["/compare/superhuman/", "Superhuman Mail"], ["/compare/busycal/", "BusyCal"], ["/compare/things/", "Things"], ["/compare/evernote/", "Evernote"], ["/compare/fantastical/", "Fantastical"], ["/leaving-notion/", "Leaving Notion"], ["/inspirations/", "Inspirations"]]],
  ["Guides", [["/guides/", "All guides"], ["/guides/app-complaints/", "What people hate about their apps"], ["/guides/apps-without-subscription/", "Apps without a subscription"], ["/guides/notes-without-ai/", "Notes apps without AI"], ["/guides/too-many-apps/", "Too many apps"], ["/guides/ai-email-approval/", "AI that asks before it sends"], ["/guides/local-ai/", "Local AI for mail and notes"], ["/guides/self-hosted-notion-alternatives/", "Self-hosted Notion alternatives"], ["/guides/open-source-workspaces/", "Open source workspaces"]]],
  ["Based", [["/beta/", "Private beta"], ["/pricing/", "Pricing"], ["/roadmap/", "Roadmap"], ["/manifesto/", "Manifesto"], ["/faq/", "Questions"], [GITHUB, "GitHub"], [SPONSORS, "Sponsor Based"], ["/privacy/", "Privacy"], ["/imprint/", "Imprint"]]],
];

const link = ([href, name, line]) => `<a href="${href}">${name}${line ? `<span>${line}</span>` : ""}</a>`;
const menu = (name) => `<details class="mn" name="menu"><summary>${name}</summary><div class="mn-p c${NAV[name].length}">${NAV[name].map(([h, l]) => `<div><h5>${h}</h5>${l.map(link).join("")}</div>`).join("")}${name === "Compare" ? `<div><a href="/compare/">All comparisons</a></div>` : ""}</div></details>`;

/** Mark and name as they stand on a letterhead: the mark as tall as the two lines next to it. */
export const lockup = () => `${MARK}<span>${NAME.full.replace(" ", "<br>")}</span>`;

const header = () => `<header class="top"><div class="wrap top-in">
<a class="brand" href="/" aria-label="${NAME.full}, home">${lockup()}</a>
<nav aria-label="Main">${menu("Product")}${menu("Compare")}${menu("Resources")}<a href="/pricing/">Pricing</a></nav>
<div class="top-r"><a class="btn" href="/beta/">Join the waitlist</a>
<details class="burger"><summary aria-label="Menu"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 6.5h14"/><path d="M3 13.5h14"/></svg></summary><div class="bg-p">${Object.entries(NAV).map(([n, g]) => `<details><summary>${n}</summary><div>${g.flatMap(([, l]) => l).map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</div></details>`).join("")}<a href="/pricing/">Pricing</a><a href="${GITHUB}">GitHub</a></div></details></div>
</div></header>`;

/** Asks once whether the visit may be counted (client/visits.mjs). Without JavaScript there is nothing to count and nothing to ask. */
const visits = `<aside class="vis sheet" data-visits aria-label="Privacy settings" hidden><p>May I count your visit? Anonymous, on my own server, no cookies. <a href="/privacy/#analytics">Details</a></p><div><button class="btn" type="button" data-yes>Allow</button><button class="btn" type="button" data-no>No thanks</button></div></aside>`;

/** The lists are open; on a phone client/site.mjs folds them ([data-fold]).
    At the end of the page the mark is the first letter of the name, and it is already leaving. */
const footer = () => `<footer class="foot"><div class="wrap"><div class="foot-c">${FOOT.map(([h, l]) => `<details open data-fold><summary><h2>${h}</h2></summary><ul>${l.map((x) => `<li${x[0] === SPONSORS ? ' id="support"' : ""}>${link(x)}</li>${x[0] === "/privacy/" ? `<li hidden><button type="button" data-visits-again>Privacy settings</button></li>` : ""}`).join("")}</ul></details>`).join("")}</div>
<div class="foot-b"><p>${NAME.full} is made in Vienna by Elija Friedrich-Ulrich. Open source under the AGPL-3.0. Product names on this site belong to their owners; Based is not affiliated with any of them.</p><p><a href="mailto:hello@basednotes.app">hello@basednotes.app</a></p></div><a class="foot-l" href="/">${MARK}<span class="sr">${NAME.full}, home</span><span aria-hidden="true">${NAME.full.slice(1)}</span></a></div></footer>`;

/** Waitlist form. `blue`: the one blue button of a page. */
export const join = ({ blue = true, id = "" } = {}) => `<form class="join" data-waitlist${id ? ` id="${id}"` : ""} novalidate><label class="sr" for="email-${id || "a"}">Email</label><input type="email" id="email-${id || "a"}" name="email" placeholder="you@example.com" autocomplete="email" required><input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true"><button class="btn big${blue ? " primary" : ""}" type="submit">Join the waitlist</button><p class="note" aria-live="polite">${CONSENT}</p></form>`;

/** The closing band of every page: the one place that waits for the reader, so it is blue. */
const end = (h = "Sign here.") => `<section class="end"><div class="wrap"><h2>${h}</h2><div><p class="end-p">The beta isn't open yet. You get a confirmation now, and another mail when it opens for you.</p>${join({ blue: false, id: "end" })}</div>${art("wait")}</div></section>`;

/** Areas with a column of their own next to the sidebar. A crop starts after both. */
const COLUMN = new Set(["agents", "runs", "squads", "tasks", "tasks-board", "tasks-gantt", "graph", "mail", "calendar", "call", "person", "project"]);
/** Height of the pictures from the app at phone width (860 wide, whole screens). On a phone they take the place of the
    window, because a piece of a wide window is cut off on the right. Without one the picture is left out there. */
const PHONE = { agents: 1499, calendar: 1664, call: 1244, database: 1500, graph: 928, home: 1499, mail: 1499, person: 1310, project: 1529, search: 1500, squads: 1439 };
/** App picture (sample data), light and dark, two sizes. `crop`: part of the window, readable in a narrow column. */
export function shot(name, alt, { crop, y = 0, eager, sizes, cap } = {}) {
  const [x, w] = COLUMN.has(name) ? [-34.1, 151.7] : [-18.8, 178];
  const set = (t) => `/shots/${name}-${t}-1360.webp 1360w, /shots/${name}-${t}.webp 2720w`;
  const sz = sizes ?? (crop ? "(max-width: 960px) 160vw, 1160px" : "(max-width: 1240px) 94vw, 1160px");
  const small = PHONE[name], ph = small ? `<source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="/shots/${name}-phone-dark.webp" width="860" height="${small}"><source media="(max-width: 640px)" srcset="/shots/${name}-phone-light.webp" width="860" height="${small}">` : "";
  return `<figure class="shot"${small ? "" : " data-wide"}><picture class="window${crop ? " crop" : ""}"${crop ? ` style="--x:${x}%;--y:${y}%;--w:${w}%"` : ""}>${ph}<source media="(prefers-color-scheme: dark)" srcset="${set("dark")}" sizes="${sz}"><img src="/shots/${name}-light-1360.webp" srcset="${set("light")}" sizes="${sz}" width="1360" height="850" alt="${esc(alt)}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async"></picture>${cap ? `<figcaption class="cap">${cap}</figcaption>` : ""}</figure>`;
}
export const phone = (name, alt, label) => `<picture class="window phone" data-label="${label}"><source media="(prefers-color-scheme: dark)" srcset="/shots/phone-${name}-dark.webp"><img src="/shots/phone-${name}-light.webp" width="780" height="1520" alt="${esc(alt)}" loading="lazy" decoding="async"></picture>`;

let uid = 0;
/** The usable copy of the app. The first state is drawn here, client/demo.mjs takes over from it. */
export function demo(screen = "home", { bare, view, short, label } = {}) {
  const s = world(); s.uid = `d${++uid}`; s.screen = screen; s.bare = bare ? screen : "";
  if (view) { s.tasksView = view; s.dbView = view; }
  return `<div class="win${short ? " short" : ""}" data-demo="${s.uid}" data-screen="${screen}"${bare ? " data-bare" : ""}${view ? ` data-view="${view}"` : ""} role="group" aria-label="${label ?? "Small copy of Based you can use, with sample data"}">${app(s)}</div>`;
}

/** A small usable example in place of a picture (demo/minis.mjs). */
export const mini = (kind, label) => `<div class="mi" data-mini="${kind}" role="group" aria-label="${label}" tabindex="-1">${MINIS[kind].draw(MINIS[kind].start())}</div>`;

export const sec = (h2, p, inner = "", { cls = "", id = "" } = {}) => `<section class="band ${cls}"${id ? ` id="${id}"` : ""}><div class="wrap"><div class="head"><h2>${h2}</h2>${p ? `<p>${p}</p>` : ""}</div>${inner}</div></section>`;
export const split = (h2, text, media, { flip, link: l } = {}) => `<section class="band"><div class="wrap split${flip ? " flip" : ""}"><div class="copy"><h2>${h2}</h2>${[].concat(text).map((t) => `<p>${t}</p>`).join("")}${l ? `<a class="more" href="${l[0]}">${l[1]}</a>` : ""}</div>${media}</div></section>`;
export const cols = (items, two) => `<div class="cols${two ? " two" : ""}">${items.map(([h, p, href]) => `<div><h3>${href ? `<a href="${href}">${h}</a>` : h}</h3><p>${p}</p></div>`).join("")}</div>`;
export const lines = (rows) => `<dl class="lines">${rows.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("")}</dl>`;
export const table = (head, rows, { caption, cmp, cls } = {}) => `<div class="scroll"><table class="tbl${cmp || cls ? " cmp" : ""}${cls ? ` ${cls}` : ""}">${caption ? `<caption>${caption}</caption>` : ""}<thead><tr>${head.map((h) => `<th scope="col">${h || `<span class="sr">Topic</span>`}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr><th scope="row">${r[0]}</th>${r.slice(1).map((c, i) => `<td data-h="${esc(head[i + 1])}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
/** What works today, with the same circle the app uses. */
export const status = (rows) => { const W = { done: "Works", working: "In testing", open: "Planned", stopped: "Not planned" }; return `<dl class="lines st-l">${rows.map(([a, b, s, w]) => `<div><dt>${a}</dt><dd>${b}</dd><dd class="st-w2">${circle(s)}${w ?? W[s]}</dd></div>`).join("")}</dl>`; };
/** Questions, the headline on the left. `first`: opens straight after the page head, with the first answer open. */
export const faq = (list, { h = "Questions", first } = {}) => `<section class="band qa${first ? " flush" : ""}"><div class="wrap"><div class="head"><h2>${h}</h2></div><div class="faq">${list.map(([q, a], i) => `<details${first && !i ? " open" : ""}><summary><h3>${q}</h3></summary><div>${a.startsWith("<") ? a : `<p>${a}</p>`}</div></details>`).join("")}</div></div></section>`;
/** Links to pages as tiles, each in the colour and with the drawing of the page it leads to. */
export const paths = (list) => `<ul class="paths">${list.map(([href, h, p]) => `<li data-tone="${tone(href)}"><div><h3><a href="${href}">${h}</a></h3><p>${p}</p></div>${art(drawing(href) ?? (href.startsWith("/docs/") ? "notes" : "run"))}</li>`).join("")}</ul>`;
export const next = (list) => `<section class="band"><div class="wrap"><div class="head"><h2>Keep reading</h2></div>${paths(list)}</div></section>`;
/** Stands for the drawing of the page until main() knows which page it is. */
const ART = "<!--art-->";
/** Page opening: the headline over the whole width, below it what the page answers. `side`: a paper next to the text. */
export const open = (h1, lead, { btns = [["/beta/", "Join the waitlist", true]], side = "", by = "" } = {}) => `<div class="desk desk-h"><div class="wrap page-h${side ? " with" : " drawn"}"><h1>${h1}</h1><div><p class="lead">${lead}</p>${by ? `<p class="by">${by}</p>` : ""}${btns.length ? `<div class="btns">${btns.map(([h, t, b]) => `<a class="btn big${b ? " primary" : ""}" href="${h}">${t}</a>`).join("")}</div>` : ""}</div>${side || ART}</div></div>`;
export const stage = (inner) => `<section class="band flush"><div class="wide">${inner}</div></section>`;

const strip = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').trim();
export const text = strip;
const ORG = { "@type": "Organization", "@id": `${SITE}/#org`, name: NAME.full, url: `${SITE}/`, logo: `${SITE}/mark.svg`, email: "hello@basednotes.app", sameAs: [GITHUB], founder: { "@id": `${SITE}/#elija` }, address: { "@type": "PostalAddress", addressLocality: "Vienna", addressCountry: "AT" } };

const AUTHOR = { "@type": "Person", "@id": `${SITE}/#elija`, name: "Elija Friedrich-Ulrich", url: `${SITE}/manifesto/` };
/** The app in one line, for pages that don't describe it in full. */
const APP = { "@type": "SoftwareApplication", "@id": `${SITE}/#app`, name: NAME.full, url: `${SITE}/` };

function structured(p, image) {
  const url = SITE + p.path, g = [], whole = p.path === "/" || p.app;
  g.push(ORG, AUTHOR, { "@type": "WebSite", "@id": `${SITE}/#site`, url: `${SITE}/`, name: NAME.full, alternateName: NAME.short, publisher: { "@id": `${SITE}/#org` }, inLanguage: "en" });
  if (whole) g.push({ "@type": "SoftwareApplication", "@id": `${SITE}/#app`, name: NAME.full, alternateName: NAME.short, url: `${SITE}/`, applicationCategory: "BusinessApplication", operatingSystem: "macOS 13 or later, Web, Docker", offers: { "@type": "Offer", price: "0", priceCurrency: "USD", description: PRICE.line }, license: "https://www.gnu.org/licenses/agpl-3.0.html", author: { "@id": `${SITE}/#org` }, description: p.path === "/" ? p.description : undefined });
  g.push({ "@type": p.path === "/faq/" ? "FAQPage" : p.article ? "TechArticle" : "WebPage", "@id": url, url, name: p.title, headline: p.article ? p.title : undefined, description: p.description, inLanguage: "en", dateModified: p.date, isPartOf: { "@id": `${SITE}/#site` }, about: p.about === false ? undefined : whole ? { "@id": `${SITE}/#app` } : p.about ? [APP, { "@type": "SoftwareApplication", ...p.about }] : APP,
    ...(p.article ? { author: { "@id": `${SITE}/#elija` }, publisher: { "@id": `${SITE}/#org` }, image: SITE + image } : {}), ...(p.path === "/faq/" ? { mainEntity: questions(p.faq) } : {}) });
  if (p.crumbs) g.push({ "@type": "BreadcrumbList", itemListElement: [["/", "Based"], ...p.crumbs, [p.path, p.name]].map(([h, n], i) => ({ "@type": "ListItem", position: i + 1, name: n, item: SITE + h })) });
  if (p.faq && p.path !== "/faq/") g.push({ "@type": "FAQPage", mainEntity: questions(p.faq) });
  return `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": g }).replace(/</g, "\\u003c")}</script>`;
}
const questions = (l) => l.map(([q, a]) => ({ "@type": "Question", name: strip(q), acceptedAnswer: { "@type": "Answer", text: strip(a) } }));

const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** The line under the header, like on a letterhead: where this page is filed and from when it is. */
const letterhead = (p) => p.path === "/" ? "" : `<div class="desk"><div class="wrap crumb"><nav aria-label="Breadcrumb"><ol>${[["/", "Based"], ...(p.crumbs ?? [])].map(([h, n]) => `<li><a href="${h}">${n}</a></li>`).join("")}<li aria-current="page">${p.name}</li></ol></nav>${p.index === false ? "" : `<p>As of <time datetime="${p.date}">${day(p.date)}</time></p>`}</div></div>`;

/** What stands inside <main>. */
export const main = (p) => `${letterhead(p)}${p.body.replace(ART, drawing(p.path) ? `<div class="fig">${art(drawing(p.path))}</div>` : "")}${p.faq && p.path !== "/faq/" ? faq(p.faq) : ""}${p.next ? next(p.next) : ""}${p.end === false ? "" : end(p.end)}`;

export function document(p, { css, js, og, icons }) {
  const url = SITE + p.path;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}">
${p.index === false ? `<meta name="robots" content="noindex">` : `<link rel="canonical" href="${url}">`}
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="${DESK[tone(p.path)][0]}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${DESK[tone(p.path)][1]}" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="website"><meta property="og:site_name" content="${NAME.full}"><meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}">
<meta property="og:image" content="${SITE}${og}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(p.title)}"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${icons.png}" type="image/png" sizes="96x96"><link rel="icon" href="${icons.svg}" type="image/svg+xml" sizes="any"><link rel="apple-touch-icon" href="${icons.touch}">
<link rel="preload" href="${FONTS.display}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${css}">
<script type="module" src="${js}"></script>
${structured(p, og)}
</head>
<body data-tone="${tone(p.path)}">
<a class="skip btn" href="#main">Skip to content</a>
${header()}
<main id="main" tabindex="-1">
${main(p)}
</main>
${footer()}
${visits}
</body>
</html>
`;
}
export const frame = { header, footer };
