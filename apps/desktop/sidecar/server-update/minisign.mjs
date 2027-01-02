// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Signaturen von `tauri signer sign` prüfen (Format von minisign): Ed25519 über BLAKE2b-512, dazu eine zweite Signatur
// über den Kommentar. Derselbe Schlüssel wie beim Updater der App.
import { createHash, createPublicKey, verify } from "node:crypto";

const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");
const COMMENT = "trusted comment: ";
const lines = (base64) => Buffer.from(base64, "base64").toString("utf8").split("\n");

/** Unlesbares ist ungültig, nie ein Fehler nach außen. */
export function verifyMinisign(data, signature, publicKey) {
  try {
    const key = Buffer.from(lines(publicKey)[1], "base64");
    const [, packed, comment, second] = lines(signature);
    const sig = Buffer.from(packed, "base64");
    if (key.length !== 42 || key.toString("latin1", 0, 2) !== "Ed") return false;
    if (sig.length !== 74 || sig.toString("latin1", 0, 2) !== "ED" || !sig.subarray(2, 10).equals(key.subarray(2, 10))) return false;
    if (!comment.startsWith(COMMENT)) return false;
    const ed25519 = createPublicKey({ key: Buffer.concat([SPKI_ED25519, key.subarray(10)]), format: "der", type: "spki" });
    const body = sig.subarray(10);
    return verify(null, createHash("blake2b512").update(data).digest(), ed25519, body)
      && verify(null, Buffer.concat([body, Buffer.from(comment.slice(COMMENT.length))]), ed25519, Buffer.from(second, "base64"));
  } catch {
    return false;
  }
}
