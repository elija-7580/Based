// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Welches Chromium: das eingestellte, das von Playwright geladene oder eines, das auf dem Rechner schon da ist (am Mac
// meist Chrome). Based startet es immer mit leerem Profil, nie mit dem des Menschen.
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "playwright-core";

const COMMON = [
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
];

type Env = Readonly<Record<string, string | undefined>>;

export function findChromium(env: Env, exists: (path: string) => boolean = existsSync): string | undefined {
  if (env.BASED_BROWSER_EXECUTABLE) return exists(env.BASED_BROWSER_EXECUTABLE) ? env.BASED_BROWSER_EXECUTABLE : undefined;
  return COMMON.find(exists);
}

export async function launchChromium(executablePath: string, directory: string, o: { sandbox: boolean }): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  const home = join(directory, "home");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  return chromium.launch({
    executablePath, headless: true, chromiumSandbox: o.sandbox, timeout: 20_000,
    // Kein Schlüssel und kein Token des Servers in der Umgebung des Browsers.
    env: { HOME: home, LANG: "en_US.UTF-8", ...(process.env.PATH ? { PATH: process.env.PATH } : {}), ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) },
    // Kleine Server: wenige Prozesse, kein gemeinsamer Speicher (/dev/shm ist im Container 64 MB). Nichts am Tunnel vorbei.
    args: ["--renderer-process-limit=3", "--disable-dev-shm-usage", "--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--dns-prefetch-disable"],
  });
}
