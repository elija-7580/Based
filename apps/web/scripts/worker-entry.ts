// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Nachgeladene Teile eines Workers dürfen seine Startdatei nicht importieren: WebKit (Safari, Mac-App) führt sie dafür ein
// zweites Mal aus. Im Store-Worker stand dann ein zweiter, leerer Store neben dem ersten und beantwortete Anfragen mit
// „not initialised“. Rollup legt gemeinsamen Code sonst genau dort ab, weil Vite Worker mit
// `preserveEntrySignatures: false` baut; mit `strict` bekommt er eine eigene Datei.
import type { Plugin } from "vite";

export function separateWorkerEntry(): Plugin {
  return {
    name: "based-separate-worker-entry",
    options: (options) => ({ ...options, preserveEntrySignatures: "strict" }),
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((c) => c.type === "chunk");
      const entries = new Set(chunks.filter((c) => c.isEntry).map((c) => c.fileName));
      for (const c of chunks) {
        const entry = [...c.imports, ...c.dynamicImports].find((f) => entries.has(f));
        if (entry) this.error(`${c.fileName} imports the worker entry ${entry}. WebKit would run that entry twice.`);
      }
    },
  };
}
