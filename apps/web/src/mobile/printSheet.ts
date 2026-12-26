// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drucken in der iPhone-App: `window.print` gibt es in ihrer WebView nicht, deshalb druckt die Hülle dasselbe Blatt mit
// dem Druckfenster von iOS (PrintSheet.swift).
import { barsPort } from "./nativeBars.js";
import { nativeScreens } from "./nativeScreens.js";

/** `undefined` im Browser und in der Mac-App. */
export function printSheet(): ((html: string, title: string) => Promise<void>) | undefined {
  const port = barsPort();
  if (!port || !nativeScreens("print")) return undefined;
  return async (html, title) => { if (await port.postMessage({ op: "print", html, title }) !== true) throw new Error("Printing isn't available here."); };
}
