// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Which page has which colour and which drawing. The colour is the department, the same one on the
// tabs of the home page, on the product page and on the comparisons with apps for the same work: agents lilac, mail sky, calendar and
// meetings rose, tasks mint, notes and databases peach, everything that belongs to the whole house sun.
const LOOK = {
  "/": ["sun"], "/workspace/": ["sun", "run"],
  "/agents/": ["lilac", "night"], "/tasks/": ["mint", "tasks"], "/notes/": ["peach", "notes"], "/databases/": ["peach", "databases"],
  "/mail/": ["sky", "mail"], "/calendar/": ["rose", "calendar"], "/meetings/": ["rose", "call"], "/crm/": ["sun", "people"], "/drive/": ["sun", "drive"], "/mobile/": ["sky", "phone"], "/integrations/": ["mint", "plug"], "/mcp/": ["lilac", "tube"],
  "/pricing/": ["mint", "pockets"], "/self-hosting/": ["sky", "server"], "/security/": ["rose", "safe"], "/keyboard/": ["mint", "keys"], "/import/": ["peach", "move"], "/leaving-notion/": ["peach", "move"],
  "/beta/": ["sun", "build"], "/roadmap/": ["lilac", "build"], "/inspirations/": ["sky", "look"], "/manifesto/": ["rose", "megaphone"], "/faq/": ["sky", "ask"], "/404.html": ["rose", "crumple"],
  "/compare/": ["sun", "scale"], "/compare/notion/": ["peach", "scale"], "/compare/macro/": ["sun", "scale"], "/compare/linear/": ["mint", "scale"], "/compare/plane/": ["mint", "scale"], "/compare/multica/": ["lilac", "scale"], "/compare/appflowy/": ["peach", "scale"], "/compare/anytype/": ["peach", "scale"], "/compare/obsidian/": ["peach", "scale"], "/compare/superhuman/": ["sky", "scale"], "/compare/busycal/": ["rose", "scale"], "/compare/things/": ["mint", "scale"], "/compare/evernote/": ["peach", "scale"], "/compare/fantastical/": ["rose", "scale"],
  "/guides/": ["sun", "look"], "/guides/app-complaints/": ["rose", "crumple"], "/guides/apps-without-subscription/": ["mint", "pockets"], "/guides/notes-without-ai/": ["peach", "notes"], "/guides/too-many-apps/": ["sun", "stack"], "/guides/ai-email-approval/": ["sky", "pen"], "/guides/local-ai/": ["lilac", "server"], "/guides/self-hosted-notion-alternatives/": ["peach", "look"], "/guides/open-source-workspaces/": ["mint", "people"],
};
/** The desk colours in light and dark, the same values as in site.css (a test compares them). The browser frame takes them on. */
export const DESK = { sun: ["#FFDF7E", "#F3CD62"], sky: ["#CBE2FF", "#B4D2FA"], mint: ["#C4EBD0", "#ABDDBB"], rose: ["#FFD0D6", "#F8BAC3"], lilac: ["#DDD3FF", "#CCBEFA"], peach: ["#FFD9BC", "#F8C5A0"] };
export const tone = (path) => LOOK[path]?.[0] ?? "sky";
export const drawing = (path) => LOOK[path]?.[1];
