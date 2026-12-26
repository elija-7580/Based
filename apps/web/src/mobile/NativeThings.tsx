// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbindet die Blöcke ohne Text einer Seite (pageThings.ts) mit der App: Dateien aus dem Speicher, Datenbanken, die
// Rückfrage eines Knopfs, und die Blätter, in denen man Formel, Code oder Adresse schreibt (FormSheet.swift).
import { blockCommands as cmd, createLinkedView, plainText, type WorkspaceStore } from "@based/core";
import { htmlPreviewDoc, htmlThemeAt, watchAppearance } from "@based/editor";
import { systemUI } from "@based/ui/native";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { assetNotice, assets } from "../assetBridge.js";
import { meetingHost, pageDirectory } from "../editorSlot.js";
import { loadTeX, renderTeX } from "../equation.js";
import type { StoreClient } from "../worker/client.js";
import { readRecording } from "./nativeBars.js";
import { isMeetingForm, meetingText, useMeetingForm, type MeetingForm } from "./meetingForm.js";
import { useNativeForm, type NativeForm } from "./nativeForm.js";
import { PageThings, type ThingForm } from "./pageThings.js";

type Asked = ThingForm & { text: string };
type ThingAsked = Exclude<ThingForm, MeetingForm> & { text: string };

/** iOS macht aus geraden Anführungszeichen runde und aus „--“ einen Strich. In Code und Formeln heißt das etwas anderes; standen dort schon welche, bleiben sie. */
export const straight = (text: string, before: string) => (/[“”„‘’—]/.test(before) ? text : text.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replaceAll("—", "--"));

export function useNativeThings({ client, store, pageID, readOnly, later, open, web }: {
  client: StoreClient; store: WorkspaceStore; pageID: string; readOnly: boolean; later: () => void; open: (id: string) => void; web: (blockID: string) => void;
}) {
  const [asked, ask] = useState<Asked>();
  const host = useEffectEvent((what: "later" | "still") => { if (what === "later") later(); return readOnly; }), edit = useEffectEvent((id: string) => web(id));
  const go = useEffectEvent((id: string) => open(id));
  const things = useMemo(() => new PageThings({
    store, pageID, readOnly: () => host("still"), later: () => { host("later"); }, web: (id) => edit(id), open: (id) => go(id),
    page: (id) => pageDirectory()?.get(id)?.title ?? plainText(store.blocks.get(id)?.text),
    pageExists: (id) => { const held = store.blocks.get(id); if (held) return held.trashedAt === undefined; const ref = pageDirectory()?.get(id); return !(ref?.missing || ref?.trashed); },
    include: (id) => client.includeDatabase(pageID, id),
    form: (next) => {
      if (isMeetingForm(next)) { ask({ ...next, text: meetingText(store, next) }); return; }
      const b = "id" in next ? store.blocks.get(next.id) : undefined;
      ask({ ...next, text: next.kind === "equation" ? b?.props?.expression ?? "" : next.kind === "code" ? plainText(b?.text) : next.kind === "link" ? b?.props?.url ?? "" : "" });
    },
    confirm: async (what) => await systemUI()?.confirm(what).catch(() => false) ?? false,
    recording: () => readRecording() !== undefined || meetingHost()?.getState().recording === true, meetings: meetingHost,
    asset: async (id) => { const got = await client.assetGet(id); return got.ok ? { bytes: got.bytes } : { error: assetNotice(got.code) }; },
    upload: async (file) => { const files = assets(); if (!files) throw new Error("No place for files"); return files.uploadFile(file); },
    html: (code) => htmlPreviewDoc(code, htmlThemeAt(document.body)),
  }), [client, store, pageID]);
  useEffect(() => {
    // Formeln und Diagramme sind Bilder in den Farben von eben: Nach dem Wechsel von hell zu dunkel kommen neue.
    const off = watchAppearance(() => host("later"));
    things.meetings.start();
    return () => { off(); things.stop(); };
  }, [things]);
  useThingForm(client, store, pageID, readOnly, asked && !isMeetingForm(asked) ? asked : undefined, ask);
  useMeetingForm(store, readOnly, asked && isMeetingForm(asked) ? asked : undefined, (text) => ask((now) => now && { ...now, text }), () => ask(undefined));
  const linkDatabase = useCallback((after: string, replace: boolean) => ask({ kind: "database", after, replace, text: "" }), []);
  return { things, linkDatabase, on: {
    thing: (id: string, what: string, value?: string) => things.act(id, what, value),
    file: (id: string, at: number) => things.file(id, at), sounds: () => things.sounds(),
    take: (id: string, name: string, type: string, size: number, at: number, data: string) => things.take(id, name, type, size, at, data),
  } };
}

function useThingForm(client: StoreClient, store: WorkspaceStore, pageID: string, readOnly: boolean, asked: ThingAsked | undefined, ask: (next: ThingAsked | undefined) => void) {
  const [fault, setFault] = useState<string>();
  const [found, setFound] = useState<{ id: string; title: string; path?: string | undefined }[]>([]);
  const words = asked?.kind === "database" ? asked.text : undefined;
  useEffect(() => { setFault(undefined); }, [asked?.kind, asked && "id" in asked ? asked.id : undefined]);
  useEffect(() => {
    if (words === undefined) return;
    let live = true;
    void client.listDatabases(words, 40).then((list) => { if (live) setFound(list); }, () => undefined);
    return () => { live = false; };
  }, [client, words]);
  const close = () => ask(undefined);
  // Gesperrt oder in den Papierkorb gelegt, während das Blatt offen war: Es schließt, und nichts davon kommt noch an.
  const still = useRef(readOnly);
  useLayoutEffect(() => { still.current = readOnly; }, [readOnly]);
  useEffect(() => { if (readOnly && asked) ask(undefined); }, [readOnly, asked, ask]);
  const save = async () => {
    if (!asked || asked.kind === "database") return;
    const text = asked.text.trim(), b = store.blocks.get(asked.id);
    if (!b || b.trashedAt !== undefined || still.current) { close(); return; }
    if (asked.kind === "link") {
      if (!text) { close(); return; }
      cmd.setBlockProps(store, [b.id], { url: /^[a-z]+:/i.test(text) ? text : "https://" + text }, "Add link");
    } else if (asked.kind === "code") cmd.setBlockText(store, b.id, straight(asked.text, plainText(b.text)));
    else {
      const tex = straight(text, b.props?.expression ?? "");
      await loadTeX();
      const made = tex ? renderTeX(tex, true) : undefined;
      // Wie im Browser gesagt, aber vor dem Schließen: Auf der Seite stünde sonst nur der Fehler.
      if (made && "error" in made) { setFault(made.error); return; }
      if (still.current) return;
      cmd.setBlockProps(store, [b.id], { expression: tex }, "Edit equation");
    }
    close();
  };
  const link = async (id: string) => {
    if (asked?.kind !== "database") return;
    close();
    if (still.current) return;
    const ok = store.databases.has(id) || await client.includeDatabase(pageID, id).catch(() => false), a = store.blocks.get(asked.after);
    const made = ok && a && !still.current ? createLinkedView(store, id, a.parent, "table", { position: { after: a.id } }) : undefined;
    // Nur der leere Absatz, der dafür dastand: Ein anderes Gerät kann inzwischen darin geschrieben haben.
    const empty = a && a.trashedAt === undefined && cmd.isFlatText(a) && !plainText(a.text) && !store.children("b:" + a.id).length;
    if (made && a && asked.replace && empty) store.transact("Remove empty block", (tx) => tx.remove(`block:${a.id}`));
  };
  useNativeForm(asked && describe(asked, asked.kind === "database" ? "" : store.blocks.get(asked.id)?.type ?? "", store, found, fault), {
    set: (_, value) => { if (asked) { ask({ ...asked, text: String(value) }); setFault(undefined); } },
    find: () => [], press: (id) => { void link(id); }, save, close,
    search: (value: string) => { if (asked) ask({ ...asked, text: value }); },
  });
}

function describe(asked: ThingAsked, type: string, store: WorkspaceStore, found: readonly { id: string; title: string; path?: string | undefined }[], fault: string | undefined): NativeForm {
  const failed = fault ? { error: fault } : {};
  if (asked.kind === "database") {
    return { id: "thing-database", title: "Linked view of database", close: "Cancel", search: { placeholder: "Search databases", value: asked.text },
      sections: [{ id: "found", items: found.map((d) => ({ kind: "button" as const, id: d.id, label: d.title || "Untitled", symbol: "tablecells", ...(d.path ? { detail: d.path } : {}) })), ...(found.length ? {} : { note: "No database found." }) }] };
  }
  const field = (label: string, placeholder: string, more: { long?: true; keys?: "url" | "code" } = {}): NativeForm["sections"] => [{ id: "text", items: [{ kind: "text", id: "text", label, placeholder, value: asked.text, focus: true, ...more }] }];
  const base = { id: "thing-" + asked.id, save: { label: "Done" }, close: "Cancel", ...failed };
  if (asked.kind === "link") return { ...base, title: type === "embed" ? "Embed" : "Web bookmark", half: true, sections: field("Link", "https://", { keys: "url" }) };
  if (asked.kind === "equation") return { ...base, title: "Equation", half: true, sections: field("Formula", "\\frac{a}{b} + \\sqrt{x}", { long: true, keys: "code" }) };
  const html = /html/i.test(String(store.blocks.get(asked.id)?.props?.language));
  return { ...base, title: html ? "HTML" : "Diagram", sections: field("Code", html ? "<h1>Hello</h1>" : "graph TD\n  A --> B", { long: true, keys: "code" }) };
}
