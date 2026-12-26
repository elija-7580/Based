// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// tokens.json beschreibt jedes Token (`usage`, `sample`) für die Doku. Die App rechnet nur mit Namen und Werten:
// im Bündel fehlen die Beschreibungen (Hälfte der Datei).
import type { Plugin } from "vite";

export function slimTokens(): Plugin {
  return {
    name: "based-slim-tokens",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      if (!/[\\/]design-tokens[\\/]tokens\.json$/.test(id.split("?")[0]!)) return;
      const tokens: unknown = JSON.parse(code, (key, value: unknown) => (key === "usage" || key === "sample" ? undefined : value));
      return { code: JSON.stringify(tokens), map: null };
    },
  };
}
