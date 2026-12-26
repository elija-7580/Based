// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Visit statistics with Matomo on the own server, only after a yes (see /privacy/#analytics). Nothing is loaded or sent
// before that. The answer stays in this browser, under the same name as on the old site, so nobody is asked twice.
const KEY = "based-analytics-consent", SITE_ID = "3";
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const write = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* storage is blocked, so the answer counts for this page only */ } };

let loaded = false;
function count() {
  if (loaded) return;
  loaded = true;
  // The address without its question mark: an invitation link must not end up in the statistics.
  (window._paq = window._paq || []).push(["disableCookies"], ["setDoNotTrack", true], ["setTrackerUrl", "/matomo.php"], ["setSiteId", SITE_ID], ["setCustomUrl", location.origin + location.pathname], ["trackPageView"]);
  document.head.append(Object.assign(document.createElement("script"), { async: true, src: "/matomo.js" }));
}

export function start() {
  const slip = document.querySelector("[data-visits]"), again = document.querySelector("[data-visits-again]");
  const say = (v) => { write(v); slip.hidden = true; if (v === "accepted") count(); else if (loaded) location.reload(); };
  slip.querySelector("[data-yes]").addEventListener("click", () => say("accepted"));
  slip.querySelector("[data-no]").addEventListener("click", () => say("declined"));
  again.closest("li").hidden = false;
  again.addEventListener("click", () => { slip.hidden = false; slip.querySelector("[data-yes]").focus(); });
  const v = read();
  if (v === "accepted") count();
  else if (!v) {
    // On a phone the slip would cover the app on the first screen, so it waits until somebody has scrolled past it.
    const show = () => { if (matchMedia("(max-width: 640px)").matches && scrollY < innerHeight * 0.9) return; removeEventListener("scroll", show); if (!read()) slip.hidden = false; };
    addEventListener("scroll", show, { passive: true }); show();
  }
}
