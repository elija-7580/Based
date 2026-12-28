// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bitwardens zweite Verschlüsselung (Konten ab 2026): COSE_Encrypt0 (RFC 9052) mit XAES-256-GCM, XChaCha20-Poly1305 oder
// AES-256-GCM. Nur Öffnen. Eigene Umsetzung nach den offenen Beschreibungen (c2sp.org/XAES-256-GCM,
// draft-irtf-cfrg-xchacha); die Kennzahlen stehen in https://github.com/bitwarden/sdk-internal (cose/mod.rs).
import { createCipheriv, createDecipheriv } from "node:crypto";

/** Ein Schlüssel dieser Art; `id` steht auch in allem, was mit ihm verschlüsselt ist. */
export interface CoseKey { alg: number; id: Buffer; key: Buffer }
const AES_GCM = 3, XCHACHA = -70000, XAES = -70010;
const ALG = 1, CONTENT_TYPE = 3, KEY_ID = 4, IV = 5, KEY_ALG = 3, KEY_BYTES = -1;
const COSE_KEY = 101;
/** Art und Zweck eines versiegelten Eintrags: „Data Envelope“, „Vault Item“. */
const OBJECT = -80002, CONTENT = -80001, DATA_ENVELOPE = 2, VAULT_ITEM = 1;

type Cbor = number | string | boolean | null | Buffer | Cbor[] | Map<Cbor, Cbor>;
/** So viel CBOR (RFC 8949), wie diese Daten brauchen: feste Längen, ganze Zahlen, Gleitkommazahlen. */
export function cbor(b: Buffer): Cbor {
  let at = 0;
  const take = (n: number) => { if (at + n > b.length) throw new Error("cbor: too short"); return b.subarray(at, at += n); };
  const read = (depth: number): Cbor => {
    if (depth > 32) throw new Error("cbor: too deep");
    const head = take(1)[0]!, major = head >> 5, small = head & 31;
    if (major === 7) {
      if (small === 20 || small === 21) return small === 21;
      if (small === 22 || small === 23) return null;
      if (small === 25) { take(2); return 0; }
      if (small === 26) return take(4).readFloatBE();
      if (small === 27) return take(8).readDoubleBE();
      throw new Error("cbor: unknown value");
    }
    const n = small < 24 ? small : small === 24 ? take(1)[0]! : small === 25 ? take(2).readUInt16BE() : small === 26 ? take(4).readUInt32BE() : small === 27 ? Number(take(8).readBigUInt64BE()) : NaN;
    if (!Number.isSafeInteger(n)) throw new Error("cbor: unsupported length");
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2) return Buffer.from(take(n));
    if (major === 3) return take(n).toString("utf8");
    if (major === 6) return read(depth + 1);
    if (n > b.length) throw new Error("cbor: too long");
    if (major === 4) return Array.from({ length: n }, () => read(depth + 1));
    return new Map(Array.from({ length: n }, (): [Cbor, Cbor] => [read(depth + 1), read(depth + 1)]));
  };
  const value = read(0);
  if (at !== b.length) throw new Error("cbor: too long");
  return value;
}
const map = (v: Cbor | undefined) => { if (!(v instanceof Map)) throw new Error("cose: expected a map"); return v; };
const bytes = (v: Cbor | undefined) => { if (!Buffer.isBuffer(v)) throw new Error("cose: expected bytes"); return v; };
const head = (n: number) => (major: number) => n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255]);
const unpad = (b: Buffer) => {
  const n = b.at(-1) ?? 0;
  if (!n || n > b.length) throw new Error("cose: bad padding");
  return b.subarray(0, b.length - n);
};

export function coseKey(raw: Buffer): CoseKey {
  const m = map(cbor(raw)), alg = m.get(KEY_ALG), key = bytes(m.get(KEY_BYTES));
  if (typeof alg !== "number" || ![AES_GCM, XCHACHA, XAES].includes(alg) || key.length !== 32) throw new Error("cose: unknown key");
  return { alg, id: bytes(m.get(2)), key };
}
/** Bitwarden füllt solche Schlüssel auf mehr als 64 Byte auf: daran sind sie von den alten zu unterscheiden. */
export const paddedCoseKey = (raw: Buffer) => coseKey(unpad(raw));

const aes = (key: Buffer, block: Buffer) => { const c = createCipheriv("aes-256-ecb", key, null).setAutoPadding(false); return Buffer.concat([c.update(block), c.final()]); };
/** XAES-256-GCM: aus Schlüssel und der ersten Hälfte der Nonce ein eigener Schlüssel für AES-256-GCM. */
export function xaesKey(key: Buffer, nonce: Buffer): Buffer {
  const l = aes(key, Buffer.alloc(16)), k1 = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) k1[i] = (l[i]! << 1 | (l[i + 1] ?? 0) >> 7) & 255;
  if (l[0]! & 128) k1[15]! ^= 0x87;
  return Buffer.concat([1, 2].map((n) => aes(key, Buffer.concat([Buffer.from([0, n, 0x58, 0]), nonce.subarray(0, 12)]).map((x, i) => x ^ k1[i]!) as Buffer)));
}
/** HChaCha20: aus Schlüssel und den ersten 16 Byte der Nonce der Schlüssel für ChaCha20-Poly1305. */
export function hchacha(key: Buffer, nonce: Buffer): Buffer {
  const s = new Uint32Array(16);
  s.set([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);
  for (let i = 0; i < 8; i++) s[4 + i] = key.readUInt32LE(i * 4);
  for (let i = 0; i < 4; i++) s[12 + i] = nonce.readUInt32LE(i * 4);
  const turn = (x: number, by: number) => (x << by | x >>> 32 - by) >>> 0;
  const quarter = (a: number, b: number, c: number, d: number) => {
    s[a]! += s[b]!; s[d] = turn(s[d]! ^ s[a]!, 16);
    s[c]! += s[d]!; s[b] = turn(s[b]! ^ s[c]!, 12);
    s[a]! += s[b]!; s[d] = turn(s[d]! ^ s[a]!, 8);
    s[c]! += s[d]!; s[b] = turn(s[b]! ^ s[c]!, 7);
  };
  for (let i = 0; i < 10; i++) {
    quarter(0, 4, 8, 12); quarter(1, 5, 9, 13); quarter(2, 6, 10, 14); quarter(3, 7, 11, 15);
    quarter(0, 5, 10, 15); quarter(1, 6, 11, 12); quarter(2, 7, 8, 13); quarter(3, 4, 9, 14);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) { out.writeUInt32LE(s[i]!, i * 4); out.writeUInt32LE(s[12 + i]!, 16 + i * 4); }
  return out;
}

export interface Opened { data: Buffer; /** Der Inhalt ist selbst ein Schlüssel dieser Art. */ isKey: boolean; header: Map<Cbor, Cbor> }
/** Öffnet und prüft; wirft, wenn etwas nicht passt. Aufgefülltes kommt ohne Füllung zurück. */
export function openCose(message: Buffer, key: CoseKey): Opened {
  const parts = cbor(message);
  if (!Array.isArray(parts) || parts.length !== 3) throw new Error("cose: expected COSE_Encrypt0");
  const protectedBytes = bytes(parts[0]), header = map(cbor(protectedBytes)), nonce = bytes(map(parts[1]).get(IV)), sealed = bytes(parts[2]);
  if (header.get(ALG) !== key.alg || !bytes(header.get(KEY_ID)).equals(key.id)) throw new Error("cose: another key");
  if (nonce.length !== (key.alg === AES_GCM ? 12 : 24) || sealed.length < 16) throw new Error("cose: bad message");
  // Enc_structure: ["Encrypt0", geschützter Kopf, h'']
  const aad = Buffer.concat([Buffer.from([0x83]), head(8)(3), Buffer.from("Encrypt0"), head(protectedBytes.length)(2), protectedBytes, Buffer.from([0x40])]);
  const d = key.alg === XCHACHA
    ? createDecipheriv("chacha20-poly1305", hchacha(key.key, nonce), Buffer.concat([Buffer.alloc(4), nonce.subarray(16)]), { authTagLength: 16 })
    : createDecipheriv("aes-256-gcm", key.alg === XAES ? xaesKey(key.key, nonce) : key.key, key.alg === XAES ? nonce.subarray(12) : nonce, { authTagLength: 16 });
  d.setAuthTag(sealed.subarray(-16));
  const text = sealed.subarray(0, -16);
  d.setAAD(aad, { plaintextLength: text.length });
  const data = Buffer.concat([d.update(text), d.final()]), type = header.get(CONTENT_TYPE);
  return { data: typeof type === "string" && type.endsWith("-padded") ? unpad(data) : data, isKey: type === COSE_KEY, header };
}
/** Ein Eintrag, dessen Felder zusammen versiegelt sind. */
export function openEnvelope(message: Buffer, key: CoseKey): unknown {
  const { data, header } = openCose(message, key);
  if (header.get(OBJECT) !== DATA_ENVELOPE || header.get(CONTENT) !== VAULT_ITEM) throw new Error("cose: not a vault item");
  const plain = (v: Cbor): unknown => v instanceof Map ? Object.fromEntries([...v].map(([k, x]) => [String(k), plain(x)])) : Array.isArray(v) ? v.map(plain) : v;
  return plain(cbor(data));
}
