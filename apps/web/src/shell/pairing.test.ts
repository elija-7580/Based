// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, expect, it, vi } from "vitest";
import { capturePairingFragment, pairingInbox, pairingLink, parsePairingLink, typingLink, webPairingLink } from "./pairing.js";
import { redeemPairing } from "./join.js";

const server = "https://sync.example/private";
const ticket = "bdp_tmp";
const app = "https://based.example/?view=test#prefs-sync";

afterEach(() => {
  pairingInbox.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps invitations out of HTTP requests, app history, storage and guest sessions", () => {
  const web = webPairingLink(app, server, ticket)!;
  expect(web.split("#")[0]).toBe("https://based.example/");
  expect(parsePairingLink(web)).toEqual({ url: server, token: ticket });
  const replaceState = vi.fn();
  vi.stubGlobal("location", new URL(web));
  vi.stubGlobal("history", { state: null, replaceState });
  vi.useFakeTimers();
  expect(capturePairingFragment()).toBe(true);
  expect(replaceState).toHaveBeenCalledWith(null, "", "/");
  expect(pairingInbox.get()).toEqual({ config: { url: server, token: ticket } });
  vi.advanceTimersByTime(120001);
  expect(pairingInbox.get()).toBeUndefined();
  vi.stubGlobal("location", new URL(web.replace("#", "?guest=id#")));
  expect(capturePairingFragment()).toBe(true);
  expect(pairingInbox.get()).toBeUndefined();
});

it("does not send an owner, guest or reusable device token via a browser link", () => {
  for (const token of ["main", "bdo_test", "bdl_share", "bdm_mcp", "bdr_receipt"]) {
    expect(webPairingLink(app, server, token)).toBeUndefined();
    expect(parsePairingLink("#pair?url=https://s.test&token=" + token)).toBeUndefined();
  }
  expect(parsePairingLink(pairingLink(server, "bdo_legacy"))?.token).toBe("bdo_legacy");
  pairingInbox.receive(pairingLink(server, "bdo_legacy"));
  expect(pairingInbox.get()).toHaveProperty("error");
});

it("rejects unsafe and ambiguous destinations while allowing a local CLI invitation", () => {
  const fragment = "#pair?url=http://127.0.0.1:47825&token=" + ticket;
  expect(parsePairingLink(fragment)).toEqual({ url: "http://127.0.0.1:47825", token: ticket });
  expect(parsePairingLink(fragment + "&token=bdp_swap")).toBeUndefined();
  for (const url of ["https://a:b@s.test", "http://public.example", "https://s.test?code=x", "https://s.test#danger"]) {
    expect(parsePairingLink(pairingLink(url, ticket))).toBeUndefined();
  }
  expect(webPairingLink("http://localhost:5173", server, ticket)).toBeUndefined();
  expect(webPairingLink(app, "http://100.65.1.1", ticket)).toBeUndefined();
});

it("stops polling after cancellation and never sends an unrelated bearer", async () => {
  const controller = new AbortController();
  const request = vi.fn(async () => Response.json({ receipt: "bdr_123", code: "123456" }));
  const pair = (token: string) => redeemPairing({ url: server, token }, () => controller.abort(), controller.signal, request);
  await expect(pair("main-secret")).rejects.toThrow("pairing link");
  expect(request).not.toHaveBeenCalled();
  await expect(pair(ticket)).rejects.toThrow();
  expect(request).toHaveBeenCalledOnce();
});

it("ein Link in Arbeit bleibt stehen, bis man verbindet; ein gültiger eingefügter gilt sofort", () => {
  const link = pairingLink(server, ticket), draft = link.slice(0, -9);
  for (const [before, now, why] of [
    ["based:/", "based://", "das Zeichen, das ihn zum Link macht"],
    [draft, draft.replace("sync", "sybc"), "ein Zeichen ersetzt"],
    [draft, draft.slice(0, 20), "mehrere gelöscht"],
    [draft, draft + "%2Fsub", "ein Stück eingefügt"],
    [link, link.slice(0, -2), "am gültigen Ende zwei gelöscht"],
  ] as const) expect(typingLink(before, now), why).toBe(true);
  for (const [before, now, why] of [
    ["", link, "ein ganzer Link"], [draft, link, "der Rest, der ihn gültig macht"],
    ["", "based://pair?url=nope", "ein ungültiger auf einmal"], ["https://s.tes", "https://s.test", "eine Adresse"],
  ] as const) expect(typingLink(before, now), why).toBe(false);
});
