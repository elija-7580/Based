// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Wo diese Hülle eine Einbettung zeigt. Im Browser: beim Anbieter direkt (`undefined` als Holer).
// - Mac-App: YouTube über die Zwischenseite der App (apps/desktop/src-tauri/src/player.rs). Unter tauri:// schickt WebKit
//   keinen Referer, YouTube zeigt dann „Error 153“.
// - iPhone-App: kein fremder Rahmen neben der Brücke zur App (BasedApp.swift, BundleHost.swift). Es bleiben Vorschaubild
//   und Karte, ein Tipp öffnet das Video.
import type { EmbedTarget } from "@based/core";
import { isTauri } from "./desktop.js";
import { barsPort } from "./mobile/nativeBars.js";

type Source = (target: EmbedTarget) => Promise<string | undefined>;

/** Player-Adresse der Zwischenseite aus dem Ziel: Kennung und Startzeit, sonst nichts. */
export function relayed(base: string, target: EmbedTarget): string {
  return base + target.video! + new URL(target.src).search;
}

export function embedSource(shell: { phone?: boolean; desktop?: boolean; address?: () => Promise<string | null> } = {}): Source | undefined {
  if (shell.phone ?? barsPort() !== undefined) return async () => undefined;
  if (!(shell.desktop ?? isTauri())) return undefined;
  const address = shell.address ?? (async () => (await import("@tauri-apps/api/core")).invoke<string | null>("video_player_address"));
  return async (target) => {
    if (!target.video) return target.src;
    const base = await address();
    return base ? relayed(base, target) : undefined;
  };
}
