// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { Plugin } from "vite";

/**
 * Startet den Store-Worker schon aus der HTML-Seite: Sein Skript und SQLite laden dann neben dem Startskript der App
 * statt danach. Der Worker öffnet dabei nichts – die Dateien fasst er erst an, wenn der Tab das Web Lock hat und `init`
 * schickt (leader.ts). `takeEarlyWorker` (src/worker/earlyStore.ts) übernimmt ihn.
 *
 * Nur im gewöhnlichen Fenster mit schon angelegtem Workspace, und nur, wenn kein anderer Tab den Store führt. Beim
 * Neuladen hält die alte Seite das Lock manchmal noch einen Moment: dort zählt es nicht. Holt ihn niemand ab, endet er.
 */
export function earlyStoreScript(url: string): string {
  return `(function () {
  try {
    if (location.search || location.hash.indexOf("#/share/") === 0 || !localStorage.getItem("based.device") || !navigator.locks) return;
    var again = (performance.getEntriesByType("navigation")[0] || {}).type === "reload";
    navigator.locks.query().then(function (q) {
      if (window.__basedEarlyStore === null) return;
      if (!again && q.held.some(function (l) { return l.name === "based-store"; })) return;
      var worker = new Worker(${JSON.stringify(url)}, { type: "module", name: "based-store" });
      var early = window.__basedEarlyStore = { worker: worker, messages: [], failed: false };
      worker.onmessage = function (e) { early.messages.push(e.data); };
      worker.onerror = function () { early.failed = true; };
      setTimeout(function () { if (window.__basedEarlyStore === early) { window.__basedEarlyStore = null; worker.terminate(); } }, 10000);
    }).catch(function () {});
  } catch (e) {}
})();`;
}

export function earlyStore(): Plugin {
  let base = "/";
  return {
    name: "based-early-store",
    apply: "build",
    configResolved(config) { base = config.base; },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const file = Object.keys(ctx.bundle ?? {}).find((f) => /^assets\/store\.worker-[^/]+\.js$/.test(f));
        if (!file) throw new Error("early-store: no store.worker-*.js in the bundle");
        return [{ tag: "script", children: earlyStoreScript(base + file), injectTo: "head" }];
      },
    },
  };
}
