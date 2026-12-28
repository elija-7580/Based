// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { accountConfigured, CodesLost, createAccount, newRecoveryCodes, passwordHint, recoverAccount, SecondFactorNeeded, signIn, thisDeviceName } from "./account.js";
import { joinWithCode } from "./members.js";

it("names this device for the device list", () => {
  expect(thisDeviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", false)).toBe("Safari on Mac");
  expect(thisDeviceName("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15", true)).toBe("Based on Mac");
  expect(thisDeviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1", false)).toBe("Safari on iPhone");
  expect(thisDeviceName("Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0 Safari/537.36", false)).toBe("Chrome on Linux");
  expect(thisDeviceName("", false)).toBe("Browser");
});

it("asks the server whether it has an account without sending a token", async () => {
  const request = vi.fn(async () => Response.json({ configured: true }));
  expect(await accountConfigured("https://sync.example/", request as unknown as typeof fetch)).toBe(true);
  const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://sync.example/account/v1/status");
  expect(init.headers).toEqual({});
  expect(await accountConfigured("https://old.example", (async () => new Response("", { status: 404 })) as typeof fetch)).toBeUndefined();
  expect(await accountConfigured("https://down.example", (async () => { throw new Error("offline"); }) as typeof fetch)).toBeUndefined();
});

it("signs in to a device token and explains refusals", async () => {
  const ok = vi.fn(async () => Response.json({ device: { id: "d" }, token: "bdo_abc" }, { status: 201 }));
  expect(await signIn("https://sync.example/", "me@example.org", "long enough password", ok as unknown as typeof fetch)).toEqual({ url: "https://sync.example", token: "bdo_abc" });
  const sent = JSON.parse(String((ok.mock.calls[0] as unknown as [string, RequestInit])[1].body));
  expect(sent).toMatchObject({ login: "me@example.org", password: "long enough password" });
  expect(typeof sent.name).toBe("string");

  const refuse = (status: number, body: unknown = {}) => (async () => Response.json(body, { status })) as typeof fetch;
  await expect(signIn("https://sync.example", "a@b.c", "x", refuse(401, { error: "Wrong email or password" }))).rejects.toThrow("Wrong email or password");
  await expect(signIn("https://sync.example", "a@b.c", "x", refuse(429))).rejects.toThrow(/Too many attempts/);
  await expect(signIn("https://sync.example", "a@b.c", "x", refuse(404))).rejects.toThrow(/Update the server/);
  // Nur ein Geräte-Token gilt als Anmeldung, nie ein anderes Geheimnis aus der Antwort.
  await expect(signIn("https://sync.example", "a@b.c", "x", refuse(201, { token: "bdm_app" }))).rejects.toThrow(/Invalid response/);
  await expect(recoverAccount("https://sync.example", "a@b.c", "aaaa-bbbb-cccc", "long enough password", refuse(401, { error: "Wrong email or recovery code" }))).rejects.toThrow("Wrong email or recovery code");
});

it("checks a new password before it is sent", () => {
  expect(passwordHint("short")).toMatch(/12/);
  expect(passwordHint(" \t".repeat(8))).toMatch(/spaces/);
  expect(passwordHint("long enough password", "long enough passwort")).toMatch(/match/);
  expect(passwordHint("long enough password", "long enough password")).toBeUndefined();
});

it("asks for the second factor only when the server says the password was right", async () => {
  const seen: unknown[] = [];
  const server = (async (_: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { secondFactor?: string };
    seen.push(body.secondFactor);
    return body.secondFactor === "123456" ? Response.json({ token: "bdo_abc" }, { status: 201 }) : Response.json({ error: "Enter the code", secondFactor: true }, { status: 401 });
  }) as typeof fetch;
  await expect(signIn("https://sync.example", "a@b.c", "x", server)).rejects.toBeInstanceOf(SecondFactorNeeded);
  expect(await signIn("https://sync.example", "a@b.c", "x", server, "123456")).toMatchObject({ token: "bdo_abc" });
  expect(seen).toEqual([undefined, "123456"]);
  const wrong = await signIn("https://sync.example", "a@b.c", "x", (async () => Response.json({ error: "Wrong email or password" }, { status: 401 })) as typeof fetch).catch((e: unknown) => e);
  expect(wrong).not.toBeInstanceOf(SecondFactorNeeded);
});

it("confirms new recovery codes once they have arrived", async () => {
  const seen: [string, unknown][] = [];
  let answer: Record<string, unknown> = { recoveryCodes: ["a-b"], batch: "b1" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    seen.push([new URL(url).pathname, JSON.parse(String(init.body))]);
    if (url.endsWith("/received")) throw new Error("offline");
    return Response.json(answer);
  });
  try {
    const server = { url: "https://sync.example", token: "bdo_abc" } as Parameters<typeof newRecoveryCodes>[0];
    // Geht die Bestätigung verloren, stehen die Codes trotzdem da.
    expect((await newRecoveryCodes(server, "pw")).recoveryCodes).toEqual(["a-b"]);
    expect(seen).toEqual([["/account/v1/recovery-codes", { current: "pw", keepUntilReceived: true }], ["/two-factor/v1/codes/received", { batch: "b1" }]]);
    // Ein älterer Server schickt kein `batch`: nichts zu bestätigen.
    seen.length = 0; answer = { recoveryCodes: ["c-d"] };
    await newRecoveryCodes(server, "pw");
    expect(seen).toHaveLength(1);
  } finally { vi.unstubAllGlobals(); }
});

/** Der Server führt aus, die Antwort geht verloren (`lost`); danach antwortet er wieder. */
function forgetful(did: { recover?: boolean; setup?: boolean; join?: boolean }) {
  const net = { lost: false };
  const request = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname, body = init.body ? JSON.parse(String(init.body)) as Record<string, string> : {};
    const answer = () => {
      if (path === "/account/v1/status") return Response.json({ configured: did.setup === true });
      if (path === "/account/v1/login") return did.recover && body.password === "the new password" ? Response.json({ token: "bdo_new" }) : Response.json({ error: "Wrong email or password" }, { status: 401 });
      const step = path.endsWith("/recover") ? "recover" : path.endsWith("/setup") ? "setup" : "join";
      if (did[step]) return Response.json({ error: { recover: "Wrong email or recovery code", setup: "This server already has an account", join: "This code is wrong or has expired" }[step] }, { status: 409 });
      did[step] = true;
      return Response.json({});
    };
    const r = answer();
    if (net.lost) throw new TypeError("Failed to fetch");
    return r;
  }) as unknown as typeof fetch;
  return { net, request };
}

it("recovery code: the answer got lost, the new password works, so the next try signs in", async () => {
  const { net, request } = forgetful({}), again = () => recoverAccount("https://a.example", "me@example.org", "code-1", "the new password", request);
  net.lost = true;
  await expect(again()).rejects.toThrow(/Could not reach the server/);
  net.lost = false;
  expect(await again()).toEqual({ url: "https://a.example", token: "bdo_new" });
});

it("recovery code: without a lost answer a refusal stays a refusal and nothing else is tried", async () => {
  const request = vi.fn(async () => Response.json({ error: "Wrong email or recovery code" }, { status: 401 }));
  await expect(recoverAccount("https://b.example", "me@example.org", "code-2", "the new password", request as unknown as typeof fetch)).rejects.toThrow("Wrong email or recovery code");
  expect(request).toHaveBeenCalledTimes(1);
});

it("invite code: after a lost answer it says how to go on", async () => {
  const { net, request } = forgetful({}), again = () => joinWithCode("https://c.example", "bdi_1", "the new password", request);
  net.lost = true;
  await expect(again()).rejects.toThrow(/Could not reach the server/);
  net.lost = false;
  await expect(again()).rejects.toThrow(/Your first try may have worked/);
  await expect(joinWithCode("https://c.example", "bdi_other", "the new password", request)).rejects.toThrow("This code is wrong or has expired");
});

it("new account: after a lost answer it says that the codes are missing", async () => {
  const { net, request } = forgetful({});
  vi.stubGlobal("fetch", request);
  try {
    const again = () => createAccount({ url: "https://d.example", token: "t" }, "me@example.org", "the new password");
    net.lost = true;
    await expect(again()).rejects.toThrow(/Could not reach the server/);
    net.lost = false;
    await expect(again()).rejects.toBeInstanceOf(CodesLost);
  } finally { vi.unstubAllGlobals(); }
});
