// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das Notion-Token: aus dem Schlüsselbund, in Tests aus der Umgebung. Es steht nur im Speicher dieses Prozesses und im
// Authorization-Header, nie in einer Datei, einer Meldung oder einem Kommandozeilenargument.
import { execFileSync } from "node:child_process";

export const KEYCHAIN = { account: "notion", service: "based-notion-import" };
export const TOKEN_ENV = "BASED_NOTION_TEST_TOKEN";

export function readToken(env: Record<string, string | undefined> = process.env, run: typeof execFileSync = execFileSync): string {
  const given = env[TOKEN_ENV]?.trim();
  // Kindprozesse erben die Umgebung: dort hat das Token nichts zu suchen.
  delete env[TOKEN_ENV];
  if (given) return given;
  let out = "";
  try {
    out = String(run("/usr/bin/security", ["find-generic-password", "-a", KEYCHAIN.account, "-s", KEYCHAIN.service, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })).trim();
  } catch { /* unten */ }
  if (out === "") {
    throw new Error(`No Notion token in the keychain. Add it with (it asks for the token, nothing is shown):\n  security add-generic-password -a ${KEYCHAIN.account} -s ${KEYCHAIN.service} -w`);
  }
  return out;
}

/** Ersetzt das Token in jedem Text, der hinausgeht – eine zweite Sicherung, falls eine Meldung es doch einmal nennt. */
export const redactor = (token: string) => (text: string): string => (token.length < 6 ? text : text.replaceAll(token, "[token]"));
