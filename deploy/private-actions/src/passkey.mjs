// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { z } from "zod";
import { check, token, digest } from "./state.mjs";

const intent = z.discriminatedUnion("purpose", [
  z.object({ purpose: z.literal("register") }).strict(),
  z.object({ purpose: z.literal("login") }).strict(),
  z.object({ purpose: z.literal("approve"), binding: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
]);

export function passkeys(origin, state, now = Date.now) {
  const rpID = new URL(origin).hostname;
  const challenges = new Map();
  async function begin(input, authorization) {
    const msg = intent.parse(input);
    const purpose = msg.purpose;
    const hash = purpose === "register" ? digest((authorization ?? "").replace(/^Bearer /,"")) : undefined;
    if (hash) check(state.canPair(hash));
    else check(state.enrolled());
    for (const [ticket, c] of challenges) if (c.expires <= now()) challenges.delete(ticket);
    check(challenges.size < 64);
    const options = hash ? await generateRegistrationOptions({
      rpID, rpName: "Based private actions", userName: "Owner", timeout: 60000, attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    }) : await generateAuthenticationOptions({ rpID, timeout: 60000, userVerification: "required" });
    const ticket = token();
    challenges.set(ticket, { purpose, hash, binding: msg.binding, challenge: options.challenge,
      session: purpose === "approve" ? authorization : undefined, expires: now() + 60000 });
    return { ticket, options };
  }
  async function verify(proof, authorization, action) {
    const c = challenges.get(proof?.ticket);
    challenges.delete(proof?.ticket);
    check(c && c.expires > now());
    if (action) {
      check(c.purpose === "approve" && c.session === authorization && c.binding === digest(JSON.stringify(action)));
    } else check(c.purpose !== "approve");
    const response = proof.response;
    const args = { response, expectedRPID: rpID, expectedOrigin: origin, expectedChallenge: c.challenge, requireUserVerification: true };
    if (c.purpose === "register") {
      const result = await verifyRegistrationResponse(args);
      check(result.verified && result.registrationInfo.userVerified && c.expires > now());
      state.enroll(c.hash, result.registrationInfo.credential);
    } else {
      const credential = state.enrolled();
      check(credential && response.id === credential.id);
      const result = await verifyAuthenticationResponse({ ...args, credential });
      check(result.verified && result.authenticationInfo.userVerified && c.expires > now());
      state.advance(credential, result.authenticationInfo.newCounter);
    }
    return state.enrolled().id;
  }
  return { begin, verify };
}
