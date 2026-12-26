// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { unpackImportPayload, type ImportPayload, type PackedImportPayload, type StreamedAsset } from "@based/core";

export interface ImportThreadInput { files: ({ path: string; data: Uint8Array } | { path: string; disk: string; size: number })[]; maxAssetBytes: number }
export type ImportThreadEvent =
  | { type: "prepared"; payload: PackedImportPayload }
  | { type: "file"; file: StreamedAsset }
  | { type: "drained"; unreadable: number }
  | { type: "error"; message: string };

export class ImportTimeout extends Error {}

/**
 * Wo der Code des Threads liegt: neben dem Bündel des Docker-Images (scripts/bundle.mjs) oder als Quelle, die tsx
 * übersetzt. `undefined` in der Server-Beilage der Mac-App: dort wird wie bisher ohne Thread vorbereitet.
 */
function threadCode(): { file: string; execArgv: string[] } | undefined {
  const at = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  if (existsSync(at("./import-worker.cjs"))) return { file: at("./import-worker.cjs"), execArgv: [] };
  if (!existsSync(at("./import-worker.ts"))) return undefined;
  try { return { file: at("./import-worker.ts"), execArgv: ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href] }; } catch { return undefined; }
}

export interface PreparedInThread {
  payload: ImportPayload;
  /** Anhänge der Reihe nach holen und ablegen; gibt zurück, wie viele sich nicht lesen ließen. */
  drain(save: (f: StreamedAsset) => Promise<void>): Promise<number>;
  close(): void;
}

/** Vorbereiten im Thread, höchstens `ms`. `undefined`: hier gibt es keinen. Danach immer `close()`. */
export async function prepareInThread(input: ImportThreadInput, ms: number): Promise<PreparedInThread | undefined> {
  const code = threadCode();
  if (!code) return undefined;
  const worker = new Worker(code.file, { execArgv: code.execArgv, workerData: input });
  const close = () => { void worker.terminate(); };
  let next: { resolve: (m: ImportThreadEvent) => void; reject: (e: Error) => void } | undefined;
  let ended: Error | undefined;
  const end = (e: Error) => { ended ??= e; next?.reject(ended); };
  worker.on("message", (m: ImportThreadEvent) => { if (m.type === "error") end(new Error(m.message)); else next?.resolve(m); });
  worker.on("error", end);
  worker.on("exit", () => end(new Error("The import stopped unexpectedly.")));
  const event = () => new Promise<ImportThreadEvent>((resolve, reject) => { if (ended) reject(ended); else next = { resolve, reject }; });
  const timer = setTimeout(() => end(new ImportTimeout()), ms);
  try {
    const first = await event();
    if (first.type !== "prepared") throw new Error("The import stopped unexpectedly.");
    return {
      payload: unpackImportPayload(first.payload), close,
      async drain(save) {
        // Vor jeder Bitte warten: die Antwort kann kommen, bevor das nächste `await` steht.
        let answer = event();
        worker.postMessage("drain");
        for (;;) {
          const m = await answer;
          if (m.type === "drained") return m.unreadable;
          if (m.type !== "file") throw new Error("The import stopped unexpectedly.");
          await save(m.file);
          answer = event();
          worker.postMessage("stored");
        }
      },
    };
  } catch (e) { close(); throw e; } finally { clearTimeout(timer); }
}
