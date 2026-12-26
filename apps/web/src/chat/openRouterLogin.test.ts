// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { isAllowedExternal, isSignInPage } from "../shell/support.js";
import { SIGN_IN_CODE } from "./CodeSignIn.js";
import { openRouterChallenge, openRouterFlow, openRouterKey } from "./openRouterLogin.js";

it("opens only the providers’ own sign-in pages", () => {
  for (const ok of ["https://openrouter.ai/auth?code_challenge=x", "https://claude.ai/oauth/authorize?state=1", "https://claude.com/oauth/authorize?state=1"]) {
    expect(isSignInPage(ok)).toBe(true);
    expect(isAllowedExternal(ok)).toBe(true);
  }
  for (const bad of ["https://openrouter.ai/auth/other", "https://openrouter.ai.example.com/auth", "http://openrouter.ai/auth", "https://claude.ai/",
    "https://x@claude.ai/oauth/authorize", "https://claude.ai:444/oauth/authorize", "https://claude.ai/oauth/authorize#x", "javascript:alert(1)"]) {
    expect(isSignInPage(bad)).toBe(false);
    expect(isAllowedExternal(bad)).toBe(false);
  }
  expect(SIGN_IN_CODE.test("abc_DEF-123.~")).toBe(true);
  expect(SIGN_IN_CODE.test("abc def 123")).toBe(false);
});

it("signs in to OpenRouter with PKCE and no callback address", async () => {
  const { verifier, url } = await openRouterChallenge();
  const page = new URL(url);
  expect(page.origin + page.pathname).toBe("https://openrouter.ai/auth");
  expect(page.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
  expect(page.searchParams.get("code_challenge_method")).toBe("S256");
  expect(page.searchParams.has("callback_url")).toBe(false);
  expect((await openRouterChallenge()).verifier).not.toBe(verifier);

  const calls: { url: string; body: unknown }[] = [];
  let key: string | undefined;
  let started = "";
  const flow = openRouterFlow((k) => { key = k; }, async () => async (input, init) => {
    calls.push({ url: input, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ key: "sk-or-v1-0123456789abcdef" }), { status: 200 });
  });
  started = (await flow.start(new AbortController().signal))!;
  await flow.submit("code-from-page-1", new AbortController().signal);
  expect(key).toBe("sk-or-v1-0123456789abcdef");
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe("https://openrouter.ai/api/v1/auth/keys");
  const sent = calls[0]!.body as { code: string; code_verifier: string; code_challenge_method: string };
  expect(sent.code).toBe("code-from-page-1");
  expect(sent.code_challenge_method).toBe("S256");
  expect(createHash("sha256").update(sent.code_verifier).digest("base64url")).toBe(new URL(started).searchParams.get("code_challenge"));
});

it("keeps the provider’s reply out of error messages", async () => {
  const signal = new AbortController().signal;
  await expect(openRouterKey("code-from-page-1", "v", signal, async () => new Response("secret detail", { status: 403 })))
    .rejects.toThrow("OpenRouter did not accept that code. Start again to get a new one.");
  await expect(openRouterKey("code-from-page-1", "v", signal, async () => new Response(JSON.stringify({ key: 5 }), { status: 200 })))
    .rejects.toThrow("did not accept");
  await expect(openRouterKey("code-from-page-1", "v", signal, async () => { throw new Error("secret detail"); }))
    .rejects.toThrow("Could not reach OpenRouter. Check your connection and try again.");
});

it("keeps nothing from a sign-in that was cancelled, even when the reply still arrives", async () => {
  const keys: string[] = [];
  const reply = () => new Response(JSON.stringify({ key: "sk-or-v1-0123456789abcdef" }), { status: 200 });
  let answer!: (r: Response) => void;
  const exchange = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
  const flow = openRouterFlow((k) => { keys.push(k); }, async () => exchange);
  const late = new AbortController();
  await flow.start(late.signal);
  const pending = flow.submit("code-from-page-1", late.signal);
  await vi.waitFor(() => expect(exchange).toHaveBeenCalledOnce());
  late.abort();
  answer(reply());
  await expect(pending).rejects.toThrow();
  // Vor dem Tausch abgebrochen: der Code geht gar nicht erst raus.
  await expect(flow.submit("code-from-page-1", late.signal)).rejects.toThrow();
  expect(exchange).toHaveBeenCalledOnce();
  expect(keys).toEqual([]);
});
