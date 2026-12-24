// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Building blocks of the pages: frame with header and footer, picture, demo window, tables, questions.
// Pages (pages/*.mjs) are plain objects; scripts/build-next.mjs turns them into files.
import { world } from "../demo/world.mjs";
import { MINIS } from "../demo/minis.mjs";
import { app, circle, esc } from "../demo/views.mjs";

export { circle, esc };
export const SITE = "https://basednotes.app";
export const GITHUB = "https://github.com/elija-7580/Based";
export const SPONSORS = "https://github.com/sponsors/elija-7580";
/** Word for word what server/waitlist.mjs stores with an address. */
export const CONSENT = "We only use your email to tell you when the beta opens. Unsubscribe any time.";

export const MARK = `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M29.5 14.5V65a20.5 20.5 0 1 0 20.5 -20.5H29.5" fill="none" stroke="currentColor" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/><circle cx="50" cy="65" r="8" fill="var(--button)"/></svg>`;

/** Every page in the menus, with the line that stands under its name. */
export const NAV = {
  Product: [
    ["Agents and work", [["/agents/", "Agents", "They do the work, you decide"], ["/tasks/", "Tasks and projects", "List, board, Gantt, GitHub issues"], ["/mcp/", "MCP", "Claude, ChatGPT and Cursor in your workspace"], ["/integrations/", "Integrations", "Accounts, models and tools"]]],
    ["Your workspace", [["/notes/", "Notes and docs", "Pages with blocks and links"], ["/databases/", "Databases", "One table, ten views"], ["/drive/", "Drive", "Files, folders, PDF search"], ["/crm/", "People and CRM", "Contacts, companies, follow-ups"]]],
    ["Your day", [["/mail/", "Mail", "Gmail, iCloud, Fastmail, any IMAP"], ["/calendar/", "Calendar", "Type an event as a sentence"], ["/meetings/", "Meetings", "Transcript, summary, tasks"], ["/mobile/", "iPhone and Watch", "Ideas and approvals on the go"]]],
  ],
  Compare: [
    ["Workspaces", [["/compare/notion/", "Notion"], ["/compare/macro/", "Macro"], ["/compare/appflowy/", "AppFlowy"], ["/compare/anytype/", "Anytype"], ["/compare/obsidian/", "Obsidian"]]],
    ["Work, mail and calendar", [["/compare/linear/", "Linear"], ["/compare/plane/", "Plane"], ["/compare/multica/", "Multica"], ["/compare/superhuman/", "Superhuman Mail"], ["/compare/busycal/", "BusyCal"], ["/compare/things/", "Things"]]],
  ],
  Resources: [
    ["Start", [["/import/", "Import your data", "Notion, Obsidian and 15 more"], ["/leaving-notion/", "Leaving Notion", "How the move works, step by step"], ["/self-hosting/", "Self-hosting", "Docker on your own server"], ["/docs/", "Docs", "Install, connect, back up"]]],
    ["About", [["/security/", "Security", "What leaves your server"], ["/keyboard/", "Keyboard", "Every shortcut on one page"], ["/roadmap/", "Roadmap", "What works, what comes next"], ["/inspirations/", "Inspirations", "The products I learned from"], ["/manifesto/", "Manifesto", "Why I build this"], ["/faq/", "Questions", "Short answers"]]],
  ],
};
const FOOT = [
  ["Product", [["/workspace/", "Overview"], ["/agents/", "Agents"], ["/tasks/", "Tasks and projects"], ["/notes/", "Notes and docs"], ["/databases/", "Databases"], ["/mail/", "Mail"], ["/calendar/", "Calendar"], ["/meetings/", "Meetings"], ["/crm/", "People and CRM"], ["/drive/", "Drive"], ["/mobile/", "iPhone and Watch"]]],
  ["Under the hood", [["/self-hosting/", "Self-hosting"], ["/security/", "Security"], ["/mcp/", "MCP server"], ["/integrations/", "Integrations"], ["/keyboard/", "Keyboard"], ["/import/", "Import"], ["/docs/", "Docs"], ["/docs/install/", "Install the server"], ["/docs/backups/", "Backups and updates"]]],
  ["Compare", [["/compare/", "All comparisons"], ["/compare/notion/", "Notion"], ["/compare/macro/", "Macro"], ["/compare/linear/", "Linear"], ["/compare/multica/", "Multica"], ["/compare/plane/", "Plane"], ["/compare/appflowy/", "AppFlowy"], ["/compare/anytype/", "Anytype"]]],
  ["More to compare", [["/compare/obsidian/", "Obsidian"], ["/compare/superhuman/", "Superhuman Mail"], ["/compare/busycal/", "BusyCal"], ["/compare/things/", "Things"], ["/leaving-notion/", "Leaving Notion"], ["/inspirations/", "Inspirations"]]],
  ["Based", [["/beta/", "Private beta"], ["/pricing/", "Pricing"], ["/roadmap/", "Roadmap"], ["/manifesto/", "Manifesto"], ["/faq/", "Questions"], [GITHUB, "GitHub"], [SPONSORS, "Sponsor Based"], ["/privacy/", "Privacy"], ["/imprint/", "Imprint"]]],
];

const link = ([href, name, line]) => `<a href="${href}">${name}${line ? `<span>${line}</span>` : ""}</a>`;
const menu = (name) => `<details class="mn" name="menu"><summary>${name}</summary><div class="mn-p c${NAV[name].length}">${NAV[name].map(([h, l]) => `<div><h5>${h}</h5>${l.map(link).join("")}</div>`).join("")}${name === "Compare" ? `<div><a href="/compare/">All comparisons</a></div>` : ""}</div></details>`;

const header = () => `<header class="top"><div class="wrap top-in">
<a class="brand" href="/">${MARK}<span>based</span></a>
<nav aria-label="Main">${menu("Product")}${menu("Compare")}${menu("Resources")}<a href="/pricing/">Pricing</a></nav>
<div class="top-r"><a class="btn" href="/beta/">Join the waitlist</a>
<details class="burger"><summary aria-label="Menu"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 6.5h14"/><path d="M3 13.5h14"/></svg></summary><div class="bg-p">${Object.entries(NAV).map(([n, g]) => `<details><summary>${n}</summary><div>${g.flatMap(([, l]) => l).map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</div></details>`).join("")}<a href="/pricing/">Pricing</a><a href="${GITHUB}">GitHub</a></div></details></div>
</div></header>`;

const footer = () => `<footer class="foot"><div class="wrap"><div class="foot-c">${FOOT.map(([h, l]) => `<section><h2>${h}</h2><ul>${l.map((x) => `<li>${link(x)}</li>`).join("")}</ul></section>`).join("")}</div>
<div class="foot-b"><p>Based is made in Vienna by Elija Friedrich-Ulrich. Open source under the AGPL-3.0. Product names on this site belong to their owners; Based is not affiliated with any of them.</p><p><a href="mailto:hello@basednotes.app">hello@basednotes.app</a></p></div></div></footer>`;

/** Waitlist form. `blue`: the one blue button of a page. */
export const join = ({ blue = true, id = "" } = {}) => `<form class="join" data-waitlist${id ? ` id="${id}"` : ""} novalidate><label class="sr" for="email-${id || "a"}">Email</label><input type="email" id="email-${id || "a"}" name="email" placeholder="you@example.com" autocomplete="email" required><input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true"><button class="btn big${blue ? " primary" : ""}" type="submit">Join the waitlist</button><p class="note" aria-live="polite">${CONSENT}</p></form>`;

/** The closing band of every page. */
const end = (h = "Try it when the beta opens.") => `<section class="end"><div class="wrap split"><div><h2>${h}</h2></div>${join({ blue: false, id: "end" })}</div></section>`;

/** App picture (sample data), light and dark, two sizes. `crop`: part of the window, readable in a narrow column. */
export function shot(name, alt, { crop, x = -18.8, y = 0, eager, sizes, cap } = {}) {
  const set = (t) => `/shots/${name}-${t}-1360.webp 1360w, /shots/${name}-${t}.webp 2720w`;
  const sz = sizes ?? (crop ? "(max-width: 960px) 160vw, 1160px" : "(max-width: 1240px) 94vw, 1160px");
  return `<figure><picture class="window${crop ? " crop" : ""}"${crop ? ` style="--x:${x}%;--y:${y}%"` : ""}><source media="(prefers-color-scheme: dark)" srcset="${set("dark")}" sizes="${sz}"><img src="/shots/${name}-light-1360.webp" srcset="${set("light")}" sizes="${sz}" width="1360" height="850" alt="${esc(alt)}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async"></picture>${cap ? `<figcaption class="cap">${cap}</figcaption>` : ""}</figure>`;
}
export const phone = (name, alt) => `<picture class="window phone"><source media="(prefers-color-scheme: dark)" srcset="/shots/phone-${name}-dark.webp"><img src="/shots/phone-${name}-light.webp" width="780" height="1688" alt="${esc(alt)}" loading="lazy" decoding="async"></picture>`;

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
export const table = (head, rows, { caption, cmp } = {}) => `<div class="scroll"><table class="tbl${cmp ? " cmp" : ""}">${caption ? `<caption>${caption}</caption>` : ""}<thead><tr>${head.map((h) => `<th scope="col">${h || `<span class="sr">Topic</span>`}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr><th scope="row">${r[0]}</th>${r.slice(1).map((c, i) => `<td data-h="${esc(head[i + 1])}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
/** What works today, with the same circle the app uses. */
export const status = (rows) => { const W = { done: "Works", working: "In testing", open: "Planned", stopped: "Not planned" }; return `<dl class="lines st-l">${rows.map(([a, b, s, w]) => `<div><dt>${a}</dt><dd>${b}</dd><dd class="st-w2">${circle(s)}${w ?? W[s]}</dd></div>`).join("")}</dl>`; };
export const faq = (list) => `<section class="band"><div class="wrap"><div class="head"><h2>Questions</h2></div><div class="faq">${list.map(([q, a]) => `<details><summary><h3>${q}</h3></summary><div>${a.startsWith("<") ? a : `<p>${a}</p>`}</div></details>`).join("")}</div></div></section>`;
export const next = (list) => `<section class="band"><div class="wrap"><div class="head"><h2>Keep reading</h2></div>${cols(list.map(([href, h, p]) => [h, p, href]))}</div></section>`;
/** Page opening: headline left, lead and buttons right. */
export const open = (h1, lead, { btns = [["/beta/", "Join the waitlist", true]], one } = {}) => `<div class="wrap page-h${one ? " one" : ""}"><h1>${h1}</h1><div><p class="lead">${lead}</p>${btns.length ? `<div class="btns" style="margin-top:22px">${btns.map(([h, t, b]) => `<a class="btn big${b ? " primary" : ""}" href="${h}">${t}</a>`).join("")}</div>` : ""}</div></div>`;
export const stage = (inner) => `<section class="band flush"><div class="wide">${inner}</div></section>`;

const strip = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').trim();
export const text = strip;
const ORG = { "@type": "Organization", "@id": `${SITE}/#org`, name: "Based", url: `${SITE}/`, logo: `${SITE}/mark.svg`, email: "hello@basednotes.app", sameAs: [GITHUB], founder: { "@type": "Person", name: "Elija Friedrich-Ulrich" }, address: { "@type": "PostalAddress", addressLocality: "Vienna", addressCountry: "AT" } };

function structured(p) {
  const url = SITE + p.path, g = [];
  g.push(ORG, { "@type": "WebSite", "@id": `${SITE}/#site`, url: `${SITE}/`, name: "Based", publisher: { "@id": `${SITE}/#org` }, inLanguage: "en" });
  if (p.path === "/" || p.app) g.push({ "@type": "SoftwareApplication", "@id": `${SITE}/#app`, name: "Based", alternateName: "Based Notes", url: `${SITE}/`, applicationCategory: "BusinessApplication", operatingSystem: "macOS 13 or later, Web, Docker", offers: { "@type": "Offer", price: "0", priceCurrency: "USD", description: "Free during the private beta" }, license: "https://www.gnu.org/licenses/agpl-3.0.html", author: { "@id": `${SITE}/#org` }, description: p.path === "/" ? p.description : undefined });
  g.push({ "@type": p.path === "/faq/" ? "FAQPage" : p.article ? "TechArticle" : "WebPage", "@id": url, url, name: p.title, headline: p.article ? p.title : undefined, description: p.description, inLanguage: "en", dateModified: p.date, isPartOf: { "@id": `${SITE}/#site` }, ...(p.path === "/faq/" ? { mainEntity: questions(p.faq) } : {}) });
  if (p.crumbs) g.push({ "@type": "BreadcrumbList", itemListElement: [["/", "Based"], ...p.crumbs, [p.path, p.name]].map(([h, n], i) => ({ "@type": "ListItem", position: i + 1, name: n, item: SITE + h })) });
  if (p.faq && p.path !== "/faq/") g.push({ "@type": "FAQPage", mainEntity: questions(p.faq) });
  return `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": g }).replace(/</g, "\\u003c")}</script>`;
}
const questions = (l) => l.map(([q, a]) => ({ "@type": "Question", name: strip(q), acceptedAnswer: { "@type": "Answer", text: strip(a) } }));

const crumbs = (p) => p.crumbs ? `<nav class="crumb wrap" aria-label="Breadcrumb"><ol>${[["/", "Based"], ...p.crumbs].map(([h, n]) => `<li><a href="${h}">${n}</a></li>`).join("")}<li aria-current="page">${p.name}</li></ol></nav>` : "";

/** What stands inside <main>. */
export const main = (p) => `${crumbs(p)}${p.body}${p.faq && p.path !== "/faq/" ? faq(p.faq) : ""}${p.next ? next(p.next) : ""}${p.end === false ? "" : end(p.end)}`;

export function document(p, { css, js, og }) {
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
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#1C1C1E" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="website"><meta property="og:site_name" content="Based"><meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}">
<meta property="og:image" content="${SITE}${og}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(p.title)}"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${css}">
<script type="module" src="${js}"></script>
${structured(p)}
</head>
<body>
<a class="skip btn" href="#main">Skip to content</a>
${header()}
<main id="main" tabindex="-1">
${main(p)}
</main>
${footer()}
</body>
</html>
`;
}
export const frame = { header, footer };
