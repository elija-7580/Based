// BSD-319: Ablauf „Problem melden“ ohne React – einfrieren, Bildschirmfoto, Dialog auf, speichern. Auslöser: ⌘⇧B,
// ⌘K → „Report a problem“, Menü Hilfe (Mac-App), Settings → Diagnostics.
import type { BugBundle } from "@based/core";
import { captureScreenshot, freezeReport, makeBundle, type FrozenReport } from "./bugReport.js";
import { diagnosticsLog } from "./diagnostics.js";
import { reportsChanged, reportStore, type SavedReport } from "./reportStore.js";
import { sendSaved, type SendOutcome } from "./reportSend.js";

export interface ReportDraft {
  frozen: FrozenReport;
  screenshot?: Blob;
}

/** BSD-632: „Send to Based“ – läuft noch, oder wie es ausging (fehlt: nur gespeichert). */
export type SendState = { kind: "sending" } | SendOutcome;

type State =
  | { phase: "idle" } | { phase: "capturing" } | { phase: "open"; draft: ReportDraft }
  | { phase: "saved"; draft: ReportDraft; saved: SavedReport; bundle: BugBundle; send?: SendState };

let state: State = { phase: "idle" };
const listeners = new Set<() => void>();
const set = (s: State) => {
  state = s;
  // Sofortige Rückmeldung für jeden Auslöser (⇧⌘B, ⌘K, Menü, Settings): Wurzel kennt die Phase, CSS zeigt den Warte-Cursor.
  if (typeof document !== "undefined") document.documentElement.dataset.report = s.phase;
  for (const l of listeners) l();
};

export const reportUI = {
  subscribe: (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); },
  get: (): State => state,
};

/** Länger wartet der Dialog nicht auf das Bildschirmfoto (danach ohne Foto, damit der Dialog nicht darin landet). */
const SHOT_TIMEOUT_MS = 5000;

/** Zustand jetzt einfrieren, Foto machen, dann den Dialog zeigen. */
export async function startReport() {
  if (state.phase !== "idle") return;
  const frozen = freezeReport();
  set({ phase: "capturing" });
  let timedOut = false;
  const shot = await Promise.race([
    captureScreenshot(),
    new Promise<undefined>((r) => setTimeout(() => { timedOut = true; r(undefined); }, SHOT_TIMEOUT_MS)),
  ]);
  if (timedOut) diagnosticsLog.add("warning", "report screenshot took too long — saved without it");
  set({ phase: "open", draft: { frozen, ...(shot ? { screenshot: shot } : {}) } });
}

export async function saveReport(note: string, opts: { realText: boolean; screenshot: boolean }, send = false): Promise<SavedReport> {
  if (state.phase !== "open") throw new Error("No report open");
  const draft = state.draft;
  const withShot = opts.screenshot && !!draft.screenshot;
  const bundle = makeBundle(draft.frozen, note, { realText: opts.realText, screenshot: withShot });
  const saved = await (await reportStore()).save(bundle, withShot ? draft.screenshot : undefined, send);
  diagnosticsLog.add("info", `problem report saved (${bundle.recording.events.length} events, ${bundle.layout.issues.length} layout issues)`);
  reportsChanged();
  // Geschlossen oder schon beim nächsten Bericht: Dieser liegt in der Liste, der Dialog gehört dem anderen (Astra, E16-013).
  if (state.phase === "open" && state.draft === draft) set({ phase: "saved", draft, saved, bundle });
  return saved;
}

/**
 * BSD-632: Ein Klick – lokal speichern (wie „Save report“) und an Based senden. Der Dialog zeigt sofort „Sending…“,
 * dann „Sent“ oder „will send later“ (Warteschlange). Das Senden scheitert nie laut: der Bericht liegt ja lokal.
 */
export async function sendReport(note: string, opts: { realText: boolean; screenshot: boolean }): Promise<SendState> {
  return sendNow((await saveReport(note, opts, true)).id);
}

/** Den gespeicherten Bericht senden und im Dialog zeigen, wie es ausging, solange er ihn zeigt. */
export async function sendNow(id: string): Promise<SendState> {
  const show = (send: SendState) => { if (state.phase === "saved" && state.saved.id === id) set({ ...state, send }); };
  show({ kind: "sending" });
  const result = await sendSaved(id).catch((e: unknown): SendState => ({ kind: "kept", reason: e instanceof Error ? e.message : String(e) }));
  show(result);
  return result;
}

export function closeReport() {
  set({ phase: "idle" });
}
