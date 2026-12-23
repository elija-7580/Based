// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anzeige einer Datei je Art: PDF (pdf.js, PdfView.tsx), Bild, Audio/Video, Text und Tabellen (Kern `previewFile`);
// alles andere bietet den Download an. Gemeinsam für Drive (FileView.tsx) und Mail-Anhänge (mail/AttachmentPreview.tsx).
import { previewFile, previewKind, type FilePreview as Preview } from "@based/core";
import { BasedButton, BasedMediaPlayer } from "@based/ui/astryx";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Icon } from "../icons.js";
import { sniffedBlob } from "./files.js";
import "./drive.css";

const PdfView = lazy(() => import("./PdfView.js").then((m) => ({ default: m.PdfView })));

/** Text und Tabellen: so viel wird höchstens gelesen und gezeigt. */
export const TEXT_LIMITS = { maxBytes: 2 * 1024 * 1024, maxRows: 2000, maxColumns: 60 };

export interface PreviewedFile {
  /** Name, wie er dasteht. */
  name: string;
  /** Name, nach dem sich die Anzeige richtet, wenn er abweicht (beim Hochladen; Umbenennen ändert die Bytes nicht). */
  named?: string | undefined;
  mime?: string | undefined;
}

export function FilePreview({ file, bytes, page, onDownload }: { file: PreviewedFile; bytes: ArrayBuffer; page?: number | undefined; onDownload: () => void }) {
  const named = file.named ?? file.name;
  const kind = previewKind(named, file.mime);
  const preview: Preview = useMemo(
    () => (kind === "text" || kind === "csv" ? previewFile({ name: named, ...(file.mime ? { mime: file.mime } : {}), bytes: new Uint8Array(bytes) }, TEXT_LIMITS) : { kind }),
    [kind, named, file.mime, bytes],
  );
  const url = useBlobURL(preview.kind === "image" || preview.kind === "audio" || preview.kind === "video" ? bytes : undefined);

  if (preview.kind === "pdf") {
    return (
      <Suspense fallback={<p className="t-desc drive-file-note" role="status">Loading PDF…</p>}>
        <PdfView bytes={bytes} name={file.name} startPage={page} />
      </Suspense>
    );
  }
  if (preview.kind === "image") return url ? <div className="drive-file-image" data-testid="drive-image"><img src={url} alt={file.name} draggable={false} /></div> : null;
  if (preview.kind === "audio" || preview.kind === "video") return url ? <div className="drive-file-media" data-kind={preview.kind}><BasedMediaPlayer src={url} kind={preview.kind} label={file.name} testID="drive-media" /></div> : null;
  if (preview.kind === "text") {
    return (
      <div className="drive-file-text" data-testid="drive-text" tabIndex={0} aria-label={`${file.name}, text`}>
        {preview.text ? <pre>{preview.text}</pre> : <p className="t-desc">This file is empty.</p>}
        {preview.truncated ? <p className="t-desc">This is the beginning of the file. Download it to see everything.</p> : null}
      </div>
    );
  }
  if (preview.kind === "csv") {
    return (
      <div className="drive-file-text" data-testid="drive-csv" tabIndex={0} aria-label={`${file.name}, table`}>
        <table className="team-table drive-file-table">
          <thead><tr>{preview.header.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
          <tbody>{preview.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table>
        {preview.truncated ? <p className="t-desc">This is the beginning of the table. Download the file to see everything.</p> : null}
      </div>
    );
  }
  return (
    <div className="drive-empty" data-testid="drive-no-preview">
      <span className="tile"><Icon name="page" /></span>
      <h2 className="t-section">No preview available</h2>
      <p className="t-desc">Based can't show this kind of file yet. Download it to open it in another app.</p>
      <BasedButton label="Download" icon={<Icon name="download" size={16} />} onClick={onDownload} />
    </div>
  );
}

/** Blob-URL für die Lebensdauer der Anzeige. */
export function useBlobURL(bytes: ArrayBuffer | undefined): string | undefined {
  const [url, setURL] = useState<string>();
  useEffect(() => {
    if (!bytes) { setURL(undefined); return; }
    const u = URL.createObjectURL(sniffedBlob(bytes));
    setURL(u);
    return () => URL.revokeObjectURL(u);
  }, [bytes]);
  return url;
}
