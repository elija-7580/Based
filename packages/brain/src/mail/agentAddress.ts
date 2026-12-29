// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die eigene Mailadresse des Hauptagenten (docs/main-agent.md „Per Mail“): eine Adresse eines verbundenen Kontos,
// gewöhnlich mit Zusatz („ann+agent@…“), damit niemand ein zweites Postfach braucht.

export const AGENT_TAG = "agent";
/** Bis hierher geht der Text einer Mail ins Gespräch; den Rest liest der Agent mit `mail_read`. */
export const AGENT_MAIL_CHARS = 12_000;

const parts = (address: string) => {
  const a = address.trim().toLowerCase(), at = a.lastIndexOf("@");
  return at > 0 && at < a.length - 1 ? { local: a.slice(0, at), domain: a.slice(at + 1) } : undefined;
};
/** „ann+agent@example.org“ → „ann@example.org“. */
export function untagged(address: string): string {
  const p = parts(address);
  return p ? `${p.local.replace(/(?<=.)\+.*$/, "")}@${p.domain}` : "";
}
/** Welche Adressen zur Wahl stehen: je Konto die mit Zusatz; die blanke nur, wenn ein anderes Konto dorthin schreiben kann. */
export function agentAddresses(accounts: readonly { email: string }[]): string[] {
  const out: string[] = [];
  for (const { email } of accounts) {
    const p = parts(email);
    if (p) out.push(p.local.includes("+") ? email.trim().toLowerCase() : `${p.local}+${AGENT_TAG}@${p.domain}`);
  }
  if (accounts.length > 1) for (const { email } of accounts) if (parts(email)) out.push(email.trim().toLowerCase());
  return [...new Set(out)];
}
export const sameMailbox = (a: string, b: string): boolean => untagged(a) !== "" && untagged(a) === untagged(b);
