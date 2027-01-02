// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Welcher Kunde gehört zu einem Deal in einer Datei (#735)? Zwei Angaben:
// - ein lesbarer Text: Domain der Firma oder E-Mail der Person, sonst der Name, wenn es ihn genau einmal gibt;
// - die feste Kennung „based:<ID>“, die nur Based schreibt. Sie überlebt Umbenennungen und gleiche Namen.
// Widersprechen sich beide, entscheidet niemand still: Der Deal wird ein Konflikt.
import type { CustomersOverview, Tracks } from "./customers.js";

/** Vorsatz der Kennungen, die Based in eine Datei schreibt (Deals und Kunden). */
export const BASED_ID_PREFIX = "based:";

export interface CustomerReference { customer: string; customerID: string }
export type CustomerMatch = { id: string } | { error: string };

export interface CustomerDirectory {
  /** Angaben für den Export; `undefined`, wenn es den Kunden hier nicht (mehr) gibt. */
  describe(id: string): CustomerReference | undefined;
  find(customer: string, customerID?: string): CustomerMatch;
}

interface Entry { id: string; name: string; addresses: readonly string[] }

const keyOf = (value: string): string => value.trim().toLowerCase();

function holders(entries: readonly Entry[], texts: (entry: Entry) => readonly string[]): ReadonlyMap<string, ReadonlySet<string>> {
  const out = new Map<string, Set<string>>();
  for (const entry of entries) {
    for (const key of texts(entry).map(keyOf).filter(Boolean)) {
      const ids = out.get(key);
      if (ids) ids.add(entry.id);
      else out.set(key, new Set([entry.id]));
    }
  }
  return out;
}

const only = (ids: ReadonlySet<string> | undefined): string | undefined => (ids?.size === 1 ? [...ids][0] : undefined);

/** Personen aus einer eigenen Datenbank (`source`) tragen keine Deals und zählen deshalb nicht. */
const entriesOf = (data: CustomersOverview, tracks: Tracks): Entry[] => tracks === "company"
  ? data.companies.map((c) => ({ id: c.id, name: c.name, addresses: c.domains }))
  : data.people.filter((p) => !p.source).map((p) => ({ id: p.id, name: p.name, addresses: p.email ? [p.email] : [] }));

export function customerDirectory(data: CustomersOverview, tracks: Tracks): CustomerDirectory {
  const entries = entriesOf(data, tracks);
  const known = new Map(entries.map((entry) => [entry.id, entry]));
  const byAddress = holders(entries, (entry) => entry.addresses);
  const byName = holders(entries, (entry) => [entry.name]);
  // Die Adresse geht vor. Ist sie mehrdeutig, hilft auch ein gleichlautender Name nicht weiter.
  const byText = (text: string): string | undefined => {
    const key = keyOf(text);
    return byAddress.has(key) ? only(byAddress.get(key)) : only(byName.get(key));
  };

  const describe = (id: string): CustomerReference | undefined => {
    const entry = known.get(id);
    if (!entry) return undefined;
    const address = entry.addresses.find((a) => byText(a) === id);
    // Ein Name, der ohne Kennung bei jemand anderem landete, bleibt weg: lieber ein Konflikt als der falsche Kunde.
    const reached = byText(entry.name);
    const name = reached === undefined || reached === id ? entry.name.trim() : "";
    return { customer: address === undefined ? name : keyOf(address), customerID: BASED_ID_PREFIX + id };
  };

  const find = (customer: string, customerID?: string): CustomerMatch => {
    const stated = customerID?.trim();
    if (!stated) {
      const id = byText(customer);
      return id ? { id } : { error: "missing or ambiguous customer" };
    }
    if (!stated.startsWith(BASED_ID_PREFIX)) return { error: "invalid Based customer ID" };
    const id = stated.slice(BASED_ID_PREFIX.length), key = keyOf(customer);
    if (known.has(id)) {
      const named = [...(byAddress.get(key) ?? []), ...(byName.get(key) ?? [])];
      // Unbekannter Text: Der Kunde heißt inzwischen anders, die Kennung gilt.
      return !named.length || named.includes(id) ? { id } : { error: "customer and Based customer ID do not match" };
    }
    // Gelöscht, zusammengeführt oder aus einem anderen Workspace: Ein Name allein könnte inzwischen jemand anderem gehören.
    const addressed = only(byAddress.get(key));
    return addressed ? { id: addressed } : { error: "Based customer ID not found here. Use a domain or email, or clear the ID to match by name" };
  };

  return { describe, find };
}
