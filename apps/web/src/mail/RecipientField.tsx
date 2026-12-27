// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Empfängerzeile mit Vorschlägen (Maßstab Apple Mail): jede Adresse ist ein Chip, beim Tippen kommen Personen aus dem
// Workspace und frühere Empfänger vom Mailserver des Kontos. Nach außen bleibt der Wert die Adresszeile als Text
// (`Ann Lee <ann@x.org>, bob@y.org`), wie ihn Entwürfe, Prüfung und Senden schon kennen; noch nicht übernommener
// Text hängt am Ende, damit „Send“ ihn mitnimmt oder als ungültig meldet.
import { formatAddress, invalidAddresses, parseAddressList, type MailAddress } from "@based/brain/mail";
import { BasedTokenField, type BasedTokenItem } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState } from "react";
import type { StoreClient } from "../worker/client.js";
import type { CustomersOverview } from "../worker/customers.js";

const item = (a: MailAddress): BasedTokenItem => {
  const name = a.name?.trim();
  return name && name !== a.address ? { id: a.address, label: name, auxiliaryData: { detail: a.address } } : { id: a.address, label: a.address };
};
const address = (t: BasedTokenItem): MailAddress => (t.label !== t.id ? { name: t.label, address: t.id } : { address: t.id });
const line = (tokens: readonly BasedTokenItem[], pending: string) => [...tokens.map((t) => formatAddress(address(t))), pending.trim()].filter(Boolean).join(", ");

/** Wortanfänge in Name oder Adresse, wie am Server (`MailService.correspondents`). */
export function matchesPerson(a: MailAddress, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const starts = (text: string, w: string) => text.startsWith(w) || text.split(/[\s.@_+-]+/).some((part) => part.startsWith(w));
  return words.length > 0 && words.every((w) => starts(a.address.toLowerCase(), w) || starts((a.name ?? "").toLowerCase(), w));
}

/** Personen zuerst, dann frühere Empfänger; jede Adresse einmal; die getippte Adresse selbst steht am Ende zur Wahl. */
export function mergeSuggestions(people: readonly MailAddress[], known: readonly MailAddress[], query: string, limit = 8): MailAddress[] {
  const seen = new Set<string>(), out: MailAddress[] = [];
  const typed = parseAddressList(query);
  for (const a of [...people, ...known, ...(typed.length === 1 ? typed : [])]) {
    const key = a.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
    if (out.length >= limit) break;
  }
  return out;
}

// Dieselbe Zeile für die iPhone-App (mobile/NativeCompose.tsx): Marken, eine dazu oder weg, Vorschläge zum Getippten.
export const recipientChoices = (value: string) => parseAddressList(value).map((a) => ({ id: a.address, label: a.name?.trim() || a.address }));
export function changeRecipients(value: string, text: string, on: boolean): string {
  const now = parseAddressList(value), same = (a: MailAddress, b: MailAddress) => a.address.toLowerCase() === b.address.toLowerCase();
  const said = parseAddressList(text);
  return (on ? [...now, ...said.filter((a) => !now.some((b) => same(a, b)))] : now.filter((a) => !said.some((b) => same(a, b)))).map(formatAddress).join(", ");
}
/** Was in der Zeile angefangen ist, ohne die Trenner am Rand. */
export const begunAddress = (text: string) => text.replace(/^[\s,;]+|[\s,;]+$/g, "");
export async function suggestRecipients(query: string, known: (query: string) => Promise<MailAddress[]>, client: StoreClient | undefined) {
  if (!query.trim()) return [];
  const [people, before] = await Promise.all([peopleOf(client), known(query).catch(() => [])]);
  return mergeSuggestions(people.filter((a) => matchesPerson(a, query)).slice(0, 5), before, query)
    .map((a) => { const name = a.name?.trim(); return { id: formatAddress(a), label: name || a.address, ...(name && name !== a.address ? { detail: a.address } : {}) }; });
}
const peopleOf = (client: StoreClient | undefined): Promise<MailAddress[]> => client
  ? client.customers<CustomersOverview>({ op: "overview" }).then((o) => o.people.flatMap((p) => (p.email ? [{ name: p.name, address: p.email }] : [])), () => [])
  : Promise.resolve([]);

/** Was in der Adresszeile keine gültige Adresse ist. */
export const restOf = (value: string) => invalidAddresses(value).join(", ");

export interface RecipientFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Frühere Empfänger vom Server; fehlt bei älteren Servern. */
  known?: ((query: string) => Promise<MailAddress[]>) | undefined;
  client?: StoreClient | undefined;
  placeholder?: string;
  error?: string | undefined;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function RecipientField({ label, value, onChange, known, client, placeholder, error, disabled, autoFocus }: RecipientFieldProps) {
  // Angefangenes, das keine Adresse ist, steht nach dem Öffnen wieder im Feld: unsichtbar sperrte es das Senden.
  const [pending, setPending] = useState(() => restOf(value));
  // Was dieses Feld zuletzt gemeldet hat. Weicht `value` davon ab, kam die Änderung von außen (Entwurf geöffnet,
  // „Edit“ nach gescheitertem Senden): dann beginnt das Feld neu, der ungültige Rest steht als Getipptes darin.
  const emitted = useRef(value);
  const [epoch, setEpoch] = useState(0);
  const external = value !== emitted.current;
  const tail = external ? restOf(value) : pending.trim();
  const base = tail && value.endsWith(tail) ? value.slice(0, value.length - tail.length) : value;
  const tokens = useMemo(() => parseAddressList(base).map(item), [base]);
  useEffect(() => {
    if (!external) return;
    emitted.current = value;
    setPending(restOf(value));
    setEpoch((n) => n + 1);
  }, [external, value]);
  // Wahl und Leeren des Texts kommen im selben Ereignis nacheinander: beide rechnen mit dem jüngsten Stand, nicht mit dem des letzten Renderns.
  const now = useRef({ tokens, pending: tail });
  now.current = { tokens, pending: tail };
  const emit = (next: readonly BasedTokenItem[], text: string) => {
    now.current = { tokens: [...next], pending: text };
    const out = line(next, text);
    emitted.current = out;
    onChange(out);
  };
  const people = useRef<Promise<MailAddress[]> | undefined>(undefined);
  const search = async (query: string): Promise<BasedTokenItem[]> => {
    people.current ??= peopleOf(client);
    const [local, remote] = await Promise.all([people.current, known ? known(query).catch(() => []) : []]);
    return mergeSuggestions(local.filter((a) => matchesPerson(a, query)).slice(0, 5), remote, query).map(item);
  };
  return (
    <BasedTokenField key={epoch} label={label} value={tokens} defaultQuery={tail}
      onChange={(next) => emit(next, now.current.pending)}
      onQuery={(q) => { setPending(q); emit(now.current.tokens, q); }}
      search={search} parse={(text) => (invalidAddresses(text).length ? [] : parseAddressList(text).map(item))}
      {...(placeholder && !tokens.length ? { placeholder } : {})} {...(error ? { error } : {})} disabled={!!disabled} autoFocus={!!autoFocus} />
  );
}
