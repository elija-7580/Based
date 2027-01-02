// BSD-217 Teil 2: „Import from Notion“ über die Notion-API – Seiten, Datenbanken mit ihren Ansichten (Filter,
// Sortierung, Gruppen, Layouts), Spalten und Struktur. Token nur auf diesem Gerät (verschlüsselt, shell/secrets.ts),
// Anfragen gehen direkt an Notion (Desktop-App), nicht über einen Based-Server.
import { BasedButton } from "@based/ui/astryx";
import { copyText } from "../shell/copyText.js";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { hybridReportLines, NotionWorkspaceImport, parseNotionTargets, type HybridMode, type NotionPreview as Preview } from "@based/core";
import { useEffect, useRef, useState } from "react";
import { hybridImport } from "../worker/notionHybridClient.js";
import { CommentsOption, CommentsStatusNote } from "./NotionComments.js";
import { notionComments } from "../worker/notionCommentsClient.js";
import { NotionPreview } from "./NotionPreview.js";
import { HybridReport, HybridRunning, useHybridImport } from "./NotionHybrid.js";
import { describeNotionError, notionBaseURL, notionTestRate, notionToken, notionTransport } from "../shell/notionTransport.js";
import type { ImportRun, StoreClient } from "../worker/client.js";
import { ImportCancelledError } from "../worker/importClient.js";
import type { ImportSummary } from "../worker/interop.js";
import { NotionImportError, runNotionImport, type NotionImportJob } from "../worker/notionApiClient.js";

type Phase =
  | { k: "form" }
  | { k: "running"; fraction: number; message: string }
  | { k: "preview"; preview: Preview }
  | { k: "writing" }
  | { k: "error"; message: string; report?: string | undefined };

interface Props {
  client: StoreClient;
  onBack: () => void;
  onDone: (summary: ImportSummary, report: string) => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
  onOpenPage?: ((id: string) => void) | undefined;
}

/** Name eines gewählten Exports; mehrere Teile als „erster Teil + N more“ (BSD-565). */
export const zipsLabel = (files: readonly { name: string }[]): string | undefined => {
  const sorted = [...files].map((f) => f.name).sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  if (sorted.length === 0) return undefined;
  return sorted.length === 1 ? sorted[0] : `${sorted[0]} + ${sorted.length - 1} more`;
};
const shortDate = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function NotionImport({ client, onBack, onDone, onBusy, onClose, onOpenPage }: Props) {
  const [phase, setPhase] = useState<Phase>({ k: "form" });
  const [token, setToken] = useState("");
  const [saved, setSaved] = useState(false);
  const [remember, setRemember] = useState(true);
  const [links, setLinks] = useState("");
  const [subpages, setSubpages] = useState(true);
  const [withFiles, setFiles] = useState(true);
  const [rowContent, setRowContent] = useState(true);
  const [comments, setComments] = useState(() => notionComments.wanted);
  const [check, setCheck] = useState<{ k: "idle" } | { k: "busy" } | { k: "ok"; who: string } | { k: "bad"; message: string }>({ k: "idle" });
  const job = useRef<NotionImportJob | undefined>(undefined);
  /** Der eine laufende Versuch: er sperrt sofort, noch bevor die Verbindung steht, und lässt sich auch davor abbrechen. */
  const attempt = useRef<{ stopped: boolean } | undefined>(undefined);
  const begin = () => {
    if (attempt.current) return undefined;
    setPhase({ k: "running", fraction: 0, message: "Connecting to Notion…" });
    return (attempt.current = { stopped: false });
  };
  const stop = () => {
    if (job.current) { job.current.cancel(); return; }
    if (attempt.current) attempt.current.stopped = true;
    attempt.current = undefined;
    setPhase({ k: "form" });
  };
  /** Eine Prüfung gilt nur dem Token, mit dem sie begann. */
  const checks = useRef(0);
  const forgetCheck = () => { checks.current++; setCheck({ k: "idle" }); };
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void notionToken.has().then((h) => alive.current && setSaved(h)).catch(() => undefined);
    return () => {
      alive.current = false;
      if (attempt.current) attempt.current.stopped = true;
      job.current?.cancel();
    };
  }, []);
  // BSD-317: mit Notions HTML-Export (ZIP) kommt der Inhalt aus der Datei, die API liefert nur die Struktur.
  const hybrid = useHybridImport();
  // BSD-565: ein großer Export kommt in Teilen (…-Part-1.zip, …-Part-2.zip) – alle Teile zusammen wählen.
  const [zips, setZips] = useState<File[]>([]);
  const zip = zips.length > 0;
  const zipInput = useRef<HTMLInputElement>(null);
  const hybridRunning = hybrid.k === "running" || hybrid.k === "stopping";
  const busy = phase.k === "running" || phase.k === "preview" || phase.k === "writing";
  // Solange nur die Struktur fehlt, bleibt der Dialog offen; danach läuft der Import ohne ihn weiter.
  useEffect(() => onBusy(busy || (hybridRunning && !hybrid.structureReady)), [busy, hybridRunning, hybrid.structureReady, onBusy]);
  useEffect(() => { if (hybrid.k === "idle") void hybridImport.restore(client); }, [client, hybrid.k]);
  useEffect(() => () => hybridImport.seen(), []);
  const earlier = hybridImport.savedState();
  const [needsFull, setNeedsFull] = useState(false);
  useEffect(() => {
    let current = true;
    // Ohne Antwort fehlt nur der Hinweis.
    if (hybrid.k === "idle") void hybridImport.needsFullImport(client).then((needs) => { if (current) setNeedsFull(needs); }, () => undefined);
    return () => { current = false; };
  }, [client, hybrid.k]);

  const base = notionBaseURL();
  const currentToken = async () => token.trim() || (saved ? (await notionToken.get()) ?? "" : "");
  const targets = parseNotionTargets(links);
  // Zeilen, aus denen sich kein Ziel lesen lässt (doppelte Links zählen nicht als Fehler).
  const unreadable = links.split("\n").filter((line) => line.trim() !== "" && parseNotionTargets(line).length === 0).length;

  /** Nur Unlesbares im Feld: leer hieße „alles“, gemeint war aber eine Seite. */
  const wrongLinks = !zip && unreadable > 0 && targets.length === 0;

  const verify = async () => {
    const n = ++checks.current, current = () => alive.current && n === checks.current;
    setCheck({ k: "busy" });
    try {
      const t = await currentToken();
      if (!t) throw new Error("Paste the integration token first.");
      const transport = await notionTransport();
      const who = await NotionWorkspaceImport.verify(t, transport, base ? { baseURL: base } : undefined);
      if (current()) setCheck({ k: "ok", who });
    } catch (e) {
      if (current()) setCheck({ k: "bad", message: describeNotionError(e, { customBase: base !== undefined }) });
    }
  };

  const startHybrid = async (mode: HybridMode) => {
    const run = begin();
    if (!run) return;
    try {
      const t = await currentToken();
      if (run.stopped) return;
      if (!t) {
        setPhase({ k: "error", message: "Paste the integration token first." });
        return;
      }
      if (token.trim()) await notionToken.set(remember ? token : undefined);
      const transport = await notionTransport();
      if (run.stopped) return;
      setPhase({ k: "form" });
      notionComments.want(comments);
      hybridImport.start({ client, token: t, mode, zips, zipName: zipsLabel(zips), transport, baseURL: base, downloadFiles: withFiles });
      if (comments) notionComments.afterHybrid({ client, token: t, transport, baseURL: base, requestsPerSecond: notionTestRate(), begin: { scope: comments } });
    } catch (e) {
      if (alive.current && !run.stopped) setPhase({ k: "error", message: describeNotionError(e, { customBase: base !== undefined }) });
    } finally { if (attempt.current === run) attempt.current = undefined; }
  };

  const start = async () => {
    if (zip) return startHybrid("full");
    if (wrongLinks) return;
    const run = begin();
    if (!run) return;
    let report: string | undefined, stored: ImportRun | undefined;
    try {
      const t = await currentToken();
      if (run.stopped) return;
      if (!t) {
        setPhase({ k: "error", message: "Paste the integration token first." });
        return;
      }
      if (token.trim()) {
        if (remember) await notionToken.set(token);
        else await notionToken.set(undefined);
      }
      const transport = await notionTransport();
      if (run.stopped) return;
      const files = (stored = client.importRun());
      const running = runNotionImport({
        token: t, targets, transport, baseURL: base, requestsPerSecond: notionTestRate(),
        options: { subpages, downloadFiles: withFiles, rowContent },
        onPreview: (preview) => alive.current && setPhase({ k: "preview", preview }),
        onProgress: (fraction, message) => alive.current && setPhase({ k: "running", fraction, message }),
        onAsset: (a) => files.asset(a),
      });
      job.current = running;
      const done = await running.result;
      job.current = undefined;
      report = done.report;
      if (!alive.current) return;
      setPhase({ k: "writing" });
      const summary = await files.commit(done.payload);
      if (comments) void notionComments.start({ client, token: t, transport, baseURL: base, requestsPerSecond: notionTestRate(), begin: { scope: comments, pageIDs: done.pageIDs } });
      if (alive.current) onDone(summary, done.report);
    } catch (e) {
      job.current = undefined;
      if (e instanceof ImportCancelledError) void stored?.discard().catch(() => undefined);
      if (!alive.current || run.stopped) return;
      if (e instanceof ImportCancelledError) setPhase({ k: "form" });
      else setPhase({ k: "error", message: describeNotionError(e, { customBase: base !== undefined }), report: e instanceof NotionImportError ? e.report : report });
    } finally { if (attempt.current === run) attempt.current = undefined; }
  };

  if (hybrid.preview) return <NotionPreview preview={hybrid.preview} source={hybrid.zipName ?? "Notion export"} onAnswer={(ok) => hybridImport.confirm(ok)} />;
  if (phase.k === "preview") return <NotionPreview preview={phase.preview} source={targets.length === 0 ? "Everything shared with the integration" : targets.length === 1 ? "1 Notion link" : `${targets.length} Notion links`}
    onAnswer={(ok) => { if (!ok) return stop(); setPhase({ k: "running", fraction: 0, message: "Importing…" }); job.current?.confirm(); }} />;
  if (hybridRunning) return <HybridRunning status={hybrid} onClose={onClose} />;
  if (hybrid.k === "done") return <HybridReport client={client} status={hybrid} onClose={onClose} onOpenPage={onOpenPage} comments={<CommentsStatusNote client={client} token={token} />} reportLines={hybridReportLines} copyReport={(report) => <CopyReport report={report} />} />;

  if (busy) {
    const fraction = phase.k === "running" ? phase.fraction : 1;
    return (
      <>
        <p className="t-desc" aria-live="polite" data-testid="notion-progress">{phase.k === "running" ? phase.message : "Adding to your workspace…"}</p>
        <div className="progress" role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
          <span style={{ width: `${Math.round(fraction * 100)}%` }} />
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn" disabled={phase.k !== "running"} onClick={stop}>Cancel</button>
        </div>
      </>
    );
  }

  return (
    <form className="notion-import" onSubmit={(e) => { e.preventDefault(); void start(); }}>
      <p className="t-desc">
        Brings pages over with their layout — columns, toggles, callouts — and databases with every view: filters, sorts, groups, boards, calendars, timelines, charts and dashboards.
        Importing again updates those pages and keeps what you changed in Based.
      </p>
      {hybrid.k === "paused" ? (
        <div className="hybrid-note" role="status" data-testid="hybrid-paused">
          <p className="t-desc">
            <strong>An earlier import isn’t finished.</strong> {hybrid.remaining.toLocaleString("en-US")} {hybrid.remaining === 1 ? "page is" : "pages are"} still waiting for content.
            {hybrid.waitingForZip > 0 && !zip ? " Choose the same Notion export below to continue." : ""}
            {hybrid.unsaved ? " There’s no room on this device to remember it, so continue before you close Based." : ""}
          </p>
          <button type="button" className="btn" disabled={(!token.trim() && !saved) || (hybrid.waitingForZip > 0 && !zip)} onClick={() => void startHybrid("resume")}>Continue</button>
        </div>
      ) : earlier?.watermark !== undefined && earlier.phase !== "content" ? (
        <div className="hybrid-note" data-testid="hybrid-update">
          <p className="t-desc">{hybrid.updateStopped ? <span role="status">Update stopped. Nothing was changed. </span> : null}<strong>Already imported.</strong> Fetch what changed in Notion since {shortDate(earlier.watermark)} — pages you edited in Based stay as they are.</p>
          <button type="button" className="btn" disabled={!token.trim() && !saved} onClick={() => void startHybrid("delta")}>Update from Notion</button>
        </div>
      ) : needsFull ? (
        <div className="hybrid-note" data-testid="hybrid-again"><p className="t-desc"><strong>Already imported.</strong> Based no longer knows when this workspace was last updated. Do one full import with your Notion export to get “Update from Notion” back. Nothing is duplicated, and what you changed in Based stays.</p></div>
      ) : null}
      <CommentsStatusNote client={client} token={token} />
      {hybrid.k === "error" ? (
        <div className="dialog-report" role="alert" data-testid="hybrid-error">
          <p className="dialog-error">Import stopped: {describeNotionError(new Error(hybrid.error ?? ""), { customBase: base !== undefined })}{hybrid.structureReady ? " Nothing is lost — continue when you’re ready." : ""}</p>
          {hybrid.structureReady ? <BasedButton label="Continue" variant="secondary" onClick={() => hybridImport.dismiss()} /> : <BasedButton label="Hide" variant="ghost" onClick={() => hybridImport.dismiss()} />}
          {hybrid.diagnostic ? <CopyReport report={hybrid.diagnostic} /> : null}
        </div>
      ) : null}
      <details className="notion-help" open={!saved}>
        <summary className="t-meta">How to get a token</summary>
        <ol className="notion-steps t-desc">
          <li>In Notion, open <strong>Settings → Connections → Develop or manage integrations</strong> and create an internal integration with read access.</li>
          <li>Share the pages you want with it: <strong>••• → Connections</strong> on each top page.</li>
          <li>Paste the integration’s token here. It stays on this device, encrypted, and is only sent to Notion.</li>
        </ol>
      </details>
      <label className="field">
        <span className="t-meta">Integration token</span>
        <span className="field-row">
          <input type="password" className="input" autoComplete="off" spellCheck={false} aria-label="Integration token"
            placeholder={saved ? "Saved on this device — paste a new one to replace it" : "ntn_…"} value={token}
            onChange={(e) => { setToken(e.target.value); forgetCheck(); }} />
          <button type="button" className="btn" disabled={check.k === "busy" || (!token.trim() && !saved)} onClick={() => void verify()}>{check.k === "busy" ? "Checking…" : "Check"}</button>
        </span>
      </label>
      {check.k === "ok" ? <p className="t-desc notion-ok" role="status" data-testid="notion-verified">Connected as {check.who}</p> : null}
      {check.k === "bad" ? <p className="dialog-error" role="alert">{check.message}</p> : null}
      <div className="notion-options">
        <CheckboxInput label="Remember the token on this device" value={remember} onChange={setRemember} />
        {saved ? <button type="button" className="btn ghost" onClick={() => void notionToken.set(undefined).then(() => { setSaved(false); forgetCheck(); })}>Forget saved token</button> : null}
      </div>
      <div className="field">
        <span className="t-meta" id="notion-zip-label">Notion export for large workspaces (optional)</span>
        <span className="field-row hybrid-zip">
          <input ref={zipInput} type="file" accept=".zip" multiple className="sr-only" tabIndex={-1} aria-labelledby="notion-zip-label" data-testid="hybrid-zip"
            onChange={(e) => { setZips(Array.from(e.target.files ?? [])); if (hybrid.k === "error") hybridImport.dismiss(); }} />
          <span className="hybrid-zip-name t-desc" data-empty={zip ? undefined : ""}>{zip ? zipsLabel(zips) : "No export chosen"}</span>
          {zip ? <button type="button" className="btn ghost" onClick={() => { setZips([]); if (zipInput.current) zipInput.current.value = ""; }}>Remove</button> : null}
          <button type="button" className="btn" onClick={() => zipInput.current?.click()}>{zip ? "Change…" : "Choose ZIP…"}</button>
        </span>
        <span className="t-desc">
          In Notion: Settings → Export all workspace content → HTML, with subpages and folders. A large export comes in several parts – choose them all at once. Page content is then read from the file and Notion only supplies structure — thousands of pages take minutes instead of hours.
        </span>
      </div>
      {zip ? null : <label className="field">
        <span className="t-meta">Pages or databases (optional)</span>
        <textarea className="input notion-links" rows={3} aria-label="Notion links" spellCheck={false}
          placeholder="Paste Notion links, one per line. Leave empty to import everything shared with the integration."
          value={links} onChange={(e) => setLinks(e.target.value)} />
      </label>}
      {!zip && unreadable > 0 ? <p className="dialog-error" role="alert">{wrongLinks ? "No valid Notion link. Fix it, or clear the field to import everything." : unreadable === 1 ? "One line isn’t a Notion link or ID and will be skipped." : `${unreadable} lines aren’t Notion links or IDs and will be skipped.`}</p> : null}
      <div className="notion-options">
        {zip ? null : <CheckboxInput label="Include sub-pages" value={subpages} onChange={setSubpages} />}
        <CheckboxInput label="Copy images and files" value={withFiles} onChange={setFiles} />
        {zip ? null : <CheckboxInput label="Content inside database rows" value={rowContent} onChange={setRowContent} />}
        <CommentsOption scope={comments} onChange={setComments} />
      </div>
      {phase.k === "error" ? (
        <div className="dialog-report" role="alert">
          <p className="dialog-error">Import failed: {phase.message}</p>
          {phase.report ? <CopyReport report={phase.report} /> : null}
        </div>
      ) : null}
      <div className="dialog-actions">
        <button type="button" className="btn ghost" onClick={onBack}>Back</button>
        <button type="submit" className="btn primary" disabled={(!token.trim() && !saved) || wrongLinks}>{zip ? "Import with export" : targets.length ? `Import ${targets.length === 1 ? "1 link" : `${targets.length} links`}` : "Import everything shared"}</button>
      </div>
    </form>
  );
}

/** Diagnosebericht (ohne Token und Inhalte) in die Zwischenablage. */
export function CopyReport({ report }: { report: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="btn ghost" data-testid="notion-copy-report" onClick={() => {
      void copyText(report).then(setCopied);
    }}>{copied ? "Report copied" : "Copy report"}</button>
  );
}
