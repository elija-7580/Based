// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail shares the same registry contract as calendars, models and tools.
import { serverLabel } from "../connections/model.js";
import type { ConnectionItem, ConnectionSource } from "../connections/sources.js";
import type { MailAccount } from "@based/brain/mail";
import { createElement, type ComponentType } from "react";
import { AddMailConnection } from "./AddMailConnection.js";
import { AccountForm } from "./AccountForm.js";
import { macMailAccounts, type MacMailAccounts } from "./macAccounts.js";
import { mailStore, type MailStore } from "./store.js";

const InfomaniakMail = (props: { onDone(message?: string): void; onCancel(): void }) => createElement(AddMailConnection, { ...props, provider: "Infomaniak" });

export function createMailConnectionSource(store: () => MailStore = mailStore, mac: () => MacMailAccounts = macMailAccounts): ConnectionSource {
  let version = 0;
  let seen: readonly MailAccount[] | undefined, stuck: string | undefined;
  const problem = () => { const { accounts, unread } = store().getState(); return accounts.length ? undefined : unread; };
  /** Je Konto dieselbe Komponente, solange das Konto dasselbe ist – sonst verlöre ein offenes Formular seinen Zustand. */
  const editors = new Map<string, { account: MailAccount; Edit: ComponentType<{ onDone(message?: string): void }> }>();
  const editor = (account: MailAccount) => {
    const hit = editors.get(account.id);
    if (hit?.account === account) return hit.Edit;
    const Edit = (props: { onDone(message?: string): void }) => createElement(AccountForm, { account, onDone: props.onDone });
    editors.set(account.id, { account, Edit });
    return Edit;
  };
  return {
    id: "mail",
    subscribe(fn) {
      const s = store();
      // Nur Änderungen an den Konten zählen (nicht jede neue Mail in der Liste).
      const off = s.subscribe(() => {
        const now = s.getState().accounts;
        if (now === seen && stuck === problem()) return;
        seen = now;
        stuck = problem();
        version++;
        fn();
      });
      const offMac = mac().subscribe(() => { version++; fn(); });
      void s.init();
      return () => { off(); offMac(); };
    },
    getVersion: () => version,
    problem,
    refresh: () => { if (problem()) void store().init(true); },
    items() {
      const s = store();
      // Konten, die nur im lokalen Server dieser Mac-App liegen: hier steht der eine Schritt, der sie überall verfügbar macht.
      const stranded = mac().getState().map((a): ConnectionItem => ({
        id: `mail-mac:${a.id}`, group: "accounts", name: a.name, detail: a.email, icon: "mail", state: "reconnect", stateText: "Only on this Mac",
        ...(a.imap?.host === "imap.mail.me.com" ? { offerID: "account:icloud" } : {}),
        actions: [{ id: "reconnect", label: "Use on all devices", run: () => mac().share(a.id) }],
      }));
      return [...stranded, ...s.getState().accounts.map((a): ConnectionItem => ({
        id: `mail:${a.id}`,
        ...(a.auth === "google" ? { offerID: "mail:google" } : a.imap?.host === "imap.mail.me.com" ? { offerID: "account:icloud" } : {}),
        account: a.user.toLowerCase(),
        group: "accounts",
        name: a.name,
        detail: [a.email !== a.name ? a.email : "", s.serverURL?.() ? serverLabel(s.serverURL()) : ""].filter(Boolean).join(" · "),
        icon: "mail",
        state: a.state,
        ...(a.stateText ? { stateText: a.stateText } : {}),
        actions: [
          a.state === "paused"
            ? { id: "resume", label: "Resume", run: async () => { await s.updateAccount(a.id, { paused: false }); } }
            : { id: "pause", label: "Pause", run: async () => { await s.updateAccount(a.id, { paused: true }); } },
          { id: "sync", label: "Sync now", run: () => s.syncAccount(a.id) },
          { id: "remove", label: "Remove", danger: true, run: () => s.removeAccount(a.id) },
        ],
        Edit: editor(a),
      }))];
    },
    offers() {
      return [{ id: "mail", group: "accounts", name: "Email (IMAP)", purpose: "Read and answer your mail in Based. Sign in with Google for Gmail or use a password for iCloud and other IMAP accounts.", icon: "mail", keywords: ["gmail", "icloud", "outlook", "imap", "mail"], Form: AddMailConnection },
        // Infomaniak (Abnahme E1): dieselbe Anmeldung, die Server mail.infomaniak.com stehen schon da – auch für eigene Domains.
        { id: "mail:infomaniak", group: "accounts", name: "Infomaniak Mail", purpose: "Read and answer the mail of an Infomaniak address in Based, including addresses on your own domain.", icon: "mail", keywords: ["infomaniak", "ksuite", "ik.me", "ikmail", "etik", "imap", "mail"], Form: InfomaniakMail }];
    },
  };
}

export const mailConnectionSource: ConnectionSource = createMailConnectionSource();
