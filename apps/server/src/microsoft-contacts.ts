// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Outlook-Kontakte (Outlook.com, Hotmail, Microsoft 365) über Microsoft Graph v1.0. Microsoft bietet kein CardDAV.
// Gelesen und geschrieben wird der Standardordner „Contacts“; gleiche Regeln wie bei Google (google-contacts.ts).
import { CalDavError } from "@based/brain/calendar";
import { cardFields, newCard, type ContactBook, type ContactFields } from "@based/brain/crm";

interface Address { address?: string; name?: string }
interface Contact {
  id: string;
  changeKey: string;
  displayName?: string | null;
  givenName?: string | null;
  surname?: string | null;
  emailAddresses?: Address[];
  mobilePhone?: string | null;
  businessPhones?: string[];
  homePhones?: string[];
  companyName?: string | null;
  jobTitle?: string | null;
}

const root = "https://graph.microsoft.com/v1.0/me/contacts";
const select = "id,changeKey,displayName,givenName,surname,emailAddresses,mobilePhone,businessPhones,homePhones,companyName,jobTitle";
const PAGES_MAX = 200;

/** Die Nummer, die Based zeigt, und der Platz, an dem sie steht: Mobil vor Arbeit vor Privat. */
function phoneSlot(c: Contact | undefined): "mobilePhone" | "businessPhones" | "homePhones" {
  if (c?.mobilePhone) return "mobilePhone";
  if (c?.businessPhones?.[0]) return "businessPhones";
  return c?.homePhones?.[0] ? "homePhones" : "mobilePhone";
}

function values(c: Contact): ContactFields {
  return {
    name: c.displayName?.trim() || [c.givenName, c.surname].filter(Boolean).join(" "),
    email: c.emailAddresses?.[0]?.address?.trim().toLowerCase() ?? "",
    phone: c.mobilePhone || c.businessPhones?.[0] || c.homePhones?.[0] || "",
    company: c.companyName ?? "", title: c.jobTitle ?? "",
  };
}

/** Nur geänderte Felder. Graph ersetzt Listen als Ganzes, deshalb gehen weitere Adressen und Nummern wieder mit. */
function changed(next: ContactFields, prior?: Contact): Record<string, unknown> {
  const before = prior && values(prior);
  const data: Record<string, unknown> = {};
  if (next.name && next.name !== before?.name) {
    const words = next.name.split(/\s+/);
    const surname = words.length > 1 ? words.pop()! : "";
    Object.assign(data, { displayName: next.name, givenName: words.join(" "), surname });
  }
  if (next.email !== (before?.email ?? "")) {
    const rest = (prior?.emailAddresses ?? []).slice(1).map(({ address, name }) => ({ address, ...(name ? { name } : {}) }));
    data.emailAddresses = [...(next.email ? [{ address: next.email, name: next.name || next.email }] : []), ...rest];
  }
  if (next.phone !== (before?.phone ?? "")) {
    const slot = phoneSlot(prior);
    data[slot] = slot === "mobilePhone" ? next.phone || null : [...(next.phone ? [next.phone] : []), ...(prior?.[slot] ?? []).slice(1)];
  }
  if (next.company !== (before?.company ?? "")) data.companyName = next.company || null;
  if (next.title !== (before?.title ?? "")) data.jobTitle = next.title || null;
  return data;
}

function check(c: Contact): Contact {
  if (!c || typeof c.id !== "string" || !c.id || !c.changeKey) throw new CalDavError("Outlook returned an incomplete contact. Try again.", 502);
  return c;
}

/** Je Abgleich eine vollständige Liste. Eine halbe Liste darf nie als „gelöscht“ gelten. */
export class MicrosoftContactsBook implements ContactBook {
  private readonly cache = new Map<string, Contact>();
  constructor(private readonly token: string, private readonly request: typeof fetch = fetch) {}

  private async call<T>(url: string, method = "GET", data?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const r = await this.request(url, {
      // Unveränderliche Kennungen: sonst bekäme ein Kontakt beim Verschieben in Outlook eine neue und gälte als gelöscht.
      method, headers: { Authorization: "Bearer " + this.token, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"', ...headers },
      ...(data ? { body: JSON.stringify(data) } : {}), redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) throw new CalDavError(r.status === 401 ? "Reconnect Outlook Contacts." : r.status === 403 ? "Outlook did not allow access to contacts. Reconnect this account."
      : r.status === 404 ? "Not found in Outlook Contacts." : r.status === 412 ? "Contact changed. Run sync again."
      : r.status === 429 ? "Outlook is limiting requests. Based tries again in a few minutes." : "Outlook Contacts could not be reached. Try again.", r.status);
    return (method === "DELETE" ? undefined : await r.json()) as T;
  }

  private one(id: string) { return root + "/" + encodeURIComponent(id); }

  async ctag() { return undefined; }

  async list() {
    const snapshot = new Map<string, Contact>(), seen = new Set<string>();
    let expected: number | undefined;
    let next: string | undefined = `${root}?$select=${select}&$top=200&$count=true`;
    while (next) {
      if (seen.has(next) || seen.size >= PAGES_MAX) throw new CalDavError("Incomplete Outlook contacts list.", 502);
      seen.add(next);
      const page: { value?: Contact[]; "@odata.nextLink"?: string; "@odata.count"?: number } = await this.call(next);
      if (!Array.isArray(page.value)) throw new CalDavError("Incomplete Outlook contacts list.", 502);
      if (typeof page["@odata.count"] === "number") expected = page["@odata.count"];
      for (const c of page.value) snapshot.set(check(c).id, c);
      next = page["@odata.nextLink"];
      // Das Token geht nur an Microsoft Graph, egal was in der Antwort steht.
      if (next !== undefined && (!URL.canParse(next) || new URL(next).origin !== "https://graph.microsoft.com")) throw new CalDavError("Incomplete Outlook contacts list.", 502);
    }
    if (expected !== undefined && snapshot.size < expected) throw new CalDavError("Incomplete Outlook contacts list.", 502);
    this.cache.clear();
    for (const [id, c] of snapshot) this.cache.set(id, c);
    return [...snapshot.values()].map((c) => ({ href: c.id, etag: c.changeKey }));
  }

  async fetch(hrefs: readonly string[]) {
    return hrefs.map((href) => {
      const c = this.cache.get(href);
      if (!c) throw new CalDavError("Outlook contact unavailable.", 404);
      return { href, etag: c.changeKey, vcard: newCard(href, values(c)) };
    });
  }

  async create(_uid: string, vcard: string) {
    const c = check(await this.call<Contact>(root, "POST", changed(cardFields(vcard))));
    this.cache.set(c.id, c);
    return { href: c.id, etag: c.changeKey };
  }

  /** Frisch lesen und vergleichen: was inzwischen in Outlook geändert wurde, wird nicht überschrieben oder gelöscht. */
  private async unchanged(href: string, etag: string | undefined) {
    if (!etag || !this.cache.has(href)) throw new CalDavError("Contact changed. Run sync again.", 412);
    const current = check(await this.call<Contact>(`${this.one(href)}?$select=${select}`));
    if (current.changeKey !== etag) throw new CalDavError("Contact changed. Run sync again.", 412);
    return current;
  }

  async put(href: string, vcard: string, etag?: string) {
    const current = await this.unchanged(href, etag);
    const patch = changed(cardFields(vcard), current);
    if (!Object.keys(patch).length) return etag;
    const c = check(await this.call<Contact>(this.one(href), "PATCH", patch, { "If-Match": `W/"${etag}"` }));
    this.cache.set(href, c);
    return c.changeKey;
  }

  async delete(href: string, etag?: string) {
    await this.unchanged(href, etag);
    await this.call(this.one(href), "DELETE");
    this.cache.delete(href);
  }
}
