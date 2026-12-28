// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

declare module "hash-wasm/dist/argon2.umd.min.js" {
  const lib: { argon2id(o: { password: string; salt: Uint8Array; iterations: number; memorySize: number; parallelism: number; hashLength: number; outputType: "binary" }): Promise<Uint8Array> };
  export default lib;
}
