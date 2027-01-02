// Import- und Export-Dialoge. Import: Dateien, Ordner oder ZIP (Notion-HTML-Export, Markdown/CSV, Based-Archiv) im
// Import-Worker vorbereiten – mit Fortschritt und Abbrechen –, dann im Store-Worker schreiben und berichten.
// Export: Seite als Markdown, HTML (eigenständige Datei oder ZIP mit Unterseiten/assets) oder PDF (Druckansicht);
// Workspace als ZIP (Markdown oder HTML mit assets/) oder Based-Archiv, als Download.
import { Icon } from "../icons.js";
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedSwitcher } from "@based/ui/astryx";
import { useReturnFocus } from "@based/ui/native";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { download } from "../shell/download.js";
import { exportStylesheet } from "../shell/exportCss.js";
import { useModalFocus } from "../shell/modalFocus.js";
import { printHTML } from "../shell/print.js";
import { plainError } from "../worker/diskFull.js";
import type { StoreClient } from "../worker/client.js";
import { CommentsStatusNote } from "./NotionComments.js";
import { ImportReportLines } from "./ImportReportLines.js";
import { CopyReport, NotionImport } from "./NotionImport.js";
import { ImportCancelledError, prepareInWorker, readFiles, type PreparingImport } from "../worker/importClient.js";
import { useBackStep } from "../shell/backSteps.js";
import type { ExportFile, ImportSummary, PageExportFormat, WorkspaceExportFormat } from "../worker/interop.js";

/** Zurück (⌘[, Wischen) schließt den Dialog. Solange er arbeitet, bleibt er stehen, sonst liefe ein Import ungesehen weiter (Astra, 27.12.2026, M225). */
function Dialog({ title, onClose, busy, children }: { title: string; onClose: () => void; busy?: boolean; children: ReactNode }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useReturnFocus(); // BSD-304
  useModalFocus(box);
  useBackStep(true, () => { if (!busy) onClose(); });
  // Vor dem ersten Bild: Nachgeladen ist der Dialog sonst schon zu sehen, bevor er auf Escape hört.
  useLayoutEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id} className="dialog">
        <h2 id={id} className="t-heading">{title}</h2>
        {children}
      </div>
    </div>
  );
}

const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

function summaryLine(s: ImportSummary): string {
  const parts: string[] = [];
  if (s.pages) parts.push(count(s.pages, "page"));
  if (s.databases) parts.push(count(s.databases, "database"));
  if (s.rows) parts.push(count(s.rows, "row"));
  if (s.assets) parts.push(count(s.assets, "attached file"));
  if (s.archiveRecords) parts.push(count(s.archiveRecords, "record") + " from an archive");
  // BSD-423: sagen, dass Gelöschtes zurückkam (sonst wirkt ein Rückweg-Import wie „nichts passiert“)
  const back = s.restored ? ` ${count(s.restored, "record")} came back from Trash or deletion.` : "";
  return parts.length ? `Imported ${parts.join(", ")}.${back}` : "Nothing new to import.";
}

type Phase =
  | { k: "pick" }
  | { k: "reading" }
  | { k: "preparing"; fraction: number }
  | { k: "writing" }
  | { k: "done"; summary: ImportSummary; report?: string }
  /** BSD-217: direkt aus Notion über die API. */
  | { k: "notion" }
  | { k: "error"; message: string };

/** Import-Dialog. `onOpenPage` (optional) bietet an, die erste importierte Seite zu öffnen. */
export const ImportDialog = guarded("ImportDialog", ImportDialogContent);
function ImportDialogContent({ client, onClose, onOpenPage, onDone, onImported, initial = "pick" }: { /** Etwas ist wirklich im Workspace angekommen (nicht erst nach „Done“). */ onImported?: (() => void) | undefined; client: StoreClient; onClose: () => void; onOpenPage?: (id: string) => void; /** „Done“ nach einem Import (nicht Abbrechen): z. B. aus den Einstellungen dorthin, wo man das Importierte sieht. */ onDone?: () => void; initial?: "pick" | "notion" }) {
  const [phase, setPhase] = useState<Phase>({ k: initial });
  const running = useRef<PreparingImport | undefined>(undefined);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const imported = useRef(onImported);
  imported.current = onImported;
  useEffect(() => { if (phase.k === "done") imported.current?.(); }, [phase.k]);
  useEffect(() => () => {
    alive.current = false;
    running.current?.cancel();
  }, []);

  const start = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setPhase({ k: "reading" });
    try {
      const read = await readFiles(Array.from(list));
      if (!alive.current) return;
      setPhase({ k: "preparing", fraction: 0 });
      const stored = client.importRun();
      const job = prepareInWorker(read, (fraction) => alive.current && setPhase({ k: "preparing", fraction }), undefined, (a) => stored.asset(a), () => stored.discard());
      running.current = job;
      const payload = await job.result;
      running.current = undefined;
      if (!alive.current) return;
      setPhase({ k: "writing" });
      const summary = await stored.commit(payload);
      if (alive.current) setPhase({ k: "done", summary });
    } catch (e) {
      running.current = undefined;
      if (!alive.current) return;
      if (e instanceof ImportCancelledError) setPhase({ k: "pick" });
      else setPhase({ k: "error", message: plainError(e) });
    } finally {
      if (files.current) files.current.value = "";
      if (folder.current) folder.current.value = "";
    }
  };

  const [notionBusy, setNotionBusy] = useState(false);
  const busy = phase.k === "reading" || phase.k === "preparing" || phase.k === "writing" || (phase.k === "notion" && notionBusy);
  const fraction = phase.k === "preparing" ? phase.fraction : phase.k === "writing" ? 1 : 0;
  return (
    <Dialog title={phase.k === "notion" ? "Import from Notion" : "Import"} onClose={onClose} busy={busy}>
      <input ref={files} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Choose files to import"
        accept=".zip,.html,.htm,.md,.markdown,.csv,.txt,.json,.jsonl,.enex,.opml,.docx,.jex,.tar,.bear2bk,.textpack,.excalidraw,.canvas" onChange={(e) => void start(e.target.files)} />
      <input ref={folder} type="file" className="sr-only" tabIndex={-1} aria-label="Choose a folder to import"
        {...{ webkitdirectory: "" }} onChange={(e) => void start(e.target.files)} />
      {phase.k === "pick" || phase.k === "error" ? (
        <>
          <p className="t-desc">Choose an export from one of these apps, or files and folders. Importing the same Notion export again updates those pages and keeps what you changed in Based.</p>
          <dl className="import-sources" aria-label="What you can import" data-testid="import-sources">
            {IMPORT_SOURCES.map((src) => (
              <div key={src.app} className="import-sources-row">
                <dt>{src.app}</dt>
                <dd className="t-desc">{src.how}</dd>
              </div>
            ))}
          </dl>
          {phase.k === "error" ? <p role="alert" className="dialog-error">Import failed: {phase.message}</p> : null}
          <button type="button" className="import-source" onClick={() => setPhase({ k: "notion" })}>
            <span className="grow">
              <strong>Connect Notion directly</strong>
              <span className="t-desc">Keeps database views, layouts and page structure. Uses a Notion integration token.</span>
            </span>
            <span aria-hidden="true" className="import-source-arrow">→</span>
          </button>
          <div className="dialog-actions">
            <BasedButton label="Close" variant="ghost" onClick={onClose} />
            <BasedButton label="Choose folder…" onClick={() => folder.current?.click()} />
            <BasedButton label="Choose files…" variant="primary" onClick={() => files.current?.click()} />
          </div>
        </>
      ) : null}
      {phase.k === "notion" ? (
        <NotionImport client={client} onBack={() => setPhase({ k: "pick" })} onBusy={setNotionBusy} onClose={onClose} onOpenPage={onOpenPage}
          onDone={(summary, report) => setPhase({ k: "done", summary, report })} />
      ) : null}
      {busy && phase.k !== "notion" ? (
        <>
          <p className="t-desc" aria-live="polite">{phase.k === "reading" ? "Reading files…" : phase.k === "writing" ? "Adding to your workspace…" : "Preparing import…"}</p>
          <div className="progress" role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
            <span style={{ width: `${Math.round(fraction * 100)}%` }} />
          </div>
          <div className="dialog-actions">
            <BasedButton label="Cancel" disabled={phase.k !== "preparing"} onClick={() => running.current?.cancel()} />
          </div>
        </>
      ) : null}
      {phase.k === "done" ? <ImportReport client={client} comments={phase.report ? <CommentsStatusNote client={client} /> : null} summary={phase.summary} report={phase.report} onClose={onClose} onDone={onDone} onMore={() => setPhase({ k: "pick" })} onOpenPage={onOpenPage} /> : null}
    </Dialog>
  );
}

/** BSD-567: je App eine Zeile – wo der Export liegt und was man wählt. */
export const IMPORT_SOURCES: readonly { app: string; how: string }[] = [
  { app: "Notion", how: "Settings → Export all workspace content → HTML or Markdown & CSV. Choose the .zip, all of its parts, or the unpacked folder." },
  { app: "Obsidian", how: "Choose the vault folder or a .zip of it. Canvases and Excalidraw drawings become boards." },
  { app: "Excalidraw, JSON Canvas", how: "Choose .excalidraw or .canvas files. Each file becomes a board." },
  { app: "Logseq", how: "Choose the graph folder or a .zip of it." },
  { app: "Bear", how: "File → Export Notes as Markdown or TextBundle, or a backup (.bear2bk)." },
  { app: "Evernote", how: "Export a notebook as .enex. Each notebook becomes a database." },
  { app: "Joplin", how: "File → Export all → JEX (.jex), or the RAW folder." },
  { app: "Roam Research", how: "Export All → JSON." },
  { app: "Google Keep", how: "Google Takeout with Keep selected. Choose the .zip." },
  { app: "Simplenote", how: "Settings → Tools → Export notes. Choose the .zip." },
  { app: "Standard Notes", how: "Preferences → Backups → download a decrypted backup." },
  { app: "ChatGPT, Claude", how: "Export your data in the app's settings. Choose the .zip from the email." },
  { app: "Markdown, text", how: "Files or whole folders. Folders become pages." },
  { app: "Word, OPML, CSV, JSON", how: ".docx, .opml, .csv, .json. CSV and a JSON list of objects become databases." },
  { app: "Based", how: "A Based archive from Settings → Import & export → Export workspace." },
];

function ImportReport({ client, comments, summary, report, onClose, onDone, onMore, onOpenPage }: { client: StoreClient; comments?: ReactNode; summary: ImportSummary; report?: string | undefined; onClose: () => void; onDone?: (() => void) | undefined; onMore: () => void; onOpenPage?: ((id: string) => void) | undefined }) {
  const first = summary.rootIDs[0];
  return (
    <>
      <p role="status" data-testid="import-summary">{summaryLine(summary)}</p>
      <ImportReportLines client={client} title="Skipped and notes" lines={summary.warnings.map((text) => ({ text, places: summary.places?.[text] ?? [] }))} onOpen={onOpenPage ? (id) => { onClose(); onOpenPage(id); } : undefined} />
      {comments}
      <div className="dialog-actions">
        {report ? <CopyReport report={report} /> : null}
        <BasedButton label="Import more…" variant="ghost" onClick={onMore} />
        {first && onOpenPage ? <BasedButton label="Open" onClick={() => { onClose(); onOpenPage(first); }} /> : null}
        <BasedButton label="Done" variant="primary" onClick={() => { onClose(); onDone?.(); }} />
      </div>
    </>
  );
}

type PageFormat = PageExportFormat | "pdf";
const PAGE_FORMATS: { value: PageFormat; label: string; hint: string }[] = [
  { value: "markdown", label: "Markdown", hint: "A .md file (databases as .csv)" },
  { value: "html", label: "HTML", hint: "A standalone web page you can open anywhere" },
  { value: "pdf", label: "PDF", hint: "Opens the print dialog — choose “Save as PDF” there" },
  { value: "docx", label: "Word", hint: "A .docx document for Word, Pages or Google Docs (images included)" },
  { value: "opml", label: "OPML", hint: "An outline for Workflowy, Dynalist, OmniOutliner, Logseq …" },
  { value: "json", label: "JSON", hint: "Structured data for scripts and other apps (blocks, properties, rows)" },
];
const WORKSPACE_FORMATS: { value: WorkspaceExportFormat; label: string; hint: string }[] = [
  { value: "markdown", label: "Markdown", hint: "ZIP with .md and .csv files, sub-pages in folders, assets/" },
  { value: "html", label: "HTML", hint: "ZIP with web pages, sub-pages in folders, images and files in assets/" },
  { value: "archive", label: "Based archive", hint: "Everything, lossless — import it into Based again" },
];

/** Export-Dialog: mit `pageID` die Seite, sonst der ganze Workspace. */
export const ExportDialog = guarded("ExportDialog", ExportDialogContent);
function ExportDialogContent({ client, pageID, onClose }: { client: StoreClient; pageID?: string; onClose: () => void }) {
  const formats = pageID ? PAGE_FORMATS : WORKSPACE_FORMATS;
  const [format, setFormat] = useState<WorkspaceExportFormat | PageFormat>("markdown");
  const [subpages, setSubpages] = useState(false);
  const [images, setImages] = useState<"embed" | "folder">("embed");
  const [frontmatter, setFrontmatter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | undefined>();
  const labelID = useId();
  const [partial, setPartial] = useState<ExportFile>();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** Eine andere Wahl: das Paket der vorigen wird nicht mehr angeboten. */
  const option = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPartial(undefined); setResult(undefined); };
  const run = async () => {
    setBusy(true);
    setResult(undefined);
    try {
      if (pageID && format === "pdf") {
        const doc = await client.printPage(pageID, exportStylesheet());
        if (!alive.current) return; // abgebrochen: kein Druckfenster hinterher
        await printHTML(doc.html, doc.title);
        setResult({ ok: true, text: `Sent “${doc.title}” to the print dialog.${doc.missing ? ` ${doc.missing} image${doc.missing === 1 ? " is" : "s are"} missing on this device.` : ""}` });
        return;
      }
      // HTML: Stylesheet aus den Tokens; eine Seite bettet Bilder ein (oder legt sie in assets/), der Workspace legt sie in assets/.
      const html = format === "html" ? { css: exportStylesheet(), ...(pageID ? { subpages, images } : {}) } : format === "markdown" && frontmatter ? { frontmatter: true } : undefined;
      const file = pageID ? await client.exportPage(pageID, format as PageExportFormat, html) : await client.exportWorkspace(format as WorkspaceExportFormat, html);
      if (!alive.current) return;
      if (file.missingAttachments) {
        setPartial(file);
        setResult({ ok: false, text: file.summary });
        return;
      }
      download(file);
      setResult({ ok: true, text: file.summary });
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const choose = (value: typeof format) => { setFormat(value); setPartial(undefined); setResult(undefined); };
  // Eine Gruppe, ein Tab-Stopp: darin wählen die Pfeiltasten.
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step || busy) return;
    e.preventDefault();
    const i = (formats.findIndex((f) => f.value === format) + step + formats.length) % formats.length;
    choose(formats[i]!.value);
    e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[i]?.focus();
  };
  const zip = subpages || images === "folder";
  return (
    <Dialog title={pageID ? "Export page" : "Export workspace"} onClose={onClose} busy={busy}>
      <div id={labelID} className="t-meta">Format</div>
      <div role="radiogroup" aria-labelledby={labelID} className="dialog-options" data-arrow-nav="off" onKeyDown={arrows}>
        {formats.map((f) => (
          <button key={f.value} type="button" role="radio" aria-checked={format === f.value} tabIndex={format === f.value ? 0 : -1} className="dialog-option" disabled={busy} onClick={() => choose(f.value)}>
            <span className="grow">
              <strong>{f.label}</strong>
              <span className="t-desc" style={{ display: "block" }}>{f.hint}</span>
            </span>
            {format === f.value ? <Icon name="check" size={16} /> : null}
          </button>
        ))}
      </div>
      {pageID && format === "html" ? (
        <div className="export-options" data-testid="html-export-options">
          <CheckboxInput label="Include sub-pages" description="Each sub-page becomes its own file, in a folder next to this page." value={subpages} isDisabled={busy} onChange={option(setSubpages)} />
          <BasedSwitcher label="Images" value={images} disabled={busy} onChange={option((v: string) => setImages(v === "folder" ? "folder" : "embed"))}
            items={[{ id: "embed", label: "Embedded in the page" }, { id: "folder", label: "In an assets folder" }]} />
          <p className="t-desc">{zip ? "You get a ZIP with the page" + (subpages ? ", its sub-pages" : "") + (images === "folder" ? " and an assets folder." : ".") : "You get one .html file. Attached files that can't be embedded (PDF, video) come along in a ZIP."}</p>
        </div>
      ) : null}
      {format === "markdown" ? (
        <div className="export-options" data-testid="markdown-export-options">
          <CheckboxInput label="Properties as YAML front matter" description="Title, dates and properties at the top of each file — for Obsidian and other Markdown tools." value={frontmatter} isDisabled={busy} onChange={option(setFrontmatter)} />
        </div>
      ) : null}
      {result ? <p ref={showResult} role={result.ok ? "status" : "alert"} className={result.ok ? "t-desc" : "dialog-error"} data-testid="export-result">{result.text}</p> : null}
      <div className="dialog-actions">
        <BasedButton label={result?.ok ? "Done" : "Cancel"} variant="ghost" onClick={onClose} />
        {partial ? <BasedButton label="Download incomplete archive" onClick={() => {
          download(partial);
          setResult({ ok: false, text: "Download started. " + partial.summary });
          setPartial(undefined);
        }} /> : <BasedButton label={busy ? (format === "pdf" ? "Preparing…" : "Exporting…") : format === "pdf" ? "Print…" : "Export"} variant="primary" busy={busy} onClick={() => void run()} />}
      </div>
    </Dialog>
  );
}

/** Die Meldung nach dem Export steht unter allen Formaten: ins Bild holen, wenn der Dialog scrollt. */
const showResult = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** Abschnitt in den Einstellungen. */
export function ImportExportSettings({ client, onOpenPage }: { client: StoreClient; onOpenPage?: (id: string) => void }) {
  const [open, setOpen] = useState<"import" | "export" | undefined>();
  return (
    <>
      <div style={{ marginTop: "var(--space-5)" }}>
        <h2 className="t-heading">Import &amp; export</h2>
        <p className="t-desc" style={{ marginTop: "var(--space-1)" }}>Bring in a Notion export or Markdown files, or take everything with you.</p>
      </div>
      <div className="setting inline">
        <div className="setting-label">Import</div>
        <div className="choices"><button type="button" className="btn" onClick={() => setOpen("import")}>Import…</button></div>
      </div>
      <div className="setting inline">
        <div className="setting-label">Export</div>
        <div className="choices"><button type="button" className="btn" onClick={() => setOpen("export")}>Export workspace…</button></div>
      </div>
      {open === "import" ? <ImportDialog client={client} onClose={() => setOpen(undefined)} {...(onOpenPage ? { onOpenPage } : {})} /> : null}
      {open === "export" ? <ExportDialog client={client} onClose={() => setOpen(undefined)} /> : null}
    </>
  );
}
