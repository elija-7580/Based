// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Regeln des Besitzers für alle Agenten im Hauptthread (24.12.2026, brain agents/companyPolicy.ts). Chat und Läufe
// rechnen hier, der Record liegt im Store-Worker: vor jedem Turn und jedem Lauf wird er frisch gelesen, dazwischen
// halten ihn die `agents`-Ereignisse aktuell. Lässt er sich nicht lesen, startet nichts (der Aufrufer meldet es).
import { addCompanyPolicySource, companyCall, companyVerdict, type AgentSnapshot, type CompanyPolicyData } from "@based/brain";

export interface CompanyRulesClient {
  agents<T>(action: { op: "company" }): Promise<T>;
  subscribe?(fn: () => void): () => void;
  getState?(): { agents?: AgentSnapshot | undefined };
}

let current: CompanyPolicyData | undefined;
let generation = 0, requested = 0, applied = 0;
let watched: CompanyRulesClient | undefined;
let unwatch: (() => void) | undefined;
addCompanyPolicySource(() => current);

function watch(client: CompanyRulesClient) {
  if (watched === client) return;
  unwatch?.();
  generation++;
  watched = client;
  current = undefined;
  let seen = client.getState?.()?.agents;
  unwatch = client.subscribe?.(() => {
    const now = client.getState?.()?.agents;
    if (watched !== client || !now || now === seen) return;
    seen = now;
    applied = ++requested;
    current = now.company;
  });
}

/** Geltende Regeln frisch aus dem Store lesen; wirft, wenn das nicht geht. */
export async function loadCompanyRules(client: CompanyRulesClient): Promise<void> {
  watch(client);
  const workspace = generation, request = ++requested;
  const rules = await client.agents<CompanyPolicyData | null | undefined>({ op: "company" });
  if (workspace !== generation) throw new Error("The workspace changed. Start again in the current workspace.");
  // A later read or sync event can already have revoked access while this request was in flight.
  if (request <= applied) return;
  applied = request;
  current = rules ?? undefined;
}

/**
 * Deep Research läuft ohne einzelne Rückfragen: was gesperrt ist oder eine Zustimmung bräuchte, geht dort nicht. Ohne
 * `input` die Frage, ob eine Recherche überhaupt starten kann; mit `input` die genaue Suche oder Adresse.
 */
export function webRefusal(tool: string, input: { query: string } | { url: string } | Record<string, never> = {}): string | undefined {
  const v = companyVerdict(companyCall(tool, input), false);
  return v && (v.effect === "deny" ? `Not allowed on this server (${v.reason}).` : `Deep Research can't ask for each step, and this server requires it (${v.reason}).`);
}

export const webBlocked = (): string | undefined => webRefusal("web_search") ?? webRefusal("web_fetch");
