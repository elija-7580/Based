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
import { deviceDraft } from "../shell/composerDraft.js";
import type { StoreClient } from "../worker/client.js";
import { readRecording } from "./nativeBars.js";
import { AGAIN, CHANGED, MOVED, searchLost, isMeetingForm, meetingText, useMeetingForm, type MeetingForm } from "./meetingForm.js";
import { useNativeForm, type NativeForm } from "./nativeForm.js";
import { webLink } from "./pageLink.js";
import { PageThings, type ThingForm } from "./pageThings.js";

/** `was`: was dort stand, als das Blatt aufging. `turn`: das wievielte Blatt es ist, denn auch am selben Block ist ein zweites ein anderes. */
type Asked = ThingForm & { text: string; was: string; turn: number };
type ThingAsked = Exclude<ThingForm, MeetingForm> & { text: string; was: string; turn: number };
let turns = 0;

/**
 * Angefangenes, das eine Sperre oder der Papierkorb unterbrochen hat. Es steht wieder da, sobald das Blatt noch einmal aufgeht,
 * auch nach dem Ende der App (Astra S3-002): Solange das Blatt offen ist, merkt sich `formDraft.ts` den Text, danach dies hier.
 */
const draftOf = (key: string | undefined) => {
  const held = deviceDraft("thing:" + key);
  return {
    read(): { text: string; was: string } | undefined {
      if (!key) return undefined;
      try { const now = JSON.parse(held.read() || "null") as { text?: unknown; was?: unknown } | null; return typeof now?.text === "string" && typeof now.was === "string" ? { text: now.text, was: now.was } : undefined; } catch { return undefined; }
    },
    write(next?: { text: string; was: string }) { if (key) held.write(next ? JSON.stringify(next) : ""); },
  };
};
const draftKey = (a: ThingForm) => ("id" in a ? [a.kind, a.id, "speaker" in a ? a.speaker : "item" in a ? a.item : ""].join(":") : undefined);

/** Was in diesem Block jetzt steht. */
function heldText(store: WorkspaceStore, a: ThingForm): string {
  if (isMeetingForm(a)) return meetingText(store, a);
  const b = "id" in a ? store.blocks.get(a.id) : undefined;
  return a.kind === "equation" ? b?.props?.expression ?? "" : a.kind === "code" ? plainText(b?.text) : a.kind === "link" ? b?.props?.url ?? "" : "";
}

/** Ist der Block noch von der Art, für die das Blatt aufging? */
const sameKind = (type: string | undefined, a: ThingForm) => (isMeetingForm(a) ? type === "meeting" : a.kind === "link" ? type === "bookmark" || type === "embed" : a.kind === type);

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
      const text = heldText(store, next);
      ask({ ...next, text, was: text, ...draftOf(draftKey(next)).read(), turn: ++turns });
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
  // Gesperrt oder in den Papierkorb gelegt, während das Blatt offen war: Es schließt, das Angefangene bleibt für danach.
  useEffect(() => {
    // Eine Notiz nur zu lesen geht auch dann.
    if (!readOnly || !asked || asked.kind === "contextText") return;
    const key = draftKey(asked);
    // Steht wieder das Alte da, ist auch ein früherer Entwurf zurückgenommen.
    if (key && asked.kind !== "contextPage") draftOf(key).write(asked.text !== asked.was ? { text: asked.text, was: asked.was } : undefined);
    ask(undefined);
  }, [readOnly, asked]);
  const show = (next: Asked | undefined) => { if (!next && asked) draftOf(draftKey(asked)).write(); ask(next); };
  /** Erst fragen, dann schreiben: Ein anderes Gerät kann den Block inzwischen verschoben, gelöscht oder umgewandelt haben. */
  const holds = (a: ThingForm) => "id" in a && sameKind(store.blocks.get(a.id)?.type, a) && things.holds(a.id);
  useThingForm(client, store, pageID, readOnly, asked && !isMeetingForm(asked) ? asked : undefined, show, (id) => things.here(id), holds);
  useMeetingForm(store, readOnly, holds, asked && isMeetingForm(asked) ? asked : undefined, (change) => ask((now) => now && { ...now, ...change }), () => show(undefined));
  const linkDatabase = useCallback((after: string, replace: boolean) => ask({ kind: "database", after, replace, text: "", was: "", turn: ++turns }), []);
  return { things, linkDatabase, on: {
    thing: (id: string, what: string, value?: string | null, plan?: string) => things.act(id, what, value, plan),
    file: (id: string, at: number, source?: string) => things.file(id, at, source), release: (id: string) => things.release(id), sounds: () => things.sounds(),
    take: (id: string, name: string, type: string, size: number, at: number, data: string, kind?: string) => things.take(id, name, type, size, at, data, kind),
  } };
}

function useThingForm(client: StoreClient, store: WorkspaceStore, pageID: string, readOnly: boolean, asked: ThingAsked | undefined, ask: (next: ThingAsked | undefined) => void, here: (id: string) => boolean, holds: (a: ThingAsked) => boolean) {
  const [fault, setFault] = useState<string>();
  /** `undefined`: Es kam noch keine Antwort. */
  const [found, setFound] = useState<{ id: string; title: string; path?: string | undefined }[]>();
  const [lost, setLost] = useState(false), [tries, setTries] = useState(0), [adding, setAdding] = useState(false);
  const words = asked?.kind === "database" ? asked.text : undefined;
  /** Welches Blatt gerade offen ist: Was für ein früheres unterwegs war, ändert dieses nicht. */
  const open = useRef<ThingAsked>(undefined);
  useEffect(() => { setFault(undefined); setAdding(false); }, [asked?.turn]);
  useLayoutEffect(() => { open.current = asked; });
  useEffect(() => {
    // Das nächste Blatt beginnt nicht mit den Treffern des vorigen.
    if (words === undefined) { setFound(undefined); setLost(false); return; }
    let live = true;
    // Was zu anderen Wörtern gehörte, bleibt nach einem Fehler nicht stehen.
    void client.listDatabases(words, 40).then((list) => { if (live) { setFound(list); setLost(false); } }, () => { if (live) { setFound([]); setLost(true); } });
    return () => { live = false; };
  }, [client, words, tries]);
  const close = () => { open.current = undefined; ask(undefined); };
  // Gesperrt oder in den Papierkorb gelegt, während noch etwas unterwegs war: Nichts davon kommt noch an.
  const still = useRef(readOnly);
  useLayoutEffect(() => { still.current = readOnly; }, [readOnly]);
  /** Ein anderes Gerät hat den Block geändert, während das Blatt offen war. Erst ein zweites „Done“ ersetzt das. */
  const changed = (a: ThingAsked) => {
    const now = heldText(store, a);
    if (now === a.was || now === a.text) return false;
    ask({ ...a, was: now });
    setFault(CHANGED);
    return true;
  };
  const save = async () => {
    if (!asked || asked.kind === "database") return;
    const text = asked.text.trim(), { id } = asked;
    if (still.current || asked.text === asked.was) { close(); return; }
    // Das Blatt bleibt offen: Was darin steht, gäbe es sonst nirgends mehr.
    if (!holds(asked)) { setFault(MOVED); return; }
    if (changed(asked)) return;
    if (asked.kind === "link") {
      if (!text) { close(); return; }
      const url = webLink(text);
      if (!url) { setFault("Enter a web address, such as https://example.org."); return; }
      cmd.setBlockProps(store, [id], { url }, "Add link");
    } else if (asked.kind === "code") cmd.setBlockText(store, id, asked.text);
    else {
      await loadTeX();
      // Abgebrochen, ein anderes Blatt, oder inzwischen weitergeschrieben: Dieses „Done“ gilt nicht mehr.
      if (open.current?.turn !== asked.turn || open.current.text !== asked.text) return;
      const made = text ? renderTeX(text, true) : undefined;
      // Wie im Browser gesagt, aber vor dem Schließen: Auf der Seite stünde sonst nur der Fehler.
      if (made && "error" in made) { setFault(made.error); return; }
      if (still.current) return;
      if (!holds(asked)) { setFault(MOVED); return; }
      if (changed(asked)) return;
      cmd.setBlockProps(store, [id], { expression: text }, "Edit equation");
    }
    close();
  };
  const link = async (id: string) => {
    if (id === AGAIN) { setTries((n) => n + 1); return; }
    if (asked?.kind !== "database" || adding) return;
    if (still.current) { close(); return; }
    setFault(undefined);
    let ok = store.databases.has(id);
    if (!ok) {
      setAdding(true);
      ok = await client.includeDatabase(pageID, id).catch(() => false);
      // Wer inzwischen abgebrochen hat, will sie nicht mehr.
      if (open.current?.turn !== asked.turn) return;
      setAdding(false);
      if (!ok) { setFault("This database couldn’t be loaded. Check your connection and try again."); return; }
    }
    close();
    const a = store.blocks.get(asked.after);
    // Der Absatz kann inzwischen auf einer anderen Seite oder im Papierkorb liegen.
    const made = a && !still.current && here(a.id) ? createLinkedView(store, id, a.parent, "table", { position: { after: a.id } }) : undefined;
    // Nur der leere Absatz, der dafür dastand: Ein anderes Gerät kann inzwischen darin geschrieben haben.
    const empty = a && a.trashedAt === undefined && cmd.isFlatText(a) && !plainText(a.text) && !store.children("b:" + a.id).length;
    if (made && a && asked.replace && empty) store.transact("Remove empty block", (tx) => tx.remove(`block:${a.id}`));
  };
  useNativeForm(asked && describe(asked, asked.kind === "database" ? "" : store.blocks.get(asked.id)?.type ?? "", store, found, lost, adding, fault), {
    set: (_, value) => { if (asked) { ask({ ...asked, text: String(value) }); setFault(undefined); } },
    find: () => [], press: (id) => { void link(id); }, save, close,
    search: (value: string) => { if (asked) ask({ ...asked, text: value }); },
  });
}

function describe(asked: ThingAsked, type: string, store: WorkspaceStore, found: readonly { id: string; title: string; path?: string | undefined }[] | undefined, lost: boolean, adding: boolean, fault: string | undefined): NativeForm {
  const failed = fault ? { error: fault } : {};
  if (asked.kind === "database") {
    return { id: "thing-database", title: "Linked view of database", close: "Cancel", ...(adding ? { busy: true as const } : {}), ...failed, search: { placeholder: "Search databases", value: asked.text },
      sections: [{ id: "found", items: (found ?? []).map((d) => ({ kind: "button" as const, id: d.id, label: d.title || "Untitled", symbol: "tablecells", ...(d.path ? { detail: d.path } : {}) })), ...(adding ? { note: "Adding…" } : !found || found.length || lost ? {} : { note: "No database found." }) }, ...(lost ? [searchLost()] : [])] };
  }
  const field = (label: string, placeholder: string, more: { long?: true; keys?: "url" | "code" } = {}): NativeForm["sections"] => [{ id: "text", items: [{ kind: "text", id: "text", label, placeholder, value: asked.text, focus: true, ...more }] }];
  const base = { id: "thing-" + asked.id, save: { label: "Done" }, close: "Cancel", ...failed };
  if (asked.kind === "link") return { ...base, title: type === "embed" ? "Embed" : "Web bookmark", half: true, sections: field("Link", "https://", { keys: "url" }) };
  if (asked.kind === "equation") return { ...base, title: "Equation", half: true, sections: field("Formula", "\\frac{a}{b} + \\sqrt{x}", { long: true, keys: "code" }) };
  const html = /html/i.test(String(store.blocks.get(asked.id)?.props?.language));
  return { ...base, title: html ? "HTML" : "Diagram", sections: field("Code", html ? "<h1>Hello</h1>" : "graph TD\n  A --> B", { long: true, keys: "code" }) };
}
