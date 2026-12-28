// BSD-201 Teil 2: Cover über dem Titel (Farbe, hochgeladenes Bild, Bild-Link; Verlauf aus Swift wird angezeigt) mit
// „Change cover“ und „Reposition“ (senkrecht ziehen), und das Bild-Icon. Werte wie Swift (PageCover, PageIcon).
import { useEffect, useRef, useState } from "react";
import { ASSET_URL_PREFIX } from "@based/editor";
import { COVER_GRADIENT_COUNT, COVER_HEIGHT_MAX, COVER_HEIGHT_MIN, coverHeight, setCoverHeight, pageCover, setCoverPosition, setPageCover, setPageIconImage, type CoverAsset, type PageCoverValue, type WorkspaceStore } from "@based/core";
import { assets } from "../assetBridge.js";
import { BasedButton, BasedField } from "@based/ui/astryx";

/** Farben fürs Cover: nur Töne, für die es Tokens gibt (Status-Tönungen); weitere Farben/Verläufe sind eine Designfrage. */
export const COVER_COLORS: { id: string; label: string; css: string }[] = [
  { id: "gray", label: "Gray", css: "var(--status-neutral)" },
  { id: "blue", label: "Blue", css: "var(--status-ready)" },
  { id: "pink", label: "Pink", css: "var(--status-review)" },
  { id: "orange", label: "Orange", css: "var(--status-blocked)" },
  { id: "default", label: "Plain", css: "var(--surface-raised)" },
];
/**
 * BSD-201 Teil 3: Verläufe wie in der Swift-App (Covers.gradients, gleiche Reihenfolge = gleiche Nummer im Record),
 * damit ein Cover auf jedem Gerät gleich aussieht. Die Farben sind Tokens (`--cover-gradient-<n>-from/-to`).
 */
// Die Zahl der Verläufe und die Farb-Kennungen stehen im Kern (`COVER_GRADIENT_COUNT`, `COVER_COLOR_IDS`), damit Agenten
// dieselben Namen benutzen (docs/agent-parity.md, Regel 6); ein Test hält `COVER_COLORS` damit gleich.
export { COVER_GRADIENT_COUNT };
const gradientCss = (i: number) => {
  const n = ((i % COVER_GRADIENT_COUNT) + COVER_GRADIENT_COUNT) % COVER_GRADIENT_COUNT;
  return `linear-gradient(135deg, var(--cover-gradient-${n}-from), var(--cover-gradient-${n}-to))`;
};

export function coverBackground(c: PageCoverValue): string | undefined {
  if ("color" in c) return (COVER_COLORS.find((x) => x.id === c.color._0.replace(/Background$/, "")) ?? COVER_COLORS[4]!).css;
  if ("gradient" in c) return gradientCss(c.gradient._0);
  return undefined;
}

/** Bild-URL für ein Asset bzw. einen Link (Assets werden lokal aufgelöst). */
export function useImageURL(src: { asset: CoverAsset } | { url: string } | undefined): string | undefined {
  const key = src ? ("asset" in src ? "a:" + src.asset.id : "u:" + src.url) : "";
  const [loaded, setLoaded] = useState<{ key: string; url: string }>();
  useEffect(() => {
    if (!src || "url" in src) return;
    let alive = true;
    void assets()?.resolveFileUrl(ASSET_URL_PREFIX + src.asset.id).then((u) => { if (alive && u) setLoaded({ key, url: u }); }, () => undefined);
    return () => { alive = false; };
  }, [key]); // src steckt vollständig in key
  // Solange das neue Bild fehlt (oder nicht kommt), steht nie das vorige da.
  return src && "url" in src ? src.url : loaded?.key === key ? loaded.url : undefined;
}

async function uploadImage(file: File): Promise<CoverAsset | undefined> {
  const a = assets();
  if (!a) return undefined;
  const id = (await a.uploadFile(file)).slice(ASSET_URL_PREFIX.length);
  return { id, name: file.name || "image", size: file.size, ...(file.type ? { mime: file.type } : {}) };
}

export function CoverPicker({ store, pageID, onClose, hasCover }: { store: WorkspaceStore; pageID: string; onClose: () => void; hasCover: boolean }) {
  const [link, setLink] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** Zählt jede Wahl: ein Bild, das noch hochlädt, überschreibt keine spätere und kommt nach dem Schließen nicht mehr. */
  const choice = useRef(0);
  useEffect(() => () => { choice.current++; }, []);
  const set = (c: PageCoverValue | undefined) => { choice.current++; setPageCover(store, pageID, c); onClose(); };
  const [upload, setUpload] = useState<"busy" | "failed">();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    // Ein Klick daneben schließt wie bei jedem Menü; der Knopf, der es öffnet, steht im selben Bereich und schaltet selbst um.
    const outside = (e: PointerEvent) => { if (!box.current?.parentElement?.contains(e.target as Node)) onClose(); };
    window.addEventListener("keydown", esc);
    document.addEventListener("pointerdown", outside);
    return () => { window.removeEventListener("keydown", esc); document.removeEventListener("pointerdown", outside); };
  }, [onClose]);
  return (
    <div ref={box} className="cover-picker menu" role="dialog" aria-label="Cover" data-testid="cover-picker">
      <div className="cover-group">
        <p className="t-meta">Color</p>
        <div className="cover-swatches">
          {COVER_COLORS.map((c) => <button key={c.id} type="button" className="cover-swatch" aria-label={c.label} style={{ background: c.css }} onClick={() => set({ color: { _0: c.id } })} />)}
        </div>
      </div>
      <div className="cover-group">
        <p className="t-meta">Gradient</p>
        <div className="cover-swatches cover-gallery" role="group" aria-label="Gradients">
          {Array.from({ length: COVER_GRADIENT_COUNT }, (_, i) => (
            <button key={i} type="button" className="cover-swatch" aria-label={`Gradient ${i + 1}`} style={{ background: gradientCss(i) }} onClick={() => set({ gradient: { _0: i } })} />
          ))}
        </div>
      </div>
      <input ref={file} type="file" accept="image/*" hidden data-testid="cover-file" onChange={async (e) => {
        const input = e.currentTarget, f = input.files?.[0];
        if (!f) return;
        const mine = ++choice.current;
        setUpload("busy");
        try {
          const a = await uploadImage(f);
          if (mine !== choice.current) return;
          setUpload(a ? undefined : "failed");
          if (a) set({ asset: { _0: a } });
        } catch { if (mine === choice.current) setUpload("failed"); }
        // Sonst meldet der Browser dieselbe Datei beim nächsten Versuch nicht.
        finally { input.value = ""; }
      }} />
      {upload ? <p className="t-desc" role={upload === "failed" ? "alert" : "status"}>{upload === "failed" ? "Couldn’t save this image. Try again." : "Uploading…"}</p> : null}
      <form className="cover-link" onSubmit={(e) => { e.preventDefault(); if (/^https?:\/\//.test(link.trim())) set({ url: { _0: link.trim() } }); }}>
        <BasedField label="Image link" labelHidden placeholder="Paste an image link…" value={link} onChange={setLink} />
        <BasedButton type="submit" variant="ghost" label="Apply" />
      </form>
      <div className="cover-actions">
        <BasedButton label="Upload image…" onClick={() => file.current?.click()} />
        {hasCover ? <BasedButton variant="ghost" label="Remove cover" onClick={() => set(undefined)} /> : null}
      </div>
    </div>
  );
}

export function PageCoverBand({ store, pageID, readOnly, position }: { store: WorkspaceStore; pageID: string; readOnly: boolean; position: number }) {
  const cover = pageCover(store, pageID);
  const image = cover && "asset" in cover ? { asset: cover.asset._0 } : cover && "url" in cover ? { url: cover.url._0 } : undefined;
  const url = useImageURL(image);
  const [picker, setPicker] = useState(false);
  // Wie Notion: „Reposition“ schaltet in einen Modus; im Modus das Bild ziehen, dann „Save position“ oder „Cancel“.
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<number | undefined>();
  const drag = useRef<{ y: number; pos: number; id: number } | undefined>(undefined);
  // Höhe: Unterkante ziehen (Faktor der Standardhöhe, pro Seite gespeichert).
  const [liveHeight, setLiveHeight] = useState<number | undefined>();
  const resize = useRef<{ y: number; h: number; px: number; id: number } | undefined>(undefined);
  useEffect(() => {
    if (!editing) return;
    const key = (e: KeyboardEvent) => {
      // Enter auf „Cancel“ drückt „Cancel“, nicht „Save position“.
      if (e.defaultPrevented || (e.key === "Enter" && e.target instanceof Element && e.target.closest("button"))) return;
      if (e.key === "Escape") { e.preventDefault(); cancel(); }
      else if (e.key === "Enter") { e.preventDefault(); save(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  /** Ein noch laufender Zug endet mit: sonst käme die verworfene Stelle beim Weiterziehen zurück. */
  const letGo = () => { drag.current = undefined; resize.current = undefined; };
  const cancel = () => { letGo(); setEditing(false); setDraft(undefined); setLiveHeight(undefined); };
  if (!cover) return null;
  const pos = draft ?? position;
  const scale = liveHeight ?? coverHeight(store, pageID);
  // Position und Höhe gehören zum Bearbeiten-Modus: „Save position“ speichert beides, „Cancel“ verwirft beides.
  const save = () => {
    letGo();
    if (draft !== undefined) setCoverPosition(store, pageID, draft);
    if (liveHeight !== undefined) setCoverHeight(store, pageID, liveHeight);
    setEditing(false); setDraft(undefined); setLiveHeight(undefined);
  };
  return (
    <div className="page-cover" data-testid="page-cover"
      style={{ ["--cover-scale" as string]: String(scale), ...(image ? {} : { background: coverBackground(cover) }) }}
      data-repositioning={editing ? "" : undefined}
      onPointerDown={(e) => {
        if (!editing || !image || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, pos, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        // Bild folgt dem Zeiger: nach unten ziehen zeigt mehr vom oberen Bildteil.
        setDraft(Math.min(1, Math.max(0, d.pos - (e.clientY - d.y) / Math.max(1, e.currentTarget.clientHeight))));
      }}
      onPointerUp={(e) => { if (drag.current?.id === e.pointerId) drag.current = undefined; }}
      onPointerCancel={() => { drag.current = undefined; }}>
      {image && url ? <img src={url} alt="" draggable={false} style={{ objectPosition: `center ${(pos * 100).toFixed(1)}%` }} /> : null}
      {editing ? <div className="page-cover-hint t-meta" aria-live="polite">{image ? "Drag image to reposition · drag the bottom edge to resize" : "Drag the bottom edge to resize"}</div> : null}
      {!readOnly ? (
        <div className="page-cover-actions" data-visible={editing ? "" : undefined}>
          {editing ? (
            <>
              <BasedButton variant="secondary" label="Save position" onClick={save} />
              <BasedButton variant="ghost" label="Cancel" onClick={cancel} />
            </>
          ) : (
            <>
              <BasedButton variant="secondary" label="Change cover" onClick={() => setPicker((o) => !o)} />
              <BasedButton variant="secondary" label={image ? "Reposition" : "Resize"} onClick={() => { setPicker(false); setEditing(true); }} />
            </>
          )}
        </div>
      ) : null}
      {!readOnly && editing ? (
        <div className="page-cover-resize" role="separator" aria-orientation="horizontal" aria-label="Cover height" data-testid="cover-resize"
          tabIndex={0} aria-valuemin={COVER_HEIGHT_MIN} aria-valuemax={COVER_HEIGHT_MAX} aria-valuenow={scale}
          onKeyDown={(e) => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            setLiveHeight(Math.min(COVER_HEIGHT_MAX, Math.max(COVER_HEIGHT_MIN, scale + (e.key === "ArrowDown" ? 0.1 : -0.1))));
          }}
          onDoubleClick={() => setLiveHeight(1)}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault(); e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            resize.current = { y: e.clientY, h: scale, px: Math.max(1, e.currentTarget.parentElement!.clientHeight), id: e.pointerId };
          }}
          onPointerMove={(e) => {
            const r = resize.current;
            if (!r || r.id !== e.pointerId) return;
            e.stopPropagation();
            setLiveHeight(Math.min(COVER_HEIGHT_MAX, Math.max(COVER_HEIGHT_MIN, r.h * (1 + (e.clientY - r.y) / r.px))));
          }}
          onPointerUp={(e) => {
            const r = resize.current;
            if (!r || r.id !== e.pointerId) return;
            resize.current = undefined;
          }}
          onPointerCancel={() => { resize.current = undefined; }} />
      ) : null}
      {picker ? <CoverPicker store={store} pageID={pageID} hasCover onClose={() => setPicker(false)} /> : null}
    </div>
  );
}

/** Bild als Seiten-Icon hochladen. */
export async function uploadPageIcon(store: WorkspaceStore, pageID: string, file: File): Promise<boolean> {
  const a = await uploadImage(file);
  if (!a) return false;
  setPageIconImage(store, pageID, { asset: a });
  return true;
}
