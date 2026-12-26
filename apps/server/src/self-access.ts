// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zugang der Agenten-Sitzungen dieses Servers zu seinem eigenen /mcp. Der Header der Verbindung ist für die CLI und
// damit für das Modell lesbar; wer den Auftrag schreibt, kann ihn sich ausgeben lassen. Deshalb steht dort nie das
// Haupt-Token, sondern ein eigenes (`bds_…`): es gilt nur für POST /mcp mit genau den Parametern dieser Sitzung (Lauf,
// Verbindungen), nur vom Server selbst aus, nur solange die Sitzung lebt und nie über einen Neustart hinaus.
import { createHmac, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { CodingSessions } from "@based/brain";
import { requestURL, tokenEquals } from "./router.js";

/** Eine beendete oder gescheiterte Sitzung hat keinen Zugang mehr. */
export function liveSession(coding: CodingSessions | undefined, id: string): boolean {
  const s = coding?.get(id);
  return s !== undefined && s.state !== "closed" && s.state !== "failed";
}

export class SelfAccess {
  private readonly secret = randomBytes(32);
  /** `live`: läuft die Sitzung mit dieser Kennung noch? */
  constructor(private readonly live: (session: string) => boolean) {}

  /** Token für genau diese Adresse (`chatMcpAddress`). */
  token(address: string): string {
    return this.sign(new URL(address).search);
  }

  accepts(token: string, req: Pick<IncomingMessage, "url" | "headers" | "socket">): boolean {
    const url = requestURL(req);
    if (!url) return false;
    const { search, searchParams } = url;
    const session = searchParams.get("session");
    return tokenEquals(token, this.sign(search)) && fromThisMachine(req) && session !== null && this.live(session);
  }

  private sign(search: string): string {
    return "bds_" + createHmac("sha256", this.secret).update(search).digest("base64url");
  }
}

/** Dieselbe Maschine: Loopback oder die eigene Adresse (`--host`), und kein Proxy davor. */
function fromThisMachine(req: Pick<IncomingMessage, "headers" | "socket">): boolean {
  const at = (a: string | undefined) => (a ?? "").replace(/^::ffff:/i, "");
  const peer = at(req.socket?.remoteAddress);
  if (!peer || req.headers["x-forwarded-for"] || req.headers["forwarded"] || req.headers["x-real-ip"]) return false;
  return peer === "::1" || /^127\./.test(peer) || peer === at(req.socket?.localAddress);
}
