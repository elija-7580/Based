// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Blätter einer Besprechung in der iPhone-App: Titel, Kontext und Sprecher. Im Browser sind es Felder im Block
// (packages/editor, blocks/meeting.tsx); geschrieben wird mit denselben Befehlen.
import { addMeetingContext, meetingInfo, mergeSpeakers, plainText, renameSpeaker, setMeetingTitle, type WorkspaceStore } from "@based/core";
import type { PageRef } from "@based/editor";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { pageDirectory } from "../editorSlot.js";
import { useNativeForm, type NativeForm } from "./nativeForm.js";
import type { ThingForm } from "./pageThings.js";

export type MeetingForm = Extract<ThingForm, { kind: "meeting" | "contextPage" | "contextNote" | "speaker" }>;
export const isMeetingForm = <T extends ThingForm>(ask: T): ask is T & MeetingForm => ask.kind === "meeting" || ask.kind === "contextPage" || ask.kind === "contextNote" || ask.kind === "speaker";

/** Womit das Feld beginnt. */
export function meetingText(store: WorkspaceStore, ask: MeetingForm): string {
  if (ask.kind === "meeting") return plainText(store.blocks.get(ask.id)?.text);
  return ask.kind === "speaker" ? meetingInfo(store, ask.id)?.speakers?.find((s) => s.id === ask.speaker)?.name ?? "" : "";
}

export function useMeetingForm(store: WorkspaceStore, readOnly: boolean, asked: (MeetingForm & { text: string }) | undefined, write: (text: string) => void, close: () => void) {
  const [found, setFound] = useState<PageRef[]>([]);
  const words = asked?.kind === "contextPage" ? asked.text : undefined;
  useEffect(() => {
    const pages = pageDirectory();
    if (words === undefined || !pages) return;
    let live = true;
    void pages.search(words).then((r) => { if (live) setFound(r.filter((p) => p.kind !== "row").slice(0, 8)); }, () => undefined);
    return () => { live = false; };
  }, [words]);
  const gone = !!asked && store.blocks.get(asked.id)?.type !== "meeting";
  // Gesperrt oder in den Papierkorb gelegt, während das Blatt offen war: Es schließt, und nichts davon kommt noch an.
  const still = useRef(readOnly), shut = useEffectEvent(close);
  useLayoutEffect(() => { still.current = readOnly; }, [readOnly]);
  useEffect(() => { if (readOnly && asked) shut(); }, [readOnly, asked]);
  useNativeForm(asked && !gone && !readOnly ? describe(store, asked, found) : undefined, {
    set: (_, value) => write(String(value)), search: write, close,
    press: (id) => {
      if (still.current) { close(); return; }
      if (asked?.kind === "speaker") mergeSpeakers(store, asked.id, asked.speaker || undefined, id);
      else if (asked) { const page = found.find((p) => p.id === id); if (page) addMeetingContext(store, asked.id, { kind: "page", pageID: page.id, title: page.title }); }
      close();
    },
    save: () => {
      if (!asked) return;
      if (still.current) { close(); return; }
      const text = asked.text.trim();
      if (asked.kind === "meeting") { if (text !== plainText(store.blocks.get(asked.id)?.text)) setMeetingTitle(store, asked.id, text); }
      else if (text && asked.kind === "contextNote") addMeetingContext(store, asked.id, { kind: "text", text });
      else if (text && asked.kind === "speaker" && text !== meetingText(store, asked)) renameSpeaker(store, asked.id, asked.speaker || undefined, text);
      close();
    },
  });
}

function describe(store: WorkspaceStore, asked: MeetingForm & { text: string }, found: readonly PageRef[]): NativeForm {
  if (asked.kind === "contextPage") {
    return { id: "meeting-page", title: "Link a page", close: "Cancel", search: { placeholder: "Search pages…", value: asked.text },
      sections: [{ id: "found", items: found.map((p) => ({ kind: "button" as const, id: p.id, label: p.title || "Untitled", symbol: "doc.text", ...(p.path ? { detail: p.path } : {}) })), ...(found.length ? {} : { note: "No page found." }) }] };
  }
  const field = (label: string, placeholder: string, long?: true): NativeForm["sections"][number] => ({ id: "text", items: [{ kind: "text", id: "text", label, placeholder, value: asked.text, focus: true, ...(long ? { long } : {}) }] });
  const base = { close: "Cancel", half: true as const, save: { label: "Done" } };
  if (asked.kind === "meeting") return { ...base, id: "meeting-title", title: "Meeting title", sections: [field("Meeting title", "Meeting notes")] };
  if (asked.kind === "contextNote") return { ...base, id: "meeting-note", title: "Add a note", save: { label: "Add", ...(asked.text.trim() ? {} : { disabled: true as const }) }, sections: [field("Context note", "Agenda, names, background…", true)] };
  const who = asked.kind === "speaker" ? asked.speaker : "", others = (meetingInfo(store, asked.id)?.speakers ?? []).filter((s) => s.id !== who);
  return { ...base, id: "meeting-speaker-" + who, title: "Speaker name", sections: [field("Speaker name", "Unknown"), ...(others.length ? [{ id: "same", title: "Same person as…", items: others.map((s) => ({ kind: "button" as const, id: s.id, label: s.name, symbol: "person" })) }] : [])] };
}
