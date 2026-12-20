// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { oauthRefFor, type Connection, type NewConnection } from "@based/brain";
import { connectGoogleServices, googleServices, trustedGoogleService } from "./googleWorkspace.js";

function setup() {
  const store = new Map<string, string>();
  const vault = {
    async getSecret(key: string) { return store.get(key); },
    async setSecret(key: string, value: string | undefined) {
      if (value === undefined) store.delete(key);
      else store.set(key, value);
    },
  };
  const rt = {
    add: vi.fn(async (input: NewConnection): Promise<Connection> => ({ id: "new-" + input.catalogID, name: input.name, createdAt: 0, updatedAt: 0,
      data: { ...input, enabled: true, exposeToAgents: false, v: 1 } })),
    remove: vi.fn(async () => undefined),
  };
  return { store, vault, rt };
}

it("uses one fresh Google grant only for selected official services and stores no PKCE state in the second", async () => {
  const { rt, vault, store } = setup();
  const login = vi.fn(async (c: Connection) => {
    expect(c.data.scopes).toEqual(["https://www.googleapis.com/auth/drive.file",
      "https://www.googleapis.com/auth/drive.readonly", "https://www.googleapis.com/auth/documents"]);
    await vault.setSecret(oauthRefFor(c.id), JSON.stringify({ verifier: "temporary", state: "temporary",
      tokens: { access_token: "test-only", scope: c.data.scopes!.join(" "), token_type: "Bearer" } }));
  });
  const result = await connectGoogleServices(rt, ["google-drive", "google-docs"], login, vault);
  expect(googleServices).toHaveLength(7);
  expect(login).toHaveBeenCalledTimes(1);
  expect(store.size).toBe(2);
  expect(result[0]!.data.scopes).toHaveLength(2);
  expect(result[1]!.data.scopes).toHaveLength(1);
  expect(result.some(c => c.data.exposeToAgents)).toBe(false);
  expect(JSON.stringify(result)).not.toContain("test-only");
  expect(JSON.parse(store.get(oauthRefFor(result[1]!.id))!)).toEqual({
    tokens: { access_token: "test-only", scope: login.mock.calls[0]![0].data.scopes!.join(" "), token_type: "Bearer" },
  });
  const changed = { ...result[0]!, data: { ...result[0]!.data, url: "https://example.test/" } };
  expect(trustedGoogleService(changed)).toBe(false);
});

it.each(["cancel", "partial"])("removes unfinished Google services and credentials on %s", async (mode) => {
  const { rt, vault, store } = setup();
  const login = async (c: Connection) => {
    await vault.setSecret(oauthRefFor(c.id), JSON.stringify({ tokens: { access_token: "test-only", scope: c.data.scopes![0] } }));
    if (mode === "cancel") throw new Error("Cancelled");
  };
  await expect(connectGoogleServices(rt, ["google-gmail", "google-calendar"], login, vault))
    .rejects.toThrow(mode === "cancel" ? /Cancelled/ : /every selected permission/);
  expect(rt.remove).toHaveBeenCalledTimes(2);
  expect(store.size).toBe(0);
});

it("rejects custom connectors before registering or signing in", async () => {
  const { rt, vault } = setup();
  const login = vi.fn();
  await expect(connectGoogleServices(rt, ["google-drive", "custom"], login, vault)).rejects.toThrow();
  expect(rt.add).not.toHaveBeenCalled();
  expect(login).not.toHaveBeenCalled();
});
