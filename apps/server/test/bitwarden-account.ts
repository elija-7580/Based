// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Bitwarden-Konto von der anderen Seite: verschlüsselt, was apps/server/src/vault-bitwarden.ts öffnen soll. Eigene
// Umsetzung, damit nicht derselbe Fehler auf beiden Seiten steckt; gegen das echte Vaultwarden und die offizielle CLI
// geprüft (vaults-real.test.ts).
import { createCipheriv, createHash, createHmac, generateKeyPairSync, pbkdf2Sync, publicEncrypt, constants, randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const { argon2id } = createRequire(import.meta.url)("hash-wasm") as typeof import("hash-wasm");

export function sealed(text: string | Buffer, key: Buffer): string {
  const iv = randomBytes(16), c = createCipheriv("aes-256-cbc", key.subarray(0, 32), iv), data = Buffer.concat([c.update(text), c.final()]);
  return `2.${iv.toString("base64")}|${data.toString("base64")}|${createHmac("sha256", key.subarray(32)).update(Buffer.concat([iv, data])).digest("base64")}`;
}
export interface Kdf { kdf: 0 | 1; kdfIterations: number; kdfMemory?: number; kdfParallelism?: number }

export async function account(email: string, password: string, kdf: Kdf = { kdf: 0, kdfIterations: 600_000 }) {
  const master = kdf.kdf === 0 ? pbkdf2Sync(password, email, kdf.kdfIterations, 32, "sha256")
    : Buffer.from(await argon2id({ password, salt: createHash("sha256").update(email).digest(), iterations: kdf.kdfIterations, memorySize: kdf.kdfMemory! * 1024, parallelism: kdf.kdfParallelism!, hashLength: 32, outputType: "binary" }));
  // „Expand“ allein gibt es in Node nicht; ein Block reicht, und der ist ein HMAC (RFC 5869, 2.3).
  const block = (info: string) => createHmac("sha256", master).update(Buffer.concat([Buffer.from(info), Buffer.from([1])])).digest();
  const user = randomBytes(64), rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pub = rsa.publicKey.export({ type: "spki", format: "der" });
  return {
    email, kdf, user, hash: pbkdf2Sync(master, password, 1, 32, "sha256").toString("base64"),
    key: sealed(user, Buffer.concat([block("enc"), block("mac")])), publicKey: pub.toString("base64"),
    privateKey: sealed(rsa.privateKey.export({ type: "pkcs8", format: "der" }), user),
    share: (key: Buffer) => `4.${publicEncrypt({ key: rsa.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" }, key).toString("base64")}`,
  };
}
export type Account = Awaited<ReturnType<typeof account>>;
