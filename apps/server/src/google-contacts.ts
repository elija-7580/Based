// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { CalDavError } from "@based/brain/calendar";
import { cardFields, newCard, type ContactBook, type ContactFields } from "@based/brain/crm";

interface Value { value?: string; type?: string; metadata?: { primary?: boolean } }
interface Organization { name?: string; title?: string; metadata?: { primary?: boolean }; [key: string]: unknown }
interface Person {
  resourceName: string;
  etag: string;
  metadata: { sources: { type: string; id?: string; etag?: string }[] };
  names?: { displayName?: string; givenName?: string; familyName?: string }[];
  emailAddresses?: Value[];
  phoneNumbers?: Value[];
  organizations?: Organization[];
}

const fields = "names,emailAddresses,phoneNumbers,organizations,metadata";
const root = "https://people.googleapis.com/v1/";
const resource = /^people\/[A-Za-z0-9_-]+$/;
const first = <T extends { metadata?: { primary?: boolean } }>(items: T[] = []) => items.find((x) => x.metadata?.primary) ?? items[0];

function values(person: Person): ContactFields {
  const org = first(person.organizations);
  return {
    name: person.names?.[0]?.displayName ?? person.names?.[0]?.givenName ?? "",
    email: first(person.emailAddresses)?.value?.trim().toLowerCase() ?? "",
    phone: first(person.phoneNumbers)?.value ?? "",
    company: org?.name ?? "", title: org?.title ?? "",
  };
}

function replaceValue(prior: Value[] = [], value: string) {
  const selected = first(prior);
  return selected ? prior.flatMap((v) => {
    const next = v === selected ? value : v.value;
    return next ? [{ value: next, ...(v.type ? { type: v.type } : {}) }] : [];
  }) : value ? [{ value }] : [];
}

/** Send field masks for changed properties only. Google replaces whole arrays, so preserve secondary entries. */
function changed(next: ContactFields, prior?: Person): Record<string, unknown> {
  const previous = prior && values(prior);
  const data: Record<string, unknown> = {};
  if (next.name !== previous?.name && next.name) data.names = [{ givenName: next.name }];
  if (next.phone !== previous?.phone && (prior || next.phone)) data.phoneNumbers = replaceValue(prior?.phoneNumbers, next.phone);
  if (next.email !== previous?.email && (prior || next.email)) data.emailAddresses = replaceValue(prior?.emailAddresses, next.email);
  if ((next.company !== previous?.company || next.title !== previous?.title) && (prior || next.company || next.title)) {
    const entries = prior?.organizations ?? [];
    const selected = first(entries);
    data.organizations = selected ? entries.map((entry) => {
      const copy = { ...entry };
      delete copy.metadata;
      delete copy.formattedType;
      return entry === selected ? { ...copy, name: next.company, title: next.title } : copy;
    }) : [{ name: next.company, title: next.title }];
  }
  return data;
}

function check(person: Person) {
  if (!person || !resource.test(person.resourceName) || !person.etag || !person.metadata?.sources?.some((s) => s.type === "CONTACT" && s.etag)) {
    throw new CalDavError("Google returned an incomplete contact. Try again.", 502);
  }
  return person;
}

/** One full, paginated snapshot per sync. A partial list must never be interpreted as deletions. */
export class GoogleContactsBook implements ContactBook {
  private readonly cache = new Map<string, Person>();
  constructor(private readonly token: string, private readonly request: typeof fetch = fetch) {}

  private async call<T>(path: string, method = "GET", data?: unknown): Promise<T> {
    const r = await this.request(root + path, {
      method, headers: { Authorization: "Bearer " + this.token, "Content-Type": "application/json" },
      ...(data ? { body: JSON.stringify(data) } : {}), redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) throw new CalDavError(r.status === 403 ? "Enable the Google People API and grant Contacts access."
      : r.status === 401 ? "Reconnect Google Contacts." : "Google Contacts could not be reached. Try again.", r.status);
    return (method === "DELETE" ? undefined : await r.json()) as T;
  }

  async ctag() { return undefined; }

  async list() {
    const params = new URLSearchParams({ personFields: fields, pageSize: "1000", sources: "READ_SOURCE_TYPE_CONTACT" });
    const seen = new Set<string>();
    const snapshot = new Map<string, Person>();
    let expected: number | undefined;
    for (;;) {
      const page = await this.call<{ connections?: Person[]; nextPageToken?: string; totalItems?: number; totalPeople?: number }>(
        "people/me/connections?" + params.toString());
      if (!Array.isArray(page.connections) && page.totalItems !== 0 && page.totalPeople !== 0) {
        throw new CalDavError("Incomplete Google contacts list.", 502);
      }
      if (typeof page.totalItems === "number") expected = Math.max(expected ?? 0, page.totalItems);
      for (const person of page.connections ?? []) snapshot.set(check(person).resourceName, person);
      if (!page.nextPageToken) break;
      if (seen.has(page.nextPageToken) || seen.size >= 100) throw new CalDavError("Incomplete Google contacts list.", 502);
      seen.add(page.nextPageToken);
      params.set("pageToken", page.nextPageToken);
    }
    if (expected !== undefined && expected !== snapshot.size) throw new CalDavError("Incomplete Google contacts list.", 502);
    this.cache.clear();
    for (const [href, person] of snapshot) this.cache.set(href, person);
    return [...this.cache].map(([href, p]) => ({ href, etag: p.etag }));
  }

  async fetch(hrefs: readonly string[]) {
    return hrefs.map((href) => {
      const person = this.cache.get(href);
      if (!person) throw new CalDavError("Google contact unavailable.", 404);
      return { href, etag: person.etag, vcard: newCard(href, values(person)) };
    });
  }

  async create(_uid: string, vcard: string) {
    const person = check(await this.call<Person>("people:createContact?personFields=" + fields, "POST", changed(cardFields(vcard))));
    this.cache.set(person.resourceName, person);
    return { href: person.resourceName, etag: person.etag };
  }

  async put(href: string, vcard: string, etag?: string) {
    const previous = this.cache.get(href);
    if (!previous || previous.etag !== etag) throw new CalDavError("Contact changed. Run sync again.", 412);
    const patch = changed(cardFields(vcard), previous);
    const mask = Object.keys(patch).join(",");
    if (!mask) return etag;
    const metadata = { sources: previous.metadata.sources.filter((s) => s.type === "CONTACT") };
    const person = check(await this.call<Person>(href + ":updateContact?personFields=" + fields + "&updatePersonFields=" + mask,
      "PATCH", { ...patch, metadata, etag, resourceName: href }));
    this.cache.set(href, person);
    return person.etag;
  }

  async delete(href: string, etag?: string) {
    if (!this.cache.has(href) || !etag) throw new CalDavError("Contact changed. Run sync again.", 412);
    const current = check(await this.call<Person>(href + "?personFields=" + fields));
    if (current.etag !== etag) throw new CalDavError("Contact changed. Run sync again.", 412);
    await this.call(href + ":deleteContact", "DELETE");
    this.cache.delete(href);
  }
}
