// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { BrowserContext } from "@playwright/test";

/**
 * Vor dem ersten Laden: diese Tests bekommen den ausgelieferten Offline-Worker, der die ganze App ablegt. Alle anderen
 * laufen in Chromium mit dem der Test-Builds, der jede Datei erst bei Gebrauch holt (scripts/web-app-shell.ts). Pflicht für jeden
 * Spec, der `setOffline` benutzt (ci/ci-template.test.mjs).
 */
export const fullShell = (context: BrowserContext) =>
  context.addInitScript(() => { (globalThis as { __basedFullShell?: boolean }).__basedFullShell = true; });
