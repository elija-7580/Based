// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Der Importer liegt im Kern (packages/core/src/interop/prepare-files.ts), damit die App, der Server und die
// Werkzeuge der Agenten denselben Weg gehen. Diese Datei hält die bisherigen Importpfade der App.
import type { ByteSource } from "@based/core";

export {
  DRAIN_WINDOW_BYTES, DRAIN_WINDOW_FILES, drainDeferred, prepareFiles, StreamingAssetSink,
  isPackedImportPayload, packImportPayload, unpackImportPayload,
  type ImportFile, type ImportPayload, type PackedImportPayload, type PreparedArchive, type PrepareOptions, type StreamedAsset,
} from "@based/core";

/** BSD-254: Bereiche einer gewählten Datei synchron lesen (FileReaderSync gibt es in Dedicated Workern). */
export function blobSource(blob: Blob): ByteSource {
  const reader = new FileReaderSync();
  return {
    size: blob.size,
    read: (offset, length) => {
      if (offset < 0 || offset + length > blob.size) throw new RangeError("read past end");
      return new Uint8Array(reader.readAsArrayBuffer(blob.slice(offset, offset + length)));
    },
  };
}
