// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { deviceNode, secretVault } from "../shell/storage.js";
import { isGuest } from "../shell/guest.js";
import type { Artifact } from "./artifacts.js";

export const STATE_LIMIT = 65536;
export type Snapshot = { controls: Record<string, string | boolean>; value?: unknown };

export async function artifactKey(scope: string, item: Artifact) {
  if (!scope || isGuest() || !globalThis.crypto?.subtle) return;
  const id = JSON.stringify([deviceNode.get(), scope, item.format, item.source]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
  return "artifact:v1:" + Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

// Preserve write order across frame restarts. Never store a connection, tool arguments or a live result.
const pending = new Map<string, Promise<void>>();
export function writeArtifact(key: string, value: string | undefined) {
  const write = (pending.get(key) ?? Promise.resolve()).catch(() => undefined)
    .then(() => secretVault().setSecret(key, value));
  pending.set(key, write);
  const done = () => { if (pending.get(key) === write) pending.delete(key); };
  void write.then(done, done);
  return write;
}

export async function readArtifact(key: string) {
  await pending.get(key);
  return secretVault().getSecret(key);
}

export function snapshot(text: unknown): Snapshot | undefined {
  if (typeof text !== "string" || text.length > STATE_LIMIT) return;
  try {
    const data = JSON.parse(text);
    if (data?.controls && typeof data.controls === "object" && !Array.isArray(data.controls)) return data;
  } catch { /* Only valid JSON can be restored. */ }
}

/** Encode twice: the result is data for JSON.parse, never a JS object literal or HTML markup. */
export function scriptData(value: unknown) {
  return "JSON.parse(" + JSON.stringify(JSON.stringify(value)).replaceAll("<", "\\u003c") + ")";
}

export function previewInputs(result?: string, state?: Snapshot, ticket?: string) {
  let data: unknown = result;
  if (result !== undefined) {
    try { data = JSON.parse(result); } catch { /* Plain text is also a valid MCP result. */ }
    return "<script>window.basedData=" + scriptData(data) + ";</script>";
  }
  if (!state || !ticket) return "";
  // App code may explicitly save JSON. Standard named controls are also restored
  // for simpler generated forms. Controls sharing a name are numbered; the first keeps the plain key. Never automatically capture login or file fields.
  return `<script>(() => {
    const saved = ${scriptData(state)}, ticket = ${scriptData(ticket)};
    const fields = () => Array.from(document.querySelectorAll('input,textarea,select')).filter(el =>
      (el.id || el.name) && !el.disabled && !el.multiple && !el.autocomplete &&
      /^(text|number|checkbox|radio|range|date|time|color|textarea|select-one)$/.test(el.type) &&
      !/password|secret|token|credit|card|cvc|cc-|api.key|pin|otp/i.test(el.id+" "+el.name));
    const key = el => JSON.stringify([el.type,el.id,el.name,el.type==="radio" || el.type==="checkbox" ? el.value : ""]);
    const keyed = () => { const seen = Object.create(null); return fields().map(el => { const k = key(el), n = seen[k] = (seen[k] || 0) + 1; return [n > 1 ? k + "#" + n : k, el]; }); };
    let timer = 0, last = 0;
    // What the person types goes out at once: the page may be closed with the next click. Saves of the app itself, which
    // can come with every frame, are spaced out.
    const send = wait => {
      if (timer && wait) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = 0;
        last = Date.now();
        const controls = Object.create(null);
        for (const [k, el] of keyed()) controls[k] = /^(checkbox|radio)$/.test(el.type) ? el.checked : el.value;
        let raw;
        try { raw = JSON.stringify({controls,value:window.basedState}); } catch {}
        parent.postMessage({ticket,raw:raw && raw.length<=${STATE_LIMIT} ? raw : null}, "*");
      }, wait);
    };
    const typed = () => send(0);
    window.basedState = saved.value;
    window.saveBasedState = value => { window.basedState = value; send(Math.max(0, 80 - (Date.now() - last))); };
    addEventListener("DOMContentLoaded", () => {
      for (const [k, el] of keyed()) {
        const value = saved.controls[k];
        if (typeof value === "boolean") el.checked = value;
        else if (typeof value === "string") el.value = value;
        else continue;
        el.dispatchEvent(new Event("input",{bubbles:true}));
        el.dispatchEvent(new Event("change",{bubbles:true}));
      }
      document.addEventListener("input",typed,true);
      document.addEventListener("change",typed,true);
    },{once:true});
  })()</script>`;
}
