// BSD-73: Seitenmenü → Version history, aufgebaut wie in der Swift-App (VersionHistorySheet.swift) und in Notion:
// links die gewählte Version als Lese-Ansicht, rechts die Versionen nach Tagen, unten „Restore“. Wiederherstellen
// verschiebt die aktuelle Fassung in eine Version (nichts geht verloren) und ist ein Undo-Schritt.
import { canonicalStringify, MemoryPersistence, plainText, WorkspaceStore, type Block, type HistoryVersion } from "@based/core";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { useReturnFocus } from "@based/ui/native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../icons.js";
import { NativeHistory } from "../mobile/NativeHistory.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { useModalFocus } from "../shell/modalFocus.js";
import type { StoreClient } from "../worker/client.js";
import type { HistoryList, HistoryRestoreResult } from "../worker/protocol.js";
import { BlockView } from "./BlockView.js";
import "./history.css";

interface Props {
  client: StoreClient;
  pageID: string;
  /** Die Seite, wie sie jetzt ist (Replik), für „N blocks differ from now“. */
  current: WorkspaceStore | undefined;
  onClose: () => void;
  onRestored: (r: HistoryRestoreResult) => void;
}

const REASONS: Record<string, string> = { "before restore": "before restore", restored: "restored", opened: "opened" };

const dayLabel = (d: Date) => {
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, today)) return "Today";
  if (same(d, y)) return "Yesterday";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const when = (v: HistoryVersion) => new Date(v.at * 1000);

/** Inhalt eines Blocks ohne Zeiten und Stempel (für den Vergleich mit jetzt). */
const content = (b: Block) => canonicalStringify({ t: b.type, p: b.parent, x: b.text ?? "", o: b.props ?? {}, v: b.values ?? {} });

export function VersionHistory({ client, pageID, current, onClose, onRestored }: Props) {
  const [list, setList] = useState<HistoryList | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  const [selected, setSelected] = useState<number | undefined>();
  const [loaded, setBlocks] = useState<{ id: number; blocks: Block[]; missing: string[] } | undefined>();
  /** Die Version, nach der gefragt wird: eine andere Auswahl gilt nie als Antwort darauf. */
  const [asked, setAsked] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useReturnFocus();
  useModalFocus(root);
  // Nur der Inhalt der gewählten Version zählt; bis er da ist, steht nichts von der vorigen da und nichts lässt sich wiederherstellen.
  const blocks = loaded?.id === selected ? loaded : undefined;
  const ready = blocks !== undefined && blocks.missing.length === 0;
  const confirm = asked !== undefined && asked === selected;
  const select = (id: number) => { if (busy || id === selected) return; setAsked(undefined); setFailed(undefined); setSelected(id); };

  useEffect(() => {
    let alive = true;
    client.historyList(pageID).then((l) => {
      if (!alive) return;
      setList(l);
      // Wie Notion: die Version vor der neuesten (die neueste ist die Seite, wie sie ist).
      setSelected((l.versions[1] ?? l.versions[0])?.id);
    }, (e: Error) => alive && setFailed(e.message));
    return () => {
      alive = false;
    };
  }, [client, pageID]);

  useEffect(() => {
    if (selected === undefined) return;
    let alive = true;
    client.historyContent(pageID, selected).then((c) => alive && setBlocks({ id: selected, ...c }), (e: Error) => alive && setFailed(e.message));
    return () => {
      alive = false;
    };
  }, [client, pageID, selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (busy) return;
        if (confirm) setAsked(undefined);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, confirm, onClose]);

  // Lese-Ansicht: ein kleiner Store nur mit den Blöcken der Version.
  const preview = useMemo(() => {
    if (!blocks) return undefined;
    return new WorkspaceStore({ node: "preview", persistence: new MemoryPersistence(blocks.blocks.map((data) => ({ kind: "block", data }))) });
  }, [blocks]);

  const versions = list?.versions ?? [];
  const version = versions.find((v) => v.id === selected);
  const changed = useMemo(() => {
    if (!blocks || !current) return 0;
    const now = new Map<string, Block>();
    const walk = (id: string) => {
      for (const c of current.children("b:" + id)) {
        const b = current.blocks.get(c);
        if (!b || b.trashedAt !== undefined) continue;
        now.set(c, b);
        if (b.type !== "page" && b.type !== "databasePage") walk(c);
      }
    };
    walk(pageID);
    const then = blocks.blocks.slice(1);
    // Der Titel gehört zur Version: nur er geändert ist auch ein Unterschied.
    const [was, is] = [blocks.blocks[0], current.blocks.get(pageID)];
    let n = was && is && canonicalStringify(was.text ?? "") !== canonicalStringify(is.text ?? "") ? 1 : 0;
    for (const b of then) {
      const cur = now.get(b.id);
      if (!cur || content(cur) !== content(b)) n += 1;
    }
    const ids = new Set(then.map((b) => b.id));
    for (const id of now.keys()) if (!ids.has(id)) n += 1;
    return n;
  }, [blocks, current, pageID]);

  /** Während des Wiederherstellens bleibt das Fenster offen: ein Fehler hätte sonst keinen Platz mehr. */
  const close = () => { if (!busy) onClose(); };
  const days: [string, HistoryVersion[]][] = [];
  for (const v of versions) {
    const label = dayLabel(when(v));
    const last = days[days.length - 1];
    if (last && last[0] === label) last[1].push(v);
    else days.push([label, [v]]);
  }

  const restore = async (id = asked) => {
    if (busy || id === undefined || id !== selected || !ready) return;
    setBusy(true);
    try {
      onRestored(await client.historyRestore(pageID, id));
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
      setBusy(false);
      setAsked(undefined);
    }
  };

  const deltaOf = (v: HistoryVersion) => { const older = versions[versions.indexOf(v) + 1]; return older ? v.wordCount - older.wordCount : 0; };
  const wordsOf = (v: HistoryVersion) => `${v.wordCount} ${v.wordCount === 1 ? "word" : "words"}`, reasonOf = (v: HistoryVersion) => (v.reason === "opened" ? undefined : REASONS[v.reason]);
  const isLatest = version !== undefined && version.id === versions[0]?.id;
  const title = blocks?.blocks[0];

  if (nativeScreens()) return <NativeHistory loading={!list && !failed} failed={failed} unsaved={list?.error} selected={selected} latest={isLatest} preview={preview} page={title} missing={blocks?.missing.length ?? 0} changed={changed} busy={busy}
    lines={versions.map((v) => ({ version: v, day: dayLabel(when(v)), time: time(when(v)), detail: [wordsOf(v), ...(deltaOf(v) ? [(deltaOf(v) > 0 ? "+" : "") + deltaOf(v)] : []), ...(reasonOf(v) ? [reasonOf(v)] : [])].join(" · ") }))}
    onSelect={select} onRestore={(id) => void restore(id)} onClose={close} />;
  return (
    <div className="qf-backdrop vh-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Version history" className="vh" data-testid="version-history">
        <section className="vh-main">
          <header className="vh-head">
            <BasedIconButton label="Close" tooltip="Close (Esc)" icon={<Icon name="close" size={18} />} disabled={busy} onClick={close} />
            <strong className="vh-when">{version ? `${dayLabel(when(version))}, ${time(when(version))}` : "Version history"}</strong>
            {isLatest ? <span className="t-desc">Latest</span> : null}
            <span className="spacer" />
            {version && changed > 0 ? <span className="t-desc vh-changed"><span className="vh-dot" aria-hidden="true" />{changed} {changed === 1 ? "block differs" : "blocks differ"} from now</span> : null}
          </header>
          <div className="vh-preview" data-testid="version-preview">
            {failed ? <p className="vh-error" role="alert">{failed}</p> : null}
            {list && versions.length === 0 ? (
              <div className="vh-empty">
                <strong>No versions yet</strong>
                <p className="t-desc">Versions are saved while you edit – after a pause, at least every 10 minutes, and when you open the page.</p>
              </div>
            ) : null}
            {blocks?.missing.length ? <p className="vh-error" role="alert">This version is incomplete: {blocks.missing.length} stored {blocks.missing.length === 1 ? "block is" : "blocks are"} missing.</p> : null}
            {preview && title ? (
              <>
                <h1 className="t-title vh-title">{plainText(title.text) || "Untitled"}</h1>
                <BlockView store={preview} pageID={title.id} readOnly />
              </>
            ) : null}
          </div>
        </section>
        <aside className="vh-side" aria-label="Versions">
          <header className="vh-head"><strong>Version history</strong></header>
          <div className="vh-list" role="listbox" aria-label="Versions">
            {days.map(([day, items]) => (
              <div key={day} role="group" aria-label={day}>
                <div className="vh-day t-desc">{day}</div>
                {items.map((v) => {
                  const delta = deltaOf(v);
                  return (
                    <button key={v.id} type="button" role="option" aria-selected={v.id === selected} className="vh-row" disabled={busy} onClick={() => select(v.id)}>
                      <span className="vh-row-time">{time(when(v))}</span>
                      <span className="t-desc">
                        {wordsOf(v)}
                        {delta ? <span className={delta > 0 ? "vh-plus" : "vh-minus"}> {delta > 0 ? `+${delta}` : delta}</span> : null}
                        {reasonOf(v) ? ` · ${reasonOf(v)}` : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <footer className="vh-foot">
            {list?.error ? <p className="vh-error" role="alert">Couldn't save a version: {list.error}</p> : null}
            {confirm ? (
              <div className="vh-confirm" role="alertdialog" aria-label="Restore this version?">
                <strong>Restore this version?</strong>
                <p className="t-desc">The page goes back to how it was. The current state is kept as a version, and Undo reverts the restore.</p>
                <div className="vh-actions">
                  <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setAsked(undefined)} />
                  <BasedButton label="Restore" variant="primary" busy={busy} disabled={!ready} onClick={() => void restore()} />
                </div>
              </div>
            ) : (
              <div className="vh-actions">
                {/* Zählt die Liste darüber, nicht alle Versionen des Workspaces */}
                {list && versions.length ? <span className="t-desc" title="Unchanged blocks are stored once and shared between versions.">{versions.length} {versions.length === 1 ? "version" : "versions"}</span> : null}
                <span className="spacer" />
                <BasedButton label="Restore" variant="primary" disabled={!version || !ready || (isLatest && changed === 0)} onClick={() => setAsked(selected)} />
              </div>
            )}
          </footer>
        </aside>
      </div>
    </div>
  );
}
