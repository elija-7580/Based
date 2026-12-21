// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Runs only in the private WebKit content world of two empty, native-controlled documents.
// Never evaluate data as code or load either document's normal application scripts.
(() => {
  "use strict";
  const marker = "based.ios-transfer.v1";
  const device = "based.device";
  const pool = ".based-sahpool";
  const opaque = ".opaque";
  const source = [];
  const fail = () => { throw new Error("Incomplete workspace transfer"); };
  const size = 384 * 1024;

  async function scan() {
    // A custom WebKit scheme may expose localStorage but no secure-context OPFS.
    const node = localStorage.getItem(device);
    if (!node) return "";
    if (!/^"[0-9a-f]{8}"$/i.test(node)) fail();
    const root = await navigator.storage.getDirectory();
    const databases = await (await root.getDirectoryHandle(pool)).getDirectoryHandle(opaque);
    let found = false;
    for await (const [name, entry] of databases) {
      if (entry.kind !== "file" || !/^[0-9a-z]+$/.test(name)) fail();
      const file = await entry.getFile();
      const header = await file.slice(0, 512).text();
      if (/^\/?based\.sqlite\0/.test(header) && (await file.slice(4096, 4112).text()) === "SQLite format 3\0") {
        found = true;
      }
      source.push({ path: [pool, opaque, name], file });
    }
    if (!found) fail();
    for await (const [key, folder] of root) {
      if (key !== "assets") continue;
      for await (const [name, entry] of folder) {
        if (entry.kind !== "file" || !/^[0-9a-f]{64}$/i.test(name)) fail();
        source.push({ path: ["assets", name], file: await entry.getFile() });
      }
    }
    source.sort((a, b) => a.path.join("/").localeCompare(b.path.join("/"), "en"));
    const mode = localStorage.getItem("based.propertyRecords");
    return JSON.stringify({ node, mode, files: source.map(({path, file}) => ({path, bytes: file.size})) });
  }

  let position = 0, offset = 0;
  async function read() {
    if (position === source.length) return null;
    const file = source[position].file;
    const data = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
    if (!data.length && offset !== file.size) fail();
    let raw = "";
    for (let i = 0; i < data.length; i += 16384) raw += String.fromCharCode(...data.subarray(i, i + 16384));
    offset += data.length;
    if (offset === file.size) { ++position; offset = 0; }
    return btoa(raw);
  }

  // Safari supports createSyncAccessHandle in a dedicated worker. Existing bytes are
  // always compared. Only the missing suffix of an interrupted copy can be appended.
  async function append(part) {
    const data = Uint8Array.from(atob(part.data), c => c.charCodeAt(0));
    const path = [...part.path], name = path.pop();
    let dir = await navigator.storage.getDirectory();
    for (const folder of path) dir = await dir.getDirectoryHandle(folder, {create: true});
    const file = await dir.getFileHandle(name, {create: true});
    const io = await file.createSyncAccessHandle();
    try {
      const end = io.getSize();
      if (part.at > end || end > part.bytes) return false;
      const same = Math.min(data.length, end - part.at);
      // A previous write may have stopped inside this block. Compare the
      // existing prefix before appending anything, then read back the suffix.
      const matches = (expected, at) => {
        const check = new Uint8Array(expected.length);
        return io.read(check, {at}) === expected.length && expected.every((byte, i) => byte === check[i]);
      };
      if (same && !matches(data.subarray(0, same), part.at)) return false;
      if (same === data.length) return true;
      const suffix = data.subarray(same);
      if (io.write(suffix, {at: end}) !== suffix.length) return false;
      io.flush();
      return matches(suffix, end);
    } finally { io.close(); }
  }

  let manifest, writer;
  async function begin(text) {
    const root = await navigator.storage.getDirectory();
    const pending = localStorage.getItem(marker);
    if (localStorage.getItem(device)) return false;
    if (pending && pending !== text) fail();
    if (!pending) {
      for await (const [key] of root) if (key !== "based-diagnostics") return false;
    }
    manifest = JSON.parse(text);
    if (!/^"[0-9a-f]{8}"$/i.test(manifest.node) || !manifest.files.length) fail();
    for (const {path, bytes} of manifest.files) {
      const valid = (path.length === 3 && path[0] === pool && path[1] === opaque && /^[0-9a-z]+$/.test(path[2]))
        || (path.length === 2 && path[0] === "assets" && /^[0-9a-f]{64}$/i.test(path[1]));
      if (!valid || !Number.isSafeInteger(bytes) || bytes < 0) fail();
    }
    const js = "onmessage = event => (" + append.toString()
      + ")(event.data).then(result => postMessage(result), () => postMessage(false));";
    const url = URL.createObjectURL(new Blob([js], {type: "text/javascript"}));
    try { writer = new globalThis.Worker(url); } finally { URL.revokeObjectURL(url); }
    localStorage.setItem(marker, text);
    return true;
  }

  async function write(data) {
    const item = manifest.files[position];
    const length = atob(data).length;
    if (!item || length > size || offset + length > item.bytes || (!length && item.bytes)) fail();
    const ok = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 30000);
      writer.onmessage = e => { clearTimeout(timer); resolve(e.data === true); };
      writer.onerror = () => { clearTimeout(timer); resolve(false); };
      writer.postMessage({...item, at: offset, data});
    });
    if (!ok) fail();
    offset += length;
    if (offset === item.bytes) { ++position; offset = 0; }
    return position;
  }

  function finish() {
    if (position !== manifest.files.length || offset !== 0 || localStorage.getItem(device)) fail();
    writer.terminate();
    if (["true", "false"].includes(manifest.mode)) localStorage.setItem("based.propertyRecords", manifest.mode);
    localStorage.setItem(device, manifest.node);
    localStorage.removeItem(marker);
    return true;
  }
  globalThis.basedMove = { scan, read, begin, write, finish,
    state: () => localStorage.getItem(device) ? "existing" : localStorage.getItem(marker) ? "pending" : "new" };
})();
