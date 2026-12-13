// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail shares the same registry contract as calendars, models and tools.
import { serverLabel } from "../connections/model.js";
import type { ConnectionItem, ConnectionSource } from "../connections/sources.js";
import type { MailAccount } from "@based/brain/mail";
import { createElement, type ComponentType } from "react";
import { AccountForm } from "./AccountForm.js";
import { mailStore, type MailStore } from "./store.js";

function AddMailAccount(props: { onDone(message?: string): void; onCancel(): void }) {
  return createElement(AccountForm, props);
}

export function createMailConnectionSource(store: () => MailStore = mailStore): ConnectionSource {
  let version = 0;
  let seen: readonly MailAccount[] | undefined;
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
        if (now === seen) return;
        seen = now;
        version++;
        fn();
      });
      void s.init();
      return off;
    },
    getVersion: () => version,
    items() {
      const s = store();
      return s.getState().accounts.map((a): ConnectionItem => ({
        id: `mail:${a.id}`,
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
      }));
    },
    offers() {
      return [{ id: "mail", group: "accounts", name: "Email (IMAP)", purpose: "Read and answer your mail in Based. Works with Gmail, iCloud, Outlook and any account that offers IMAP.", icon: "mail", keywords: ["gmail", "icloud", "outlook", "imap", "mail"], Form: AddMailAccount }];
    },
  };
}

export const mailConnectionSource: ConnectionSource = createMailConnectionSource();
