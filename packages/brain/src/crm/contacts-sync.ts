// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte-Abgleich in beide Richtungen (Elijá, 14.12.2026: „ich brauche einen Sync zwischen meiner Kontakte-App am
// Handy usw. und dem auf Based“). Das Telefonregister vom 13.12. (apps/server/src/carddav.ts) zeigt Personen nur
// lesend als eigenes Konto am iPhone; Kontakte vom Handy kamen nie nach Based. Hier gleicht der Server die Personen
// mit dem Adressbuch ab, das die Kontakte-App ohnehin auf alle Geräte bringt (iCloud, später Infomaniak …):
//
//   neu am Handy            → neue Person in Based (in deiner Personen-Datenbank, sonst in der CRM-Liste)
//   neu in Based            → neue Karte im Adressbuch (Personen mit Telefon oder E-Mail)
//   geändert auf einer Seite → auf der anderen geändert, Feld für Feld (Name, Telefon, E-Mail, Firma, Rolle)
//   geändert auf beiden      → je Feld gewinnt das Handy, andere Felder beider Seiten bleiben
//   gelöscht am Handy        → in Based archiviert (CRM-Liste) bzw. in den Papierkorb (deine Datenbank)
//   archiviert/gelöscht in Based → Karte im Adressbuch gelöscht
//
// Was Based nicht kennt (Fotos, Adressen, weitere Nummern), bleibt auf der Karte (contacts-vcard.ts). Verschwinden auf
// einmal viele Kontakte (mehr als ein Viertel, mindestens 6), löscht der Abgleich nichts und meldet `held`, bis der
// Mensch es bestätigt – ein falsch gewähltes Adressbuch oder ein Wechsel der Personen-Datenbank leert so nichts.
//
// Der Stand (welche Karte zu welcher Person gehört, letzter gemeinsamer Wert je Feld) liegt beim Aufrufer (Server,
// eigene Datei), nicht im Arbeitsbereich: kein neues Record-Format (docs/data-format.md).
import { dbops, derivedID, trashPages, type WorkspaceStore } from "@based/core";
import { CalDavError } from "../calendar/caldav.js";
import { CONTACT_FIELDS, cardFields, isGroupCard, newCard, patchCard, type ContactFields } from "./contacts-vcard.js";
import type { ContactBook } from "./contacts-carddav.js";
import { allPeople, ensurePeopleColumns, ensureSpace, newID, PEOPLE_DB_ID, updateRecord, type PersonItem } from "./customers.js";
import { isSourceRow, peopleSource } from "./peopleSource.js";

export interface SyncedCard {
  /** Person in Based. */
  id: string;
  etag?: string | undefined;
  /** Letzter gemeinsamer Stand (Grundlage für den Drei-Wege-Vergleich). */
  base: ContactFields;
}

export interface ContactsSyncState {
  /** Adressbuch (volle Adresse). */
  book?: string | undefined;
  ctag?: string | undefined;
  /** Karte (volle Adresse) → Person. */
  cards: Record<string, SyncedCard>;
  /** Karten, die keine Personen sind (Gruppen), mit ETag. */
  ignored?: Record<string, string> | undefined;
}

export interface ContactsSyncReport {
  /** Neu in Based. */
  added: number;
  /** In Based geändert. */
  updated: number;
  /** In Based archiviert / in den Papierkorb. */
  archived: number;
  /** Neu im Adressbuch. */
  addedOnPhone: number;
  updatedOnPhone: number;
  deletedOnPhone: number;
  /** Beim ersten Abgleich zusammengeführt (eindeutige E-Mail oder Nummer). */
  linked: number;
  /** Zurückgehaltene Löschungen (zu viele auf einmal); `allowDeletes` gibt sie frei. */
  held?: { inBased: number; onPhone: number; approval?: string } | undefined;
  /** Nichts zu tun (CTag gleich, nichts in Based geändert). */
  unchanged?: boolean | undefined;
}

export interface ContactsSyncOptions {
  /** Zurückgehaltene Löschungen diesmal ausführen. */
  allowDeletes?: boolean | undefined;
  /** Separately connected address books require explicit approval even for one deletion. */
  holdAllDeletes?: boolean;
  approvedDeletions?: string;
  /** Stop if an account was disabled or removed during discovery. */
  active?: () => boolean;
}

const fieldsOf = (p: PersonItem): ContactFields => ({ name: p.name.trim(), phone: (p.phone ?? "").trim(), email: (p.email ?? "").trim().toLowerCase(), company: (p.companyName ?? "").trim(), title: (p.title ?? "").trim() });
const same = (a: ContactFields, b: ContactFields) => CONTACT_FIELDS.every((k) => a[k] === b[k]);
const digits = (s: string) => s.replace(/\D/g, "").replace(/^00/, "");
const eligible = (p: PersonItem) => !p.archived && !!(p.phone || p.email);

/** Drei-Wege je Feld: was eine Seite geändert hat, gilt; haben beide dasselbe Feld geändert, gilt das Handy. */
export function mergeFields(base: ContactFields, local: ContactFields, remote: ContactFields): ContactFields {
  const out = { ...local };
  for (const k of CONTACT_FIELDS) out[k] = remote[k] !== base[k] ? remote[k] : local[k];
  return out;
}

/** Erstes Zusammenführen ohne gemeinsamen Stand: Leeres füllt die andere Seite, sonst gilt das Handy. */
const firstMerge = (local: ContactFields, remote: ContactFields): ContactFields => {
  const out = { ...local };
  for (const k of CONTACT_FIELDS) out[k] = remote[k] || local[k];
  return out;
};

/** Patch für `updateRecord`: nur geänderte Felder. */
function patchOf(from: ContactFields, to: ContactFields) {
  const p: { name?: string; phone?: string; email?: string; companyName?: string; title?: string } = {};
  if (from.name !== to.name && to.name) p.name = to.name;
  if (from.phone !== to.phone) p.phone = to.phone;
  if (from.email !== to.email) p.email = to.email;
  if (from.company !== to.company) p.companyName = to.company;
  if (from.title !== to.title) p.title = to.title;
  return p;
}

/** Neue Person aus einer Karte: in deiner Personen-Datenbank, wenn du eine gewählt hast, sonst in der CRM-Liste. */
function createPerson(store: WorkspaceStore, f: ContactFields): string | undefined {
  const name = f.name || f.company || f.email || f.phone || "New contact";
  const src = peopleSource(store);
  let id: string | undefined;
  if (src) id = dbops.addRow(store, src.databaseID, { title: name });
  else {
    ensureSpace(store);
    if (f.title) ensurePeopleColumns(store);
    id = dbops.addRow(store, PEOPLE_DB_ID, { title: name });
  }
  if (!id) return undefined;
  updateRecord(store, id, { ...(f.email ? { email: f.email } : {}), ...(f.phone ? { phone: f.phone } : {}), ...(f.title ? { title: f.title } : {}), companyName: f.company });
  return id;
}

/** Ein Lauf. Gibt den neuen Stand zurück (der alte bleibt unverändert) und was passiert ist. */
export async function syncContacts(store: WorkspaceStore, book: ContactBook, prev: ContactsSyncState, o: ContactsSyncOptions = {}): Promise<{ state: ContactsSyncState; report: ContactsSyncReport }> {
  const state: ContactsSyncState = { ...prev, cards: { ...prev.cards }, ignored: { ...(prev.ignored ?? {}) } };
  const report: ContactsSyncReport = { added: 0, updated: 0, archived: 0, addedOnPhone: 0, updatedOnPhone: 0, deletedOnPhone: 0, linked: 0 };
  const people = allPeople(store);
  const live = new Map(people.filter((p) => !p.archived).map((p) => [p.id, p]));
  const mappedIDs = new Set(Object.values(state.cards).map((c) => c.id));

  // Nichts zu tun? (ein PROPFIND statt der ganzen Liste)
  const ctag = await book.ctag();
  const localDirty = Object.values(state.cards).some((c) => { const p = live.get(c.id); return !p || !same(fieldsOf(p), c.base); })
    || people.some((p) => eligible(p) && !mappedIDs.has(p.id));
  if (ctag && state.ctag === ctag && !localDirty) return { state, report: { ...report, unchanged: true } };

  const remote = new Map((await book.list()).map((r) => [r.href, r.etag]));
  const want = new Set<string>();
  for (const [href, etag] of remote) {
    const m = state.cards[href];
    if (m) {
      const p = live.get(m.id);
      if (m.etag === undefined || m.etag !== etag || (p && !same(fieldsOf(p), m.base))) want.add(href);
    } else if (state.ignored![href] === undefined || state.ignored![href] !== (etag ?? "")) want.add(href);
  }
  const cards = new Map((await book.fetch([...want])).map((c) => [c.href, c]));

  interface RemoteWrite { href: string; vcard: string; etag?: string | undefined; base: ContactFields; id: string }
  const remoteUpdates: RemoteWrite[] = [];
  const localUpdates: { id: string; from: ContactFields; to: ContactFields }[] = [];
  const localCreates: { href: string; etag?: string | undefined; f: ContactFields }[] = [];
  const archiveLocal: string[] = [];
  const deleteRemote: { href: string; etag?: string | undefined }[] = [];

  for (const [href, m] of Object.entries(state.cards)) {
    const p = live.get(m.id);
    if (!remote.has(href)) {
      if (p) archiveLocal.push(m.id);
      else delete state.cards[href];
      continue;
    }
    if (!p) { deleteRemote.push({ href, etag: remote.get(href) }); continue; }
    const card = cards.get(href);
    if (!card) continue;
    const lf = fieldsOf(p), rf = cardFields(card.vcard);
    const merged = mergeFields(m.base, lf, rf);
    if (!same(merged, lf)) localUpdates.push({ id: p.id, from: lf, to: merged });
    if (!same(merged, rf)) remoteUpdates.push({ href, vcard: patchCard(card.vcard, merged), etag: card.etag, base: merged, id: p.id });
    else state.cards[href] = { id: p.id, etag: card.etag, base: merged };
  }

  // Link new cards only by an unambiguous address or full number. A name alone, conflicting
  // identifiers or a shared business number can refer to different people.
  const free = people.filter((p) => !p.archived && !mappedIDs.has(p.id));
  const taken = new Set<string>();
  const byEmail = new Map<string, PersonItem | null>(), byPhone = new Map<string, PersonItem | null>();
  for (const p of free) {
    const email = p.email?.trim().toLowerCase();
    const phone = digits(p.phone ?? "");
    if (email) byEmail.set(email, byEmail.has(email) ? null : p);
    if (phone.length >= 6) byPhone.set(phone, byPhone.has(phone) ? null : p);
  }
  for (const [href, etag] of remote) {
    if (state.cards[href]) continue;
    const card = cards.get(href);
    if (!card) continue;
    if (isGroupCard(card.vcard)) { state.ignored![href] = etag ?? ""; continue; }
    const rf = cardFields(card.vcard);
    const email = byEmail.get(rf.email), phone = byPhone.get(digits(rf.phone));
    const hit = email ?? phone;
    if (hit && !taken.has(hit.id) && !(email && phone && email.id !== phone.id) &&
        !(hit.email && rf.email && hit.email.trim().toLowerCase() !== rf.email)) {
      taken.add(hit.id);
      report.linked += 1;
      const lf = fieldsOf(hit), merged = firstMerge(lf, rf);
      if (!same(merged, lf)) localUpdates.push({ id: hit.id, from: lf, to: merged });
      if (!same(merged, rf)) remoteUpdates.push({ href, vcard: patchCard(card.vcard, merged), etag: card.etag, base: merged, id: hit.id });
      else state.cards[href] = { id: hit.id, etag: card.etag, base: merged };
      continue;
    }
    localCreates.push({ href, etag: card.etag, f: rf });
  }
  const remoteCreates = free.filter((p) => eligible(p) && !taken.has(p.id));

  // Viele Löschungen auf einmal: zurückhalten.
  const mapped = Object.keys(prev.cards).length;
  const limit = o.holdAllDeletes ? 0 : Math.max(5, Math.floor(mapped / 4));
  const approval = o.holdAllDeletes ? derivedID("contacts-deletions", state.book ?? "", JSON.stringify([...archiveLocal].sort()),
    JSON.stringify(deleteRemote.map((r) => [r.href, r.etag]).sort())) : undefined;
  if ((!o.allowDeletes || (approval && approval !== o.approvedDeletions)) && (archiveLocal.length > limit || deleteRemote.length > limit)) {
    report.held = { inBased: archiveLocal.length, onPhone: deleteRemote.length, ...(approval ? { approval } : {}) };
    archiveLocal.length = 0;
    deleteRemote.length = 0;
  }

  const checkActive = () => { if (o.active && !o.active()) throw new CalDavError("Contacts sync paused.", 409); };
  checkActive();
  // Based: in einem Schritt (eine Rückgängig-Einheit, ein Sync-Schub an die Geräte).
  if (localUpdates.length || localCreates.length || archiveLocal.length) {
    const src = peopleSource(store);
    store.atomic("Contacts sync", () => {
      for (const u of localUpdates) { updateRecord(store, u.id, patchOf(u.from, u.to)); report.updated += 1; }
      for (const c of localCreates) {
        const id = createPerson(store, c.f);
        if (!id) continue;
        state.cards[c.href] = { id, etag: c.etag, base: c.f };
        report.added += 1;
      }
      const trash: string[] = [];
      for (const id of archiveLocal) {
        if (src && isSourceRow(store.blocks.get(id), src)) trash.push(id);
        else updateRecord(store, id, { archived: true });
        report.archived += 1;
      }
      if (trash.length) trashPages(store, trash);
    });
    for (const id of archiveLocal) for (const [href, m] of Object.entries(state.cards)) if (m.id === id) delete state.cards[href];
  }

  // Adressbuch: ändern, anlegen, löschen. Eine geänderte Karte (412) holt der nächste Lauf.
  let wrote = false;
  for (const u of remoteUpdates) {
    checkActive();
    try {
      const etag = await book.put(u.href, u.vcard, u.etag);
      state.cards[u.href] = { id: u.id, etag, base: u.base };
      report.updatedOnPhone += 1;
      wrote = true;
    } catch (e) {
      if (!(e instanceof CalDavError && (e.status === 412 || e.status === 404))) throw e;
    }
  }
  for (const p of remoteCreates) {
    checkActive();
    const f = fieldsOf(p);
    const uid = newID();
    const r = await book.create(uid, newCard(uid, f));
    state.cards[r.href] = { id: p.id, etag: r.etag, base: f };
    report.addedOnPhone += 1;
    wrote = true;
  }
  for (const d of deleteRemote) {
    checkActive();
    try { await book.delete(d.href, d.etag); } catch (e) {
      if (!(e instanceof CalDavError && (e.status === 404 || e.status === 412))) throw e;
      if (e.status === 412) continue;
    }
    delete state.cards[d.href];
    report.deletedOnPhone += 1;
    wrote = true;
  }
  // Nach eigenem Schreiben den CTag nicht übernehmen: der nächste Lauf liest die Liste und bestätigt die neuen ETags.
  state.ctag = wrote || report.held ? undefined : ctag;
  return { state, report };
}
