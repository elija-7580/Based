// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Freigaben von macOS (Mikrofon, Spracherkennung): Stand, Rückfrage und der Weg in die Systemeinstellungen. Die Hülle
// macht die Arbeit (apps/desktop/src-tauri/src/privacy.rs).

export type MacAccessKind = "microphone" | "speech" | "system-audio" | "accessibility";
/** „ask“: macOS hat noch nie gefragt. „restricted“: eine Verwaltung des Macs sperrt es. */
export type MacAccessState = "allowed" | "denied" | "restricted" | "ask" | "unknown";
export interface MacAccess { microphone: MacAccessState; speech: MacAccessState }

const invoke = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);

const NOTHING: MacAccess = { microphone: "unknown", speech: "unknown" };

export const macAccess = (): Promise<MacAccess> => invoke<MacAccess>("mac_access").catch(() => NOTHING);

/** Lässt macOS fragen (nur beim ersten Mal, danach ändert sich nichts) und liefert den Stand nach der Antwort. */
export const askMacAccess = (kind: "microphone" | "speech"): Promise<MacAccess> => invoke<MacAccess>("mac_access_ask", { kind }).catch(() => NOTHING);

/** Öffnet die Liste dieser Freigabe; ohne `kind` die Übersicht „Datenschutz & Sicherheit“. Wahr, wenn es geklappt hat. */
export const openMacSettings = (kind?: MacAccessKind): Promise<boolean> =>
  // „Bedienungshilfen“ geht über den Weg von „Write anywhere“: der trägt Based vorher in die Liste ein.
  (kind === "accessibility" ? invoke<void>("anywhere_request_access", { reset: false }) : invoke<void>("mac_access_settings", { kind: kind ?? "" })).then(() => true, () => false);

export const accessibilityAllowed = (): Promise<MacAccessState> =>
  invoke<boolean>("anywhere_trusted", { prompt: false }).then((yes) => (yes ? "allowed" : "denied"), () => "unknown");

/** Welche der beiden Freigaben fürs Diktieren verweigert ist, zuerst das Mikrofon. */
export async function deniedForDictation(): Promise<"microphone" | "speech" | undefined> {
  const now = await macAccess();
  return (["microphone", "speech"] as const).find((k) => now[k] === "denied" || now[k] === "restricted");
}
