// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Signiert wie `tauri signer sign` (Format von minisign), nur mit Node: So läuft neben dem Schlüssel kein Code aus einem
// Paket. Format: https://jedisct1.github.io/minisign/#secret-key-format, Schlüssel geschützt mit scrypt.
// Ein falscher Schlüssel oder ein falsches Passwort fällt sofort auf: Der öffentliche Teil passt dann nicht.
import { createHash, createPrivateKey, createPublicKey, scryptSync, sign } from "node:crypto";

const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
const SALT_AT = 6, LIMITS_AT = 38, SECRET_AT = 54, SECRET_BYTES = 104, KEY_BYTES = SECRET_AT + SECRET_BYTES;
const R = 8;

/** Parameter aus den beiden Grenzen, wie pickparams in libsodium. */
function scryptParams(opslimit, memlimit) {
  const ops = Math.max(32768, opslimit);
  const small = ops < memlimit / 32;
  const limit = small ? ops / (R * 4) : memlimit / (R * 128);
  let log = 1;
  while (log < 63 && 2 ** log <= limit / 2) log += 1;
  const N = 2 ** log;
  return { N, r: R, p: small ? 1 : Math.floor(Math.min(ops / 4 / N, 0x3fffffff) / R) };
}

function openKey(secretKey, password) {
  const raw = Buffer.from(Buffer.from(secretKey.trim(), "base64").toString("utf8").split("\n")[1] ?? "", "base64");
  if (raw.length !== KEY_BYTES || raw.toString("latin1", 0, 2) !== "Ed") throw new Error("signing key is not a minisign secret key");
  const kdf = raw.toString("latin1", 2, 4);
  let secret = raw.subarray(SECRET_AT);
  if (kdf === "Sc") {
    const params = scryptParams(Number(raw.readBigUInt64LE(LIMITS_AT)), Number(raw.readBigUInt64LE(LIMITS_AT + 8)));
    const mask = scryptSync(password, raw.subarray(SALT_AT, LIMITS_AT), SECRET_BYTES, { ...params, maxmem: 2 ** 31 });
    secret = Buffer.from(secret.map((b, i) => b ^ mask[i]));
  } else if (kdf !== "\0\0") throw new Error("signing key uses an unknown key derivation");
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, secret.subarray(8, 40)]), format: "der", type: "pkcs8" });
  const open = createPublicKey(key).export({ type: "spki", format: "der" }).subarray(-32);
  if (!open.equals(secret.subarray(40, 72))) throw new Error("signing key or password is wrong");
  return { id: secret.subarray(0, 8), key };
}

/** Inhalt der `.sig`-Datei, wie sie `tauri signer sign` schreibt. */
export function signMinisign(data, secretKey, { password = "", comment }) {
  const { id, key } = openKey(secretKey, password);
  const body = sign(null, createHash("blake2b512").update(data).digest(), key);
  const second = sign(null, Buffer.concat([body, Buffer.from(comment)]), key);
  return Buffer.from([
    "untrusted comment: signature from tauri secret key", Buffer.concat([Buffer.from("ED"), id, body]).toString("base64"),
    `trusted comment: ${comment}`, second.toString("base64"), "",
  ].join("\n")).toString("base64");
}
