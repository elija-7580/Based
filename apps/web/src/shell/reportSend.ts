// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-632: „Send to Based“ – das gespeicherte Bündel an basednotes.app schicken (POST /api/report, Vertrag und
// Einordnung der Antworten im Kern: packages/core/src/bugReport.ts). Was nicht ankommt, bleibt in der Warteschlange
// (reportStore.queue) und geht beim nächsten Start bzw. wenn das Netz zurück ist erneut raus.
// Mac-App: Tauri-HTTP-Plugin (Rust, ohne CORS; Recht für genau diese Adresse in capabilities/default.json),
// Browser: fetch (der Server erlaubt jeden Ursprung).
import { canSendReport, REPORT_URL, reportRequestBody, reportSendResult, type BugBundle, type ReportSendResult } from "@based/core";
import { isTauri } from "../desktop.js";
import { diagnosticsLog } from "./diagnostics.js";
import { reportsChanged, reportStore } from "./reportStore.js";

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

async function fetcher(): Promise<Fetcher> {
  if (isTauri()) {
    const http = await import("@tauri-apps/plugin-http");
    return (url, init) => http.fetch(url, init);
  }
  return (url, init) => fetch(url, init);
}

const pngBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
  r.onerror = () => reject(r.error ?? new Error("read failed"));
  r.readAsDataURL(blob);
});

/** Länger wartet ein Versuch nicht, Antwort eingeschlossen: Sonst hielte einer die ganze Warteschlange auf (Astra, E16-018). */
const SEND_MS = 60_000;

async function post(f: Fetcher, bundle: BugBundle, shot?: string): Promise<ReportSendResult> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), SEND_MS);
  const late = new Promise<never>((_, reject) => { limit.signal.addEventListener("abort", () => reject(new Error("no complete answer in time"))); });
  const answer = async () => {
    const res = await f(REPORT_URL, { method: "POST", headers: { "content-type": "application/json" }, body: reportRequestBody(bundle, shot), signal: limit.signal });
    return reportSendResult(res.status, await res.json().catch(() => undefined), bundle.id);
  };
  try {
    return await Promise.race([answer(), late]);
  } catch (e) {
    diagnosticsLog.add("warning", `report send failed: ${e instanceof Error ? e.message : String(e)}`);
    return reportSendResult(0, undefined, bundle.id);
  } finally { clearTimeout(timer); }
}

/** Ein Bündel senden; zu groß → ohne Bildschirmfoto noch einmal. */
export async function sendBundle(bundle: BugBundle, screenshot?: Blob, f?: Fetcher): Promise<ReportSendResult> {
  if (!canSendReport(bundle)) return { kind: "rejected", status: 400 };
  const go = f ?? (await fetcher());
  const shot = screenshot && bundle.screenshot ? await pngBase64(screenshot).catch(() => undefined) : undefined;
  let result = await post(go, bundle, shot);
  if (result.kind === "too-large" && shot) {
    const { screenshot: _dropped, ...rest } = bundle;
    result = await post(go, rest);
  }
  return result;
}

/** `kept`: ging nicht und ließ sich auch nicht vormerken; er liegt nur hier (Astra, E16-006). */
export type SendOutcome = ReportSendResult | { kind: "kept"; reason: string };

const sending = new Map<string, Promise<SendOutcome>>();
/**
 * Den gespeicherten Bericht `id` senden. Er steht in der Warteschlange, bevor der erste Versuch beginnt, und verlässt
 * sie, wenn er ankommt oder der Server ihn ablehnt. Gibt das Ergebnis zurück.
 */
export function sendSaved(id: string): Promise<SendOutcome> {
  const running = sending.get(id);
  if (running) return running;
  const job = sendQueued(id).finally(() => { sending.delete(id); });
  sending.set(id, job);
  return job;
}
async function sendQueued(id: string): Promise<SendOutcome> {
  const store = await reportStore();
  const saved = await store.load(id);
  if (!saved) return { kind: "rejected", status: 404 };
  /** Steht er danach in der Warteschlange (`on`)? Ging das Schreiben nicht, kann er seit dem Sichern schon darin stehen. */
  const mark = (on: boolean) => store.queue(id, on).then(() => true, async (e: unknown) => {
    diagnosticsLog.add("warning", `report outbox: ${e instanceof Error ? e.message : String(e)}`);
    return on && (await store.queued().catch((): string[] => [])).includes(id);
  });
  const waits = await mark(true);
  const sent = await sendBundle(saved.bundle, saved.screenshot);
  const result: SendOutcome = sent.kind === "later" && !waits && !(await mark(true)) ? { kind: "kept", reason: sent.reason } : sent;
  if (result.kind === "later") retryLater(result.reason);
  else if (result.kind !== "kept") await mark(false);
  diagnosticsLog.add(result.kind === "sent" ? "info" : "warning", `problem report ${id}: ${result.kind === "sent" ? `sent${result.duplicate ? " (already there)" : ""}` : result.kind === "later" ? `queued (${result.reason})` : result.kind}`);
  reportsChanged();
  return result;
}

let flushing: Promise<void> | undefined;
let installed: Window | undefined;
let scheduled: number | undefined;
let failures = 0;

// A server outage may end without an "online" event. WebKit can keep the document alive when
// navigating from a hash route to the home page. Do not rely on a fresh startup to drain the queue.
function schedule(delayMs: number) {
  if (!installed) return;
  if (scheduled !== undefined) installed.clearTimeout(scheduled);
  scheduled = installed.setTimeout(() => {
    scheduled = undefined;
    void flushReportOutbox();
  }, delayMs);
}

function retryLater(reason: string) {
  const delay = Math.min(300_000, 5_000 * 2 ** Math.min(failures++, 6));
  schedule(reason === "rate limited" ? Math.max(60_000, delay) : delay);
}

/** Warteschlange abarbeiten (Start, wieder online). Hält bei „später“ an, damit das Ratenlimit nicht leerläuft. */
export function flushReportOutbox(): Promise<void> {
  flushing ??= (async () => {
    try {
      const ids = await (await reportStore()).queued();
      let unread = false;
      for (const id of ids) {
        // Ein Bericht, der sich nicht lesen lässt, hält die anderen nicht auf (Astra, E16-019). Ist er kaputt, hilft auch
        // kein neuer Versuch.
        const r = await sendSaved(id).catch((e: unknown) => {
          if (!(e instanceof SyntaxError)) unread = true;
          diagnosticsLog.add("warning", `problem report ${id} can't be read: ${e instanceof Error ? e.message : String(e)}`);
          return undefined;
        });
        if (r?.kind === "later") return;
      }
      if (unread) retryLater("storage"); else failures = 0;
    } catch (e) {
      retryLater("storage");
      diagnosticsLog.add("warning", `report outbox: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      flushing = undefined;
    }
  })();
  return flushing;
}

/** Einmal beim Start: Warteschlange nach dem Laden senden und erneut, sobald das Netz zurück ist. */
export function installReportOutbox(win: Window = globalThis as unknown as Window, delayMs = 4000) {
  if (installed) return;
  installed = win;
  schedule(delayMs);
  win.addEventListener("online", () => void flushReportOutbox());
}
