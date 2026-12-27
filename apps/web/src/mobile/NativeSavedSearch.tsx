// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: eine Suche speichern oder ändern, in der iPhone-App als Blatt (FormSheet.swift). Felder, Prüfung und Speichern
// sind die des Browsers (`useSavedForm`).
import type { MailSavedInput } from "@based/brain/mail";
import { useSavedForm } from "../mail/SavedSearch.js";
import type { MailState, MailStore } from "../mail/store.js";
import { useNativeForm } from "./nativeForm.js";

export function NativeSavedSearch({ input, s, store }: { input: MailSavedInput; s: MailState; store: MailStore }) {
  const f = useSavedForm(input, s, store), { apply } = f, id = input.id;
  const changed = f.name !== input.name || f.q !== input.q || (apply.to ?? "") !== (input.apply?.to ?? "") || !!apply.read !== !!input.apply?.read || !!apply.flag !== !!input.apply?.flag;
  // Fehlt das Suchwort, steht der Satz am Feld; was der Server sagt, gehört zum ganzen Blatt.
  const missing = f.error && !f.q.trim();
  useNativeForm({
    id: "saved-search:" + (id ?? "new"), title: id ? "Edit saved search" : "Save search", close: "Cancel", save: { label: "Save" },
    ...(f.busy ? { busy: true as const } : {}), ...(f.error && !missing ? { error: f.error } : {}), ...(changed ? { dirty: true as const } : {}),
    sections: [
      { id: "search", items: [
        { kind: "text", id: "name", label: "Name", value: f.name, placeholder: f.q || "Invoices", ...(id ? {} : { focus: true as const }) },
        { kind: "text", id: "q", label: "Search for", value: f.q, placeholder: "from:bank OR invoice", keys: "code", ...(missing ? { problem: f.error! } : {}) },
      ] },
      { id: "rule", title: "When new mail matches", items: [
        { kind: "pick", id: "to", label: "New mail", value: apply.to ?? "", choices: f.places },
        { kind: "toggle", id: "read", label: "Mark as read", on: !!apply.read }, { kind: "toggle", id: "flag", label: "Flag", on: !!apply.flag },
      ] },
      ...(id ? [{ id: "delete", items: [{ kind: "button" as const, id: "delete", label: "Delete", role: "danger" as const, ...(f.busy ? { disabled: true as const } : {}) }] }] : []),
    ],
  }, {
    set: (field, value) => {
      if (f.busy) return;
      if (field === "name") f.setName(String(value));
      else if (field === "q") f.setQ(String(value));
      else if (field === "to") f.setApply((now) => ({ ...now, to: String(value) || undefined }));
      else if (field === "read") f.setApply((now) => ({ ...now, read: value === true }));
      else if (field === "flag") f.setApply((now) => ({ ...now, flag: value === true }));
    },
    press: (what) => { if (what !== "delete" || !id || f.busy) return; store.showSavedForm(undefined); void store.deleteSearch(id); },
    save: f.save, close: () => { if (!f.busy) store.showSavedForm(undefined); },
  });
  return null;
}
