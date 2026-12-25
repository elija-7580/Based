// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// scrypt rechnet echt und mit den Kosten des Servers, aber dieselbe Rechnung (Passwort, Salt, Kosten) je Testdatei nur
// einmal. Diese Tests melden sich dutzendfach mit demselben Passwort an; ohne das ging fast ihre ganze Zeit dafür
// drauf. Falsche Passwörter und neue Salts rechnen wie immer. Einbinden:
//   vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));
type Crypto = typeof import("node:crypto");

export function scryptOnce(crypto: Crypto): Crypto {
  const known = new Map<string, Buffer>();
  const scryptSync = (password: string, salt: Buffer, length: number, options: import("node:crypto").ScryptOptions): Buffer => {
    const key = JSON.stringify([password, salt.toString("hex"), length, options]);
    let hash = known.get(key);
    if (!hash) known.set(key, hash = crypto.scryptSync(password, salt, length, options));
    return Buffer.from(hash);
  };
  return { ...crypto, scryptSync: scryptSync as Crypto["scryptSync"] };
}
