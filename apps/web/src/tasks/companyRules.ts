// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Regeln des Besitzers für alle Agenten im Hauptthread (24.12.2026, brain agents/companyPolicy.ts). Chat und Läufe
// rechnen hier, der Record liegt im Store-Worker: vor jedem Turn und jedem Lauf wird er frisch gelesen, dazwischen
// halten ihn die `agents`-Ereignisse aktuell. Lässt er sich nicht lesen, startet nichts (der Aufrufer meldet es).
import { addCompanyPolicySource, companyVerdict, type AgentSnapshot, type CompanyPolicyData } from "@based/brain";

export interface CompanyRulesClient {
  agents<T>(action: { op: "company" }): Promise<T>;
  subscribe?(fn: () => void): () => void;
  getState?(): { agents?: AgentSnapshot | undefined };
}

let current: CompanyPolicyData | undefined;
let watched: CompanyRulesClient | undefined;
let unwatch: (() => void) | undefined;
addCompanyPolicySource(() => current);

function watch(client: CompanyRulesClient) {
  if (watched === client) return;
  unwatch?.();
  watched = client;
  current = undefined;
  let seen = client.getState?.()?.agents;
  unwatch = client.subscribe?.(() => {
    const now = client.getState?.()?.agents;
    if (!now || now === seen) return;
    seen = now;
    current = now.company;
  });
}

/** Geltende Regeln frisch aus dem Store lesen; wirft, wenn das nicht geht. */
export async function loadCompanyRules(client: CompanyRulesClient): Promise<void> {
  watch(client);
  current = (await client.agents<CompanyPolicyData | null | undefined>({ op: "company" })) ?? undefined;
}

/** Deep Research läuft ohne einzelne Werkzeug-Aufrufe: ist das Web gesperrt, sagt dieser Satz, warum nichts passiert. */
export function webBlocked(): string | undefined {
  const barred = ["web_search", "web_fetch"].map((n) => companyVerdict({ tool: "based." + n }, false)).find((v) => v?.effect === "deny");
  return barred && `Not allowed on this server (${barred.reason}).`;
}
