// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The mark: the B of the headlines, on its way to run an errand (chosen by Elija, 25.12.2026). For now it belongs to this
// website only; the apps keep docs/design/logo until they get it too. Everything that shows the mark takes it from here.
// The outline of the B is the capital of Special Gothic Expanded One (OFL 1.1, see fonts/display-OFL.txt), drawn as paths.

const B = "M21.1 62.9 29.9 7.2 62.8 12.4Q73.7 14.2 79.2 18.8Q84.7 23.3 83.5 30.9Q82.8 34.9 80.3 37.8Q77.7 40.7 72.8 41.9Q77.9 44.5 79.7 47.9Q81.4 51.4 80.7 55.8Q79.5 63.8 72.7 66.9Q65.9 70 54.6 68.3ZM61 23.8 43.8 21.1 42.1 31.9 59.3 34.7Q67.2 35.9 68 30.8L68.1 30.1Q68.9 25.1 61 23.8ZM38.6 53.8 56.5 56.7Q64.6 57.9 65.4 52.5L65.5 51.8Q66.3 46.8 58.2 45.5L40.4 42.7Z";
/** A leg from the hip to the ankle, and its shoe. */
const leg = (cls, d, shoe) => `<g class="${cls}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="6.6" stroke-linecap="round"/><path transform="${shoe}" d="M-5 -6L5 -6C9 -1 19 -1 20 5Q20 7 17 7L-5 7Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></g>`;
const WALK = `${leg("leg-b", "M38.3 63.8Q35.5 78.8 19.5 79.8", "translate(16.7 80.2) rotate(56) scale(.75)")}${leg("leg-f", "M58 63.8Q74.9 71.3 76.8 85.4", "translate(76.8 88.2) rotate(-16) scale(.75)")}<path d="${B}" fill="currentColor"/>`;
/** Under 24 px legs are only noise, so the B stands still. */
const STILL = "M6.9 92V8H56.5Q73.1 8 82.2 13.4Q91.3 18.9 91.3 30.4Q91.3 36.4 88.2 41.2Q85.1 46.1 78.2 48.9Q86.2 51.7 89.6 56.3Q93.1 60.9 93.1 67.5Q93.1 79.7 83.8 85.8Q74.5 92 57.6 92ZM56.6 25.2H30.6V41.5H56.6Q68.5 41.5 68.5 33.8V32.7Q68.5 25.2 56.6 25.2ZM30.6 74.5H57.6Q69.8 74.5 69.8 66.3V65.3Q69.8 57.7 57.6 57.7H30.6Z";

export const MARK = `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true">${WALK}</svg>`;

const INK = "#1D1D1F", SNOW = "#F5F5F7";
const file = (label, body, style = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="${label}"${style}>${body}</svg>\n`;
/** The B on a white tile. Safari ignores prefers-color-scheme inside a tab icon (WebKit bug 309949), and a bare black B
 *  would disappear in its dark address bar. */
const TAB = `<rect width="100" height="100" rx="23" fill="#FFFFFF"/><rect x="1" y="1" width="98" height="98" rx="22" fill="none" stroke="#000000" stroke-opacity=".12" stroke-width="2"/><path transform="translate(11 11) scale(.78)" d="${STILL}" fill="${INK}"/>`;
/** Home screens and bookmarks cut the corners themselves and have room for the legs. */
const TOUCH = `<rect width="100" height="100" fill="#FFFFFF"/><g transform="translate(14 14) scale(.72)">${WALK}</g>`;
/** What scripts/icons-next.mjs draws from. */
export const ICONS = { tab: file("Based Notes", TAB), touch: file("Based Notes", TOUCH, ` color="${INK}"`) };
/** Files next to the pages: browser tab, and the mark for whoever links to the site. */
export const MARKS = {
  "favicon.svg": ICONS.tab,
  "mark.svg": file("Based Notes", WALK, ` color="${INK}"`),
  "mark-dark.svg": file("Based Notes", WALK, ` color="${SNOW}"`),
};
