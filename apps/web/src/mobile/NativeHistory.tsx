// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Versionsverlauf einer Seite in der iPhone-App: erst die Versionen nach Tagen, ein Tipp zeigt, was damals dastand, und
// oben rechts steht „Restore“. Am Rechner liegen beide nebeneinander (components/VersionHistory.tsx), dafür ist ein
// Telefon zu schmal. Laden, Vergleichen und Wiederherstellen sind dieselben.
import { useEffect, useMemo, useReducer, useState } from "react";
import { blocksToMarkdown, plainText, type Block, type HistoryVersion, type WorkspaceStore } from "@based/core";
import { systemUI } from "@based/ui/native";
import { pageDirectory } from "../editorSlot.js";
import { answerBlocks } from "../phone/answerBlocks.js";
import { useNativeForm, type NativeForm } from "./nativeForm.js";
import type { NativeBlock } from "./nativeScreens.js";

export interface HistoryLine { version: HistoryVersion; day: string; time: string; /** „120 words · +5“ */ detail: string }

/** Aufklappzeile und Kasten stehen im Export als HTML. Zum Wiedererkennen zählt, was darin steht. In Code bleibt alles. */
export function versionBlocks(markdown: string): NativeBlock[] {
  let code = false;
  const lines = markdown.split("\n").flatMap((line) => {
    if (/^\s*(```|~~~)/.test(line)) code = !code;
    if (code) return [line];
    if (/^\s*<\/?(details|aside)>\s*$/.test(line)) return [""];
    return [line.replace(/^(\s*)<summary>(.*)<\/summary>\s*$/, "$1$2")];
  });
  // Bilder der Version bleiben beim Namen: Zum Wiedererkennen reicht er.
  return answerBlocks(lines.join("\n")).map((b): NativeBlock => (b.kind === "image" ? { kind: "text", text: b.text || "Image" } : b));
}

export function NativeHistory({ lines, loading, failed, unsaved, selected, latest, preview, page, missing, changed, busy, onSelect, onRestore, onClose }: {
  lines: readonly HistoryLine[]; loading: boolean; failed: string | undefined; /** Warum gerade keine neue Version gespeichert wird. */ unsaved: string | undefined;
  selected: number | undefined; latest: boolean; /** Inhalt der gewählten Version, sobald er da ist. */ preview: WorkspaceStore | undefined; page: Block | undefined;
  missing: number; /** Blöcke, die heute anders sind. */ changed: number; busy: boolean;
  onSelect: (id: number) => void; onRestore: (id: number) => void; onClose: () => void;
}) {
  // Am Rechner ist von Anfang an eine Version gewählt; hier ist sie es erst mit dem Tipp.
  const [open, setOpen] = useState<number>();
  const line = lines.find((l) => l.version.id === open), shown = line && selected === open ? preview : undefined;
  // Die Version kennt nur sich selbst: Wie verlinkte Seiten heißen, weiß das Verzeichnis, und das manchmal erst einen Moment später.
  const pages = pageDirectory(), [named, rename] = useReducer((n: number) => n + 1, 0);
  useEffect(() => pages?.subscribe(rename), [pages]);
  // `named`: ein Name kam nach.
  const text = useMemo(() => (shown && page ? versionBlocks(blocksToMarkdown(shown, shown.children("b:" + page.id), (id) => pages?.get(id)?.title)) : []), [shown, page, pages, named]);
  const words = (id: string, label: string, tone?: "quiet" | "danger") => ({ kind: "words" as const, id, label, ...(tone ? { tone } : {}) });
  const days = [...new Set(lines.map((l) => l.day))];
  const form: NativeForm = line ? {
    id: "history", title: `${line.day}, ${line.time}`, back: "back", close: "Done", ...(busy ? { busy: true as const } : {}), ...(failed ? { error: failed } : {}),
    save: { label: "Restore", ...(!shown || missing || latest && !changed ? { disabled: true as const } : {}) },
    sections: [
      ...(missing ? [{ id: "missing", items: [words("missing", `This version is incomplete: ${missing} stored ${missing === 1 ? "block is" : "blocks are"} missing.`, "danger")] }] : []),
      { id: "text", title: plainText(page && shown ? page.text : undefined) || "Untitled",
        ...(shown ? { note: changed ? `${changed} ${changed === 1 ? "block differs" : "blocks differ"} from now` : latest ? "This is the page as it is now." : "Nothing differs from now." } : {}),
        items: !shown ? [words("wait", failed ? "This version can't be shown." : "Loading…", "quiet")] : text.length ? [{ kind: "blocks", id: "blocks", label: "", blocks: text }] : [words("empty", "This page was empty.", "quiet")] },
    ],
  } : {
    id: "history", title: "Version history", close: "Done", ...(failed ? { error: failed } : unsaved ? { error: "Couldn't save a version: " + unsaved } : {}),
    sections: loading ? [{ id: "wait", items: [words("wait", "Loading…", "quiet")] }]
      : !lines.length ? [{ id: "none", title: "No versions yet", items: [words("none", "Versions are saved while you edit: after a pause, at least every 10 minutes, and when you open the page.", "quiet")] }]
      : days.map((day) => ({ id: day, title: day, items: lines.filter((l) => l.day === day).map((l) => { const id = String(l.version.id); return { kind: "row" as const, id, label: l.time, tap: true as const, row: { id, title: l.time, detail: l.detail, ...(l === lines[0] ? { end: "Latest" } : {}) } }; }) })),
  };
  const show = (id: string) => { const to = Number(id); if (busy || !lines.some((l) => l.version.id === to)) return; setOpen(to); onSelect(to); };
  useNativeForm(form, {
    press: (id) => { if (id === "back") { if (!busy) setOpen(undefined); } else show(id); }, tap: show,
    save: async () => {
      if (!line || !shown) return;
      const yes = await systemUI()?.confirm({ title: "Restore this version?", message: "The page goes back to how it was. The current state is kept as a version, and Undo reverts the restore.", action: "Restore", danger: false }).catch(() => false);
      if (yes) onRestore(line.version.id);
    },
    close: () => { if (!busy) onClose(); },
  });
  return null;
}
