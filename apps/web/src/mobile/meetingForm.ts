// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Blätter einer Besprechung in der iPhone-App: Titel, Kontext und Sprecher. Im Browser sind es Felder im Block
// (packages/editor, blocks/meeting.tsx); geschrieben wird mit denselben Befehlen.
import { addMeetingContext, meetingInfo, mergeSpeakers, plainText, renameSpeaker, setMeetingTitle, type WorkspaceStore } from "@based/core";
import type { PageRef } from "@based/editor";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { pageDirectory } from "../editorSlot.js";
import { useNativeForm, type NativeForm } from "./nativeForm.js";
import type { ThingForm } from "./pageThings.js";

export type MeetingForm = Extract<ThingForm, { kind: "meeting" | "contextPage" | "contextNote" | "contextText" | "speaker" }>;
export const isMeetingForm = <T extends ThingForm>(ask: T): ask is T & MeetingForm => ask.kind === "meeting" || ask.kind === "contextPage" || ask.kind === "contextNote" || ask.kind === "contextText" || ask.kind === "speaker";

export const CHANGED = "This was changed somewhere else in the meantime. Tap Done again to replace it with yours.";

/** Der Block steht nicht mehr hier: Ein anderes Gerät hat ihn verschoben oder gelöscht. */
export const MOVED = "This block is no longer on this page. Copy your text if you still need it.";

/** Ein Sprecher ohne Namen. */
export const NAMELESS = "Enter a name.";

/** Die Suche ist gescheitert: noch einmal, mit denselben Wörtern. */
export const AGAIN = "search:again";
export const searchLost = (): NativeForm["sections"][number] => ({ id: "lost", items: [
  { kind: "words", id: "lost", label: "The search didn’t work.", tone: "danger" }, { kind: "button", id: AGAIN, label: "Try again", symbol: "arrow.clockwise" }] });

/** Womit das Feld beginnt. */
export function meetingText(store: WorkspaceStore, ask: MeetingForm): string {
  if (ask.kind === "meeting") return plainText(store.blocks.get(ask.id)?.text);
  return ask.kind === "speaker" ? meetingInfo(store, ask.id)?.speakers?.find((s) => s.id === ask.speaker)?.name ?? "" : "";
}

export function useMeetingForm(store: WorkspaceStore, readOnly: boolean, holds: (ask: MeetingForm) => boolean, asked: (MeetingForm & { text: string; was: string }) | undefined, write: (change: { text?: string; was?: string }) => void, close: () => void) {
  /** `undefined`: Es kam noch keine Antwort. */
  const [found, setFound] = useState<PageRef[]>();
  const [lost, setLost] = useState(false), [tries, setTries] = useState(0);
  const [fault, setFault] = useState<string>();
  useEffect(() => { setFault(undefined); }, [asked?.kind, asked?.id]);
  const words = asked?.kind === "contextPage" ? asked.text : undefined;
  useEffect(() => {
    const pages = pageDirectory();
    // Das nächste Blatt beginnt nicht mit den Treffern des vorigen.
    if (words === undefined || !pages) { setFound(words === undefined ? undefined : []); setLost(false); return; }
    let live = true;
    // Was zu anderen Wörtern gehörte, bleibt nach einem Fehler nicht stehen.
    void pages.search(words).then((r) => { if (live) { setFound(r.filter((p) => p.kind !== "row").slice(0, 8)); setLost(false); } }, () => { if (live) { setFound([]); setLost(true); } });
    return () => { live = false; };
  }, [words, tries]);
  const gone = !!asked && store.blocks.get(asked.id)?.type !== "meeting";
  // Gesperrt oder in den Papierkorb gelegt, während das Blatt offen war: Nichts davon kommt noch an (NativeThings.tsx schließt es).
  const still = useRef(readOnly);
  useLayoutEffect(() => { still.current = readOnly; }, [readOnly]);
  useNativeForm(asked && !gone && (!readOnly || asked.kind === "contextText") ? describe(store, asked, found, lost, fault) : undefined, {
    set: (_, value) => { write({ text: String(value) }); setFault(undefined); }, search: (text) => write({ text }), close,
    press: (id) => {
      if (still.current) { close(); return; }
      if (id === AGAIN) { setTries((n) => n + 1); return; }
      if (!asked) return;
      if (!holds(asked)) { setFault(MOVED); return; }
      if (asked.kind === "speaker") mergeSpeakers(store, asked.id, asked.speaker || undefined, id);
      else { const page = found?.find((p) => p.id === id); if (!page) return; addMeetingContext(store, asked.id, { kind: "page", pageID: page.id, title: page.title }); }
      close();
    },
    save: () => {
      if (!asked) return;
      if (still.current) { close(); return; }
      const text = asked.text.trim(), now = meetingText(store, asked);
      if (asked.kind !== "contextNote" && asked.text === asked.was) { close(); return; }
      // Ein leerer Name wäre keiner: Das Blatt bleibt, statt still den alten zu behalten.
      if (asked.kind === "speaker" && !text) { setFault(NAMELESS); return; }
      if (!holds(asked)) { setFault(MOVED); return; }
      if (asked.kind !== "contextNote" && now !== asked.was && now !== text) { write({ was: now }); setFault(CHANGED); return; }
      if (asked.kind === "meeting") { if (text !== now) setMeetingTitle(store, asked.id, text); }
      else if (text && asked.kind === "contextNote") addMeetingContext(store, asked.id, { kind: "text", text });
      else if (text && asked.kind === "speaker" && text !== now) renameSpeaker(store, asked.id, asked.speaker || undefined, text);
      close();
    },
  });
}

function describe(store: WorkspaceStore, asked: MeetingForm & { text: string }, found: readonly PageRef[] | undefined, lost: boolean, fault: string | undefined): NativeForm {
  if (asked.kind === "contextPage") {
    return { id: "meeting-page", title: "Link a page", close: "Cancel", ...(fault ? { error: fault } : {}), search: { placeholder: "Search pages…", value: asked.text },
      sections: [{ id: "found", items: (found ?? []).map((p) => ({ kind: "button" as const, id: p.id, label: p.title || "Untitled", symbol: "doc.text", ...(p.path ? { detail: p.path } : {}) })), ...(!found || found.length || lost ? {} : { note: "No page found." }) }, ...(lost ? [searchLost()] : [])] };
  }
  if (asked.kind === "contextText") {
    const words = meetingInfo(store, asked.id)?.context?.find((c) => c.id === asked.item)?.text ?? "";
    return { id: "meeting-text-" + asked.item, title: "Context note", close: "Done", half: true, sections: [{ id: "text", items: [{ kind: "words", id: "text", label: words }] }] };
  }
  const field = (label: string, placeholder: string, long?: true): NativeForm["sections"][number] => ({ id: "text", items: [{ kind: "text", id: "text", label, placeholder, value: asked.text, focus: true, ...(long ? { long } : {}) }] });
  const base = { close: "Cancel", half: true as const, save: { label: "Done" }, ...(fault ? { error: fault } : {}) };
  if (asked.kind === "meeting") return { ...base, id: "meeting-title", title: "Meeting title", sections: [field("Meeting title", "Meeting notes")] };
  if (asked.kind === "contextNote") return { ...base, id: "meeting-note", title: "Add a note", save: { label: "Add", ...(asked.text.trim() ? {} : { disabled: true as const }) }, sections: [field("Context note", "Agenda, names, background…", true)] };
  const who = asked.kind === "speaker" ? asked.speaker : "", others = (meetingInfo(store, asked.id)?.speakers ?? []).filter((s) => s.id !== who);
  return { ...base, id: "meeting-speaker-" + who, title: "Speaker name", sections: [field("Speaker name", "Unknown"), ...(others.length ? [{ id: "same", title: "Same person as…", items: others.map((s) => ({ kind: "button" as const, id: s.id, label: s.name, symbol: "person" })) }] : [])] };
}
