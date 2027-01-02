// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gesprächsführung im Chat nach Vorbild Odysseus (github.com/odysseus-dev/odysseus, AGPL-3.0-or-later): Slash-Menü
// über dem Eingabefeld, Hinweis „Editing a message“, Umbenennen-Dialog, Kurzmeldung. Das Eingabefeld selbst
// (components/Composer.tsx) bleibt unverändert: Text kommt über `onDraftChange` herein und über `fillComposer` hinaus.
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedDialog, BasedField, BasedFieldList, BasedTextArea, BasedToast } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { CHAT_COMMANDS, filterChatCommands, slashQuery, type ChatCommand, type SkillDraft } from "./commands.js";

/**
 * Text ins Eingabefeld schreiben, als hätte man ihn getippt (React hört auf `input`): Composer besitzt seinen Text
 * selbst; so braucht er keine neue Schnittstelle. Setzt den Cursor ans Ende und fokussiert.
 */
export function fillComposer(inputID: string, text: string) {
  const el = document.getElementById(inputID);
  if (!(el instanceof HTMLTextAreaElement) && !(el instanceof HTMLInputElement)) return;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.focus();
  el.setSelectionRange(text.length, text.length);
}

/** Zustand des Slash-Menüs aus dem Entwurf: Treffer, gewählte Zeile, und ob Esc es für diesen Text geschlossen hat. */
export function useSlashMenu(draft: string, skills: readonly ChatCommand[] = []) {
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string>();
  const query = slashQuery(draft);
  const items: ChatCommand[] = query === undefined || dismissed === draft ? [] : filterChatCommands(query, [...CHAT_COMMANDS, ...skills]);
  useEffect(() => setActive(0), [query]);
  // Escape gilt dem Text, der da steht. Nach einer Änderung ist auch derselbe Text wieder ein neuer.
  if (dismissed !== undefined && dismissed !== draft) setDismissed(undefined);
  return {
    items,
    active: Math.min(active, Math.max(0, items.length - 1)),
    move: (d: number) => setActive((a) => (items.length ? (a + d + items.length) % items.length : 0)),
    dismiss: () => setDismissed(draft),
  };
}

/** Die Befehle als Liste am Feld, dieselbe wie „/“ auf Home; der Fokus bleibt im Text. */
export function SlashMenu({ items, active, onPick }: { items: readonly ChatCommand[]; active: number; onPick: (c: ChatCommand) => void }) {
  if (items.length === 0) return null;
  return <BasedFieldList label="Commands" testID="chat-commands" active={active} onPick={(i) => onPick(items[i]!)} accept={{ keys: "Tab", label: "complete" }}
    items={items.map((c) => ({ id: c.name, title: `/${c.name}`, description: c.description, ...(c.hint ? { hint: c.hint } : {}), ...(c.skill ? { kind: "Skill" } : {}) }))} />;
}

/** Über dem Feld, solange eine frühere Nachricht bearbeitet wird: Senden ersetzt sie und alles danach. */
export function EditingBar({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="chat-editing" role="status" data-testid="chat-editing">
      <span className="t-desc">Sending replaces this message and everything after it.</span>
      <BasedButton variant="ghost" label="Cancel" keys="Escape" onClick={onCancel} />
    </div>
  );
}

/** „Save as skill…“: den Entwurf aus dem Austausch prüfen und ändern, dann speichern. */
export const SaveSkillDialog = guarded("SaveSkillDialog", SaveSkillDialogContent);
function SaveSkillDialogContent({ draft, onClose, onSave }: { draft: SkillDraft | undefined; onClose: () => void; onSave: (d: SkillDraft) => Promise<void> }) {
  const [value, setValue] = useState<SkillDraft>({ name: "", description: "", body: "" });
  const [needed, setNeeded] = useState(!!draft);
  if (draft && !needed) setNeeded(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const saving = useRef(false);
  useEffect(() => { if (draft) { setValue(draft); setError(undefined); } }, [draft]);
  const submit = () => {
    if (saving.current) return;
    if (!value.name.trim() || !value.body.trim()) { setError("A skill needs a name and instructions."); return; }
    saving.current = true;
    setBusy(true);
    onSave({ name: value.name.trim(), description: value.description.trim(), body: value.body.trim() })
      .then(onClose, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => { saving.current = false; setBusy(false); });
  };
  // Erst beim ersten Entwurf bauen: Kopf und Feld holen sich beim Einhängen den Fokus, auch wenn der Dialog zu ist. In WebKit
  // verlor das Chatfeld ihn dadurch manchmal, kaum dass das Panel offen war.
  if (!needed) return null;
  return (
    <BasedDialog open={!!draft} onClose={onClose} title="Save as skill" form busy={busy} onSubmit={submit} testID="chat-save-skill"
      actions={<><BasedButton variant="ghost" label="Cancel" disabled={busy} onClick={onClose} /><BasedButton variant="primary" label="Save skill" keys="Mod+Enter" busy={busy} onClick={submit} /></>}>
      <BasedField label="Name" value={value.name} onChange={(name) => setValue((v) => ({ ...v, name }))} autoFocus />
      <BasedField label="When to use it" value={value.description} onChange={(description) => setValue((v) => ({ ...v, description }))} />
      <BasedTextArea label="Instructions" rows={8} value={value.body} onChange={(body) => setValue((v) => ({ ...v, body }))} error={error} />
    </BasedDialog>
  );
}

/** Eine Kurzmeldung zur Zeit (Export, /compact, Fehler eines Befehls). */
export function useChatToast() {
  const [text, setText] = useState<string>();
  const node = <BasedToast open={!!text} onClose={() => setText(undefined)} testID="chat-toast">{text}</BasedToast>;
  return { show: setText, node };
}
