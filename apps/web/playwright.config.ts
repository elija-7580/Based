import { defineConfig, devices } from "@playwright/test";

// Port über BASED_E2E_PORT einstellbar (parallele Arbeitsordner auf derselben Maschine).
const port = Number(process.env.BASED_E2E_PORT ?? 4173);

// ADR 0011: Der Editor muss auf WebKit (iOS, Mac, Linux) und Chromium (Android, Windows) laufen.
export default defineConfig({
  testDir: "e2e",
  reporter: process.env.CI ? "list" : [["list"]],
  // In der CI laufen zwei Browser auf geteilten Kernen: ein Test, der beim ersten Mal an der Last scheitert, bekommt
  // einen zweiten Versuch und steht dann als „flaky“ im Protokoll. Zweimal rot bleibt rot.
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${port}`,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: `pnpm exec vite build && pnpm exec vite preview --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    // AI-Schalter: die bestehenden Specs testen die AI-Flächen mit AI an; e2e/ai-switch.spec.ts prüft „aus“.
    // Seitenleiste (Elija 24.12.2026): ohne eigene Wahl zeigt sie nur Favorites und Recent. Die bestehenden Specs
    // bedienen den Seitenbaum (anlegen, ziehen, umbenennen) und leeren oft den localStorage, deshalb ist der Baum im
    // Test-Build der Standard; e2e/sidebar-steady.spec.ts schaltet ihn aus und prüft die Leiste, wie sie ausgeliefert wird.
    env: { BASED_AI_DEFAULT: "on", BASED_PAGE_TREE_DEFAULT: "on" },
    // Der Start baut die App mit. Auf einem langsamen CI-Rechner dauerte allein das über zwei Minuten (PR 426, WebKit 2/5):
    // dann lief kein einziger Test. Die Grenze gilt nur dem Bau, keinem Test.
    timeout: process.env.CI ? 300_000 : 120_000,
  },
});
