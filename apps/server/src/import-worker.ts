// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Import vorbereiten (entpacken, HTML/Markdown lesen) in einem eigenen Thread, wie der Import-Worker der App
// (apps/web/src/worker/import.worker.ts): die Vorbereitung ist synchron und hielte sonst bis zu einer Minute alle
// Anfragen auf. Hier steht, was im Thread läuft; aufgerufen wird er aus import-thread.ts.
import { parentPort, workerData } from "node:worker_threads";
import { drainDeferred, packImportPayload, prepareFiles, StreamingAssetSink, type ImportFile, type StreamedAsset } from "@based/core";
import { onDisk } from "./import-files.js";
import type { ImportThreadEvent, ImportThreadInput } from "./import-thread.js";

const port = parentPort!, { files, maxAssetBytes } = workerData as ImportThreadInput;
const post = (m: ImportThreadEvent, transfer: ArrayBuffer[] = []) => port.postMessage(m, transfer);
const fail = (e: unknown) => post({ type: "error", message: e instanceof Error ? e.message : String(e) });

try {
  const small: StreamedAsset[] = [];
  const sink = new StreamingAssetSink((f) => { small.push(f); }, { lazy: true });
  const input = files.map((f): ImportFile => ("disk" in f ? { path: f.path, source: onDisk(f.disk, f.size) } : { path: f.path, data: f.data }));
  const packed = packImportPayload({ ...prepareFiles(input, { assets: sink, maxAssetBytes }), files: small });
  // Anhänge folgen erst auf Zuruf und einzeln: der nächste, wenn der vorige abgelegt ist.
  let stored: (() => void) | undefined;
  port.on("message", (m: "drain" | "stored") => {
    if (m === "stored") return stored?.();
    void drainDeferred(sink, (file) => new Promise<void>((resolve) => {
      stored = resolve;
      const data = file.data.slice();
      post({ type: "file", file: { ...file, data } }, [data.buffer]);
    }), { windowFiles: 1 }).then((unreadable) => post({ type: "drained", unreadable }), fail);
  });
  post({ type: "prepared", payload: packed.payload }, packed.transfer);
} catch (e) { fail(e); }
