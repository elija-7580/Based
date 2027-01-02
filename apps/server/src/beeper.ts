// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { hostname } from "node:os";
import { z } from "zod";
import { annotation, BeeperKept, decision, draft, keepRequest, NotKept, removeKept } from "./beeper-kept.js";
import { BeeperError, chatID, credential, id, query, readBeeper, Unavailable } from "./beeper-read.js";
import type { Logger } from "./log.js";
import { error, type Caller, type Router } from "./router.js";

export { readBeeper } from "./beeper-read.js";
export { beeperFile } from "./beeper-kept.js";

const source = { accountID: id, chatID };
const command = z.discriminatedUnion("do", [
  z.object({ do: z.literal("list") }).strict(),
  keepRequest.extend({ do: z.literal("keep") }).strict(),
  z.object({ do: z.literal("refresh"), ...source }).strict(),
  z.object({ do: z.literal("older"), ...source }).strict(),
  z.object({
    do: z.literal("save"), ...source, localAccess: z.boolean().optional(), draft: draft.nullable().optional(),
    notes: z.array(z.tuple([id, annotation.nullable()])).max(2000).optional(),
    decisions: z.array(z.tuple([id, decision.nullable()])).max(2000).optional(),
  }).strict(),
  z.object({ do: z.literal("drop"), accountID: id.optional(), chatID: chatID.optional() }).strict()
    .refine(v => !v.chatID || !!v.accountID),
]);

const PRIVATE = { "Cache-Control": "private, no-store" };

function failure(e: unknown) {
  if (e instanceof Unavailable) return error("Start Beeper on the Based host and retry. The last refresh did not finish.", 503);
  if (e instanceof NotKept) return error(e.message, 404);
  return error(e instanceof BeeperError ? e.message : "Start Beeper on the Based host and check that its local API is enabled.", 502);
}

async function run(kept: BeeperKept, input: z.infer<typeof command>): Promise<object> {
  if (input.do === "list") return kept.list();
  if (input.do === "keep") return { thread: await kept.keep(input) };
  if (input.do === "drop") {
    kept.drop(input);
    return { kept: kept.size };
  }
  const chat = { accountID: input.accountID, id: input.chatID };
  if (input.do === "save") {
    kept.patch(chat, input);
    return { kept: kept.size };
  }
  return { thread: await (input.do === "refresh" ? kept.refresh(chat) : kept.older(chat)) };
}

export interface BeeperRouteOptions { keepFile?: string | undefined; log?: Logger | undefined }

export function registerBeeper(
  router: Router, isOwner: (caller: Caller<unknown> | undefined) => boolean, file: string | undefined, request = fetch, options: BeeperRouteOptions = {},
): BeeperKept | undefined {
  const { keepFile, log } = options;
  if (!file) {
    // The operator took the connection away. Nothing read through it may stay behind.
    if (keepFile) removeKept(keepFile);
    return undefined;
  }
  const kept = new BeeperKept({ file: keepFile, log, read: async (input, signal) => readBeeper(input, await credential(file), signal, request) });
  // Read query in the body keeps private IDs and cursors out of request URLs.
  router.add("POST", "/beeper/v1/read", async ({ caller, body, signal }) => {
    if (!isOwner(caller)) return error("Sign in as the owner to read Beeper.", 403);
    const input = parse(query, body);
    if (!input) return error("Invalid query.", 400);
    try {
      const result = await readBeeper(input, await credential(file), AbortSignal.any([signal, AbortSignal.timeout(15000)]), request);
      return { status: 200, json: { ...result, ...input.read === "accounts" && { kept: kept.size }, device: hostname(), at: Date.now() }, headers: PRIVATE };
    } catch (e) {
      if (input.read === "accounts") kept.failed(e);
      else kept.failed(e, input.accountID, input.userID);
      return failure(e);
    }
  }, { bodyLimit: 32768 });
  // Only the choice, notes and drafts of the owner change here. Beeper still sees nothing but the GETs above.
  router.add("POST", "/beeper/v1/kept", async ({ caller, body }) => {
    if (!isOwner(caller)) return error("Sign in as the owner to read Beeper.", 403);
    const input = parse(command, body);
    if (!input) return error("Invalid query.", 400);
    try {
      return { status: 200, json: { device: hostname(), ...await run(kept, input) }, headers: PRIVATE };
    } catch (e) {
      // A rejected token ends access for every kept chat, not only for the one asked about.
      kept.failed(e);
      return failure(e);
    }
  }, { bodyLimit: 262144 });
  return kept;
}

function parse<T extends z.ZodType>(shape: T, body: Buffer): z.infer<T> | undefined {
  try { return shape.safeParse(JSON.parse(body.toString("utf8"))).data; } catch { return undefined; }
}
