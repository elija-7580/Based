import { defineConfig, devices } from "@playwright/test";
import { otherTheme } from "./e2e/theme-split";

// Port über BASED_E2E_PORT einstellbar (parallele Arbeitsordner auf derselben Maschine).
const port = Number(process.env.BASED_E2E_PORT ?? 4173);

// BASED_THEME_SPLIT=1 (Pull Requests in der CI): gleiche Abläufe hell nur in Chromium, dunkel nur in WebKit, siehe e2e/theme-split.ts.
const split = process.env.BASED_THEME_SPLIT === "1";

// ADR 0011: Der Editor muss auf WebKit (iOS, Mac, Linux) und Chromium (Android, Windows) laufen.
export default defineConfig({
  testDir: "e2e",
  // run-ts.sh setzt auch lokal CI=1. Nur die GitHub-Runner wählen ihre Parallelität selbst.
  workers: process.env.GITHUB_ACTIONS === "true" ? undefined : 2,
  reporter: process.env.CI ? "list" : [["list"]],
  // In der CI laufen zwei Browser auf geteilten Kernen: ein Test, der beim ersten Mal an der Last scheitert, bekommt
  // einen zweiten Versuch und steht dann als „flaky“ im Protokoll. Zweimal rot bleibt rot.
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${port}`,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, ...(split ? { grepInvert: otherTheme("chromium") } : {}) },
    { name: "webkit", use: { ...devices["Desktop Safari"] }, ...(split ? { grepInvert: otherTheme("webkit") } : {}) },
  ],
  webServer: {
    // BASED_E2E_DIST=1: dist/ liegt schon fertig da (die CI baut einmal je Lauf und reicht den Build an alle Browser-Jobs).
    command: `${process.env.BASED_E2E_DIST === "1" ? "" : "pnpm exec vite build && "}pnpm exec vite preview --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    // AI-Schalter: die bestehenden Specs testen die AI-Flächen mit AI an; e2e/ai-switch.spec.ts prüft „aus“.
    // Seitenleiste (Elija 24.12.2026): ohne eigene Wahl zeigt sie nur Favorites und Recent. Die bestehenden Specs
    // bedienen den Seitenbaum (anlegen, ziehen, umbenennen) und leeren oft den localStorage, deshalb ist der Baum im
    // Test-Build der Standard; e2e/sidebar-steady.spec.ts schaltet ihn aus und prüft die Leiste, wie sie ausgeliefert wird.
    // BASED_LAZY_SHELL: jeder Test hat ein leeres Profil und legte sonst nach dem ersten Laden die ganze App für offline ab
    // (ein Drittel der Rechenzeit). Der Beta-Durchgang und Tests mit `fullShell` nehmen den ausgelieferten Worker.
    env: { BASED_AI_DEFAULT: "on", BASED_PAGE_TREE_DEFAULT: "on", BASED_LAZY_SHELL: process.env.BASED_CHANNEL === "beta" ? "off" : process.env.BASED_LAZY_SHELL ?? "on" },
    timeout: 120_000,
  },
});
