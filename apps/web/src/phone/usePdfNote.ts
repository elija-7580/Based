// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Name und Textprüfung des PDF an einer Notiz (Issue #1026). Ein Scan bekommt einmal einen Namen aus seinem Text, solange
// ihn niemand benannt hat und er noch nicht gesichert wurde. Danach gehört der Name der Hand.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useScanCheck, type ScanCheck } from "./scanCheck.js";
import { neutralName, scanName } from "./scanName.js";

interface PdfNote {
  file: File | undefined; /** Marke der Datei (noteDraft.ts): Ein neuer Name ändert sie nicht. */ mark: string | undefined;
  /** Die Notiz steht offen da und wird nicht gerade gesichert. */ open: boolean; /** Wann sie entstand. */ at: number;
  /** Benennt die Datei um und gibt die neue zurück. */ rename: (name: string) => File | undefined;
  /** Legt sie unter dem neuen Namen auf das Gerät. */ keep: (file: File) => void;
}
export interface PdfNoteState {
  check: ScanCheck | undefined; typed: string | undefined; suggested: boolean;
  /** Ein Scan ist da und wartet auf seinen Namen. */ scanned: (mark: string | undefined) => void;
  type: (name: string) => void; /** Die Hand ist aus dem Feld. */ done: () => void; /** Ab hier ändert sich der Name nicht mehr von selbst. */ settle: () => void;
}

export function usePdfNote({ file, mark, open, at, rename, keep }: PdfNote): PdfNoteState {
  const check = useScanCheck(file, mark);
  const [typed, setTyped] = useState<string>();
  const [named, setNamed] = useState<string>();
  const unnamed = useRef<string | undefined>(undefined);
  const suggest = useEffectEvent((pages: readonly string[]) => {
    if (!open || !mark || unnamed.current !== mark) return;
    unnamed.current = undefined;
    const day = new Date(at), name = scanName(pages, day);
    const renamed = name === neutralName(day) ? undefined : rename(name);
    if (!renamed) return;
    keep(renamed);
    setNamed(mark);
  });
  useEffect(() => { if (check?.state === "read") suggest(check.pages); }, [check, open]);
  const settle = () => { unnamed.current = undefined; setTyped(undefined); };
  return {
    check, typed, suggested: !!mark && named === mark, settle,
    scanned: (of) => { unnamed.current = of; },
    type: (name) => { unnamed.current = undefined; setNamed(undefined); setTyped(name); rename(name); },
    done: () => { if (typed === undefined) return; setTyped(undefined); if (open && file) keep(file); },
  };
}
