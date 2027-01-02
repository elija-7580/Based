import { astryxCss } from "./scripts/astryx-css.js";
import { astryxTheme } from "./scripts/astryx-theme.js";
import { retryStyles } from "./scripts/retry-styles.js";
import { slimTokens } from "./scripts/slim-tokens.js";
import { tapFirst } from "./scripts/tap-first.js";
import { thirdPartyLicenses } from "./scripts/third-party-licenses.js";
import { webAppShell } from "./scripts/web-app-shell.js";
import { separateWorkerEntry } from "./scripts/worker-entry.js";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// BSD-319: Version und Commit für „Problem melden“ und Settings → Diagnostics. V setzt der Desktop-Workflow (0.1.<Lauf>).
const commit = (() => {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
})();

export default defineConfig({
  plugins: [react(), astryxCss(), astryxTheme(), slimTokens(), retryStyles(), thirdPartyLicenses(), webAppShell()],
  // Meldungen der Astryx-Bausteine: eigene kleine Umsetzung statt Parser und Formatierer von FormatJS (src/icuMessage.ts).
  resolve: { alias: [{ find: /^intl-messageformat$/, replacement: fileURLToPath(new URL("./src/icuMessage.ts", import.meta.url)) }] },
  define: {
    __BASED_VERSION__: JSON.stringify(process.env.V ?? process.env.BASED_VERSION ?? ""),
    __BASED_COMMIT__: JSON.stringify(commit),
    // AI-Schalter (shell/ai.ts): Beta-Builds bieten AI nicht an; E2E/Entwicklung kann den Standard auf „an“ setzen.
    __BASED_AI_OPTION__: JSON.stringify(process.env.BASED_CHANNEL !== "beta"),
    __BASED_AI_DEFAULT__: JSON.stringify(process.env.BASED_AI_DEFAULT === "on"),
    // Seitenleiste (shell/layoutOptions.tsx): die E2E-Specs laufen mit dem Seitenbaum in der Leiste.
    __BASED_PAGE_TREE_DEFAULT__: JSON.stringify(process.env.BASED_PAGE_TREE_DEFAULT === "on"),
    // Checkliste für die ersten Tage (home/firstDays.ts): an seit 2. 1. 2027 (#624), BASED_FIRST_DAYS=off schaltet sie aus.
    __BASED_FIRST_DAYS__: JSON.stringify(process.env.BASED_FIRST_DAYS !== "off"),
    // Nur Test-Builds (scripts/web-app-shell.ts): der Worker für offline lädt Dateien erst bei Gebrauch.
    __BASED_LAZY_SHELL__: JSON.stringify(process.env.BASED_LAZY_SHELL === "on"),
    // Beta-Gate (shell/beta.ts): was ein Beta-Build ausblendet; „stable“ ist Based Notes für alle.
    __BASED_CHANNEL__: JSON.stringify(process.env.BASED_CHANNEL === "beta" || process.env.BASED_CHANNEL === "stable" ? process.env.BASED_CHANNEL : "dev"),
  },
  css: { postcss: { plugins: [tapFirst() as never] } },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  // Teile unter 2 kB legt Rollup mit Nachbarn zusammen, soweit das keine Nebenwirkungen verschiebt: Jede kleine Datei
  // reiht sich beim Start vor den Store-Worker ein (HTTP/1.1, sechs Verbindungen) und hält ihn auf.
  // „Prepare it“ bleibt für sich: Kommt dort etwas dazu, das Home fest einbindet, legt die Beta den Agenten-Teil doch mit ab.
  build: { rollupOptions: { output: {
    experimentalMinChunkSize: 2000,
    onlyExplicitManualChunks: true,
    manualChunks: (id) => id.endsWith("/src/home/prepareTask.ts") ? "prepareTask" : undefined,
  } } },
  // BSD-153: Store-Worker als ES-Modul (SQLite-WASM lädt sein .wasm relativ zum Modul).
  worker: { format: "es", plugins: () => [separateWorkerEntry()] },
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  test: { include: ["src/**/*.test.{ts,tsx}"] },
} as Parameters<typeof defineConfig>[0]);
