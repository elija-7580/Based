// ADR 0011: Logik liegt in packages/*, die Hüllen (apps/*) bleiben dünn.
// Diese Regel verhindert die Gegenrichtung: packages/* importieren nie aus apps/*.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/dist-sidecar/**", "apps/desktop/.cache/preview-*/**", "apps/desktop/.cache/portable-sidecar/**", "**/target/**", "apps/android/app/src/debug/assets/**", "apps/android/app/build/**", "**/.build/**", "legacy/**", "spikes/**", "**/playwright-report/**", "**/test-results/**", "apps/website/public/**", "apps/website/public-next/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ["**/*.{js,mjs,cjs}"], ignores: ["apps/android/app/src/main/assets/**"], languageOptions: { globals: globals.node } },
  { files: ["apps/android/app/src/main/assets/**/*.js"], languageOptions: { globals: globals.browser, sourceType: "script" } },
  { files: ["apps/clipper/src/**/*.js"], languageOptions: { globals: { ...globals.browser, ...globals.webextensions } } },
  { files: ["apps/website/src/static/**/*.js"], languageOptions: { globals: globals.browser, sourceType: "script" } },
  { files: ["apps/website/src/next/client/**/*.mjs", "apps/website/scripts/og-next.mjs"], languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  { rules: { "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }] } },
  {
    files: ["apps/server/src/{account,company-login,devices,mcp-oauth,members,pairing,share,two-factor}.ts"],
    rules: {
      "no-restricted-properties": ["error", { object: "Math", property: "random", message: "Use node:crypto for codes and tokens." }]
    }
  },
  {
    files: ["packages/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { group: ["@based/web", "@based/web/*", "@based/desktop", "@based/desktop/*", "@based/server", "@based/server/*"], message: "packages/* dürfen nicht aus apps/* importieren (ADR 0011)." },
          { group: ["**/apps/**", "../../apps/*", "../../../apps/*"], message: "packages/* dürfen nicht aus apps/* importieren (ADR 0011)." }
        ]
      }]
    }
  }
);
