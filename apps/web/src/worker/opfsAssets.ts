/// <reference lib="webworker" />
// BSD-78: Blob-Speicher für Dateien im OPFS (Ordner `assets/`, Dateiname = SHA-256). Läuft im Store-Worker.
// Schreiben über `createSyncAccessHandle` (Safari kennt im Worker nur das), sonst `createWritable`.
import { isAssetHash, sha256Hex, type AssetBlobStore } from "@based/sync";

type SyncHandle = { write(data: Uint8Array, opts?: { at: number }): number; truncate(size: number): void; flush(): void; close(): void };
type FileHandle = FileSystemFileHandle & { createSyncAccessHandle?: () => Promise<SyncHandle> };

export async function openOpfsAssets(dirName = "assets"): Promise<AssetBlobStore> {
  const open = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(dirName, { create: true });
  let dir = await open();
  const handle = async (hash: string, create = false): Promise<FileHandle | undefined> => {
    if (!isAssetHash(hash)) return undefined;
    try {
      return (await dir.getFileHandle(hash, { create })) as FileHandle;
    } catch {
      return undefined;
    }
  };
  // Interrupted synchronous writes leave an incomplete file at a valid hash. Treat it as missing so
  // AssetSync downloads the checked copy or accepts a fresh upload of the original file.
  const verified = new Map<string, string>();
  const fingerprint = (file: File) => file.size + ":" + file.lastModified;
  const read = async (hash: string, file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (await sha256Hex(bytes) !== hash) {
      verified.delete(hash);
      return undefined;
    }
    verified.set(hash, fingerprint(file));
    return bytes;
  };
  return {
    async has(hash) {
      const file = await (await handle(hash))?.getFile();
      if (!file) return false;
      return verified.get(hash) === fingerprint(file) || !!await read(hash, file);
    },
    async get(hash) {
      const file = await (await handle(hash))?.getFile();
      return file ? read(hash, file) : undefined;
    },
    async put(hash, bytes) {
      if (!isAssetHash(hash) || await sha256Hex(bytes) !== hash) throw new Error("Asset checksum mismatch");
      verified.delete(hash);
      let h = await handle(hash, true);
      if (!h) {
        // Auf einer vollen Platte löscht der Browser mitunter den ganzen Ordner: neu anlegen.
        dir = await open();
        h = await handle(hash, true);
      }
      if (!h) throw new Error("The file could not be stored on this device");
      if (h.createSyncAccessHandle) {
        const access = await h.createSyncAccessHandle();
        try {
          access.truncate(0);
          for (let at = 0; at < bytes.length;) {
            const written = access.write(bytes.subarray(at), { at });
            if (written <= 0 || written > bytes.length - at) throw new Error("Incomplete asset write");
            at += written;
          }
          access.flush();
          access.close();
        } catch (error) {
          // A partial file is useless and would hold the last free space on a full disk.
          try { access.truncate(0); } catch { /* removed below */ }
          access.close();
          await dir.removeEntry(hash).catch(() => undefined);
          throw error;
        }
      } else {
        const w = await h.createWritable();
        try {
          await w.write(bytes as Uint8Array<ArrayBuffer>);
          await w.close();
        } catch (error) {
          await w.abort().catch(() => undefined);
          throw error;
        }
      }
    },
    async delete(hash) {
      if (!isAssetHash(hash)) return;
      verified.delete(hash);
      await dir.removeEntry(hash).catch(() => undefined);
    },
    async list() {
      const out: string[] = [];
      for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) if (isAssetHash(name)) out.push(name);
      return out;
    },
  };
}
