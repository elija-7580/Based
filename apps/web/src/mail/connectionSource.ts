// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail auf der Seite „Connections“: je Konto ein Eintrag (Pause/Resume, Sync now, Remove; Bearbeiten = das
// Formular) und das Angebot „Email (IMAP)“. Die Seite entsteht in einem anderen Zweig
// (apps/web/src/connections/sources.ts) – deshalb stehen die abgesprochenen Formen hier als Kopie, und angemeldet wird
// dort mit `registerConnectionSource(mailConnectionSource)`, sobald die Datei auf main liegt.
import type { MailAccount } from "@based/brain/mail";
import { createElement, type ComponentType } from "react";
import type { IconName } from "../icons.js";
import { AccountForm } from "./AccountForm.js";
import { mailStore, type MailStore } from "./store.js";

export type ConnectionGroup = "accounts" | "tools" | "models";
export interface ConnectionAction { id: string; label: string; run(): Promise<void> | void; danger?: boolean }
export interface ConnectionItem {
  id: string;
  group: ConnectionGroup;
  name: string;
  detail?: string;
  /** Name aus icons.tsx. */
  icon: IconName;
  state: "connected" | "paused" | "reconnect" | "connecting";
  stateText?: string;
  actions: ConnectionAction[];
  Edit?: ComponentType<{ onDone(message?: string): void }>;
}
export interface ConnectionOffer {
  id: string;
  group: ConnectionGroup;
  name: string;
  purpose: string;
  icon: IconName;
  keywords?: string[];
  Form: ComponentType<{ onDone(message?: string): void; onCancel(): void }>;
}
export interface ConnectionSource {
  id: string;
  subscribe(fn: () => void): () => void;
  getVersion(): number;
  items(): ConnectionItem[];
  offers(): ConnectionOffer[];
}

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
        group: "accounts",
        name: a.name,
        ...(a.email !== a.name ? { detail: a.email } : {}),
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
