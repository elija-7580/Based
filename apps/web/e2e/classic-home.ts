// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** For specs about the classic Home: the choice "Use classic Home" makes (src/home/dailyHome.ts). A choice made in the test stays. */
export const classicHome = (target: { addInitScript: (script: () => void) => Promise<unknown> }) => target.addInitScript(() => {
  try { if (localStorage.getItem("based.home.classic") === null) localStorage.setItem("based.home.classic", "true"); } catch { /* about:blank */ }
});
