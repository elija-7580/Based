// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der echte based-server mit einer Uhr, die der Test vorstellen darf, und Codes wie aus einer Authenticator-App. Jeder
// Code gilt einmal: statt bis zu 30 Sekunden auf den nächsten zu warten, geht die Uhr des Servers zum nächsten Zeitschritt.
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";

const STEP_MS = 30_000;

export class ServerClock {
  readonly server: ChildProcess;
  private ahead = 0;
  private last = "";

  /** `args`: Optionen von src/main.ts. */
  constructor(args: string[], env: Record<string, string | undefined>) {
    this.server = spawn(process.execPath, ["--import", "tsx", "--import", "./test/server-clock.ts", "src/main.ts", ...args], {
      cwd: fileURLToPath(new URL("../../server", import.meta.url)), env, stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
  }

  private now() { return Date.now() + this.ahead; }

  /** Uhr des Servers auf den Anfang des nächsten Zeitschritts stellen. */
  private nextStep() { return this.advance(STEP_MS - (this.now() % STEP_MS)); }

  /** Zeit vergehen lassen, zum Beispiel eine Frist. */
  async advance(advanceMs: number) {
    await new Promise<void>((done, fail) => {
      this.server.once("message", () => done());
      this.server.send({ advanceMs }, (e) => { if (e) fail(e); });
    });
    this.ahead += advanceMs;
  }

  /** Ein Code, der noch nicht verbraucht ist. */
  async appCode(secret: string): Promise<string> {
    const key = Buffer.from([...secret.replace(/\s/g, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("").match(/.{8}/g)!.map((b) => parseInt(b, 2)));
    for (;;) {
      const counter = Buffer.alloc(8);
      counter.writeBigUInt64BE(BigInt(Math.floor(this.now() / STEP_MS)));
      const mac = createHmac("sha1", key).update(counter).digest();
      const code = String((mac.readUInt32BE(mac.at(-1)! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
      if (code !== this.last) return (this.last = code);
      await this.nextStep();
    }
  }
}
