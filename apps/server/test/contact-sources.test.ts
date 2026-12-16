// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { allPeople, newCard } from "@based/brain/crm";
import { CalDavAccounts } from "../src/caldav.js";
import { ContactsSync } from "../src/contacts-sync.js";
import { GoogleContactsBook } from "../src/google-contacts.js";
import { silentLogger } from "../src/log.js";

const googleID = "test-client.apps.googleusercontent.com";
const callback = "http://127.0.0.1:8787/oauth/callback";
const person = {
  resourceName: "people/c123", etag: "first", metadata: { sources: [{ id: "123", type: "CONTACT", etag: "version" }] },
  names: [{ displayName: "Ada Jones" }],
  phoneNumbers: [{ value: "10000001", type: "work", metadata: { primary: true } }, { value: "10000002", type: "home" }],
  emailAddresses: [{ value: "ada@example.org" }],
};

describe("Google People contacts", () => {
  it("seals refresh credentials, starts paused, refreshes after restart and confirms a specific set of removals", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-contact-test-"));
    try {
      const store = new WorkspaceStore({ node: "me", persistence: new MemoryPersistence() });
      const file = join(dir, "test.contacts.json");
      let lists = 0, empty = false;
      const googleFetch: typeof fetch = async (input, init) => {
        const u = new URL(String(input));
        expect(init?.redirect).toBe("error");
        if (u.hostname === "oauth2.googleapis.com") {
          const params = new URLSearchParams(String(init?.body));
          if (params.get("grant_type") === "authorization_code") expect(params.get("code_verifier")).toHaveLength(43);
          else expect(params.get("refresh_token")).toBe("private-refresh");
          return Response.json({ access_token: "private-access", refresh_token: "private-refresh" });
        }
        expect(init?.headers).toMatchObject({ Authorization: "Bearer private-access" });
        if (u.hostname === "openidconnect.googleapis.com") return Response.json({ email: "you@example.org", email_verified: true });
        expect(u.pathname).toBe("/v1/people/me/connections");
        lists++;
        return Response.json({ connections: empty ? [] : [person], totalItems: empty ? 0 : 1 });
      };
      const open = () => new ContactsSync({ store: () => store, caldav: new CalDavAccounts(), googleFetch, log: silentLogger, file });
      const sync = open();
      expect(() => sync.sources.begin(googleID, "secret", "http://insecure.example/oauth/callback")).toThrow(/HTTPS/);
      const prompt = sync.sources.begin(googleID, "private-secret", callback);
      expect(prompt.url).not.toContain("private-secret");
      const query = new URL(prompt.url).searchParams;
      expect(query.get("code_challenge_method")).toBe("S256");
      expect(query.get("scope")).toBe("openid email https://www.googleapis.com/auth/contacts");
      const added = sync.register(await sync.sources.finish(prompt.state, "auth-code"));
      await expect(sync.sources.finish(prompt.state, "auth-code")).rejects.toThrow(/expired/);
      expect(added).toMatchObject({ name: "Google Contacts", enabled: false });
      expect(readFileSync(file, "utf8")).not.toMatch(/private-secret|private-access|private-refresh/);
      expect(lists).toBe(0);
      const reopened = open();
      expect(await reopened.setEnabled(added.id, true)).toMatchObject({ enabled: true, linked: 1 });
      expect(allPeople(store)[0]).toMatchObject({ email: "ada@example.org", name: "Ada Jones" });
      empty = true;
      await reopened.run(added.id, { allowDeletes: true, approvedDeletions: "old" });
      expect(allPeople(store)[0]?.archived).toBeFalsy();
      const held = reopened.status()[0]?.report?.held;
      expect(held?.inBased).toBe(1);
      await reopened.run(added.id, { allowDeletes: true, approvedDeletions: held!.approval! });
      expect(allPeople(store).filter((p) => !p.archived)).toHaveLength(0);
      expect(reopened.removeSource(added.id)).toBe(true);
      expect(open().status()).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("follows all pages, preserves additional numbers and only patches changed properties", async () => {
    const responses = [
      Response.json({ connections: [person], nextPageToken: "next" }),
      Response.json({ connections: [{ ...person, resourceName: "people/c999" }] }),
      Response.json({ ...person, etag: "second" }),
      Response.json({ ...person, resourceName: "people/c525" }),
      Response.json({ ...person, etag: "different" }),
    ];
    const requests: { url: URL; body: unknown; method: string | undefined }[] = [];
    const api = new GoogleContactsBook("token", async (url, init) => {
      requests.push({ url: new URL(String(url)), body: init?.body && JSON.parse(String(init.body)), method: init?.method });
      return responses.shift()!;
    });
    expect(await api.list()).toHaveLength(2);
    expect(requests[1]?.url.searchParams.get("pageToken")).toBe("next");
    const card = (await api.fetch(["people/c123"]))[0]!;
    expect(await api.put(card.href, card.vcard.replace("10000001", "12345678"), card.etag)).toBe("second");
    expect(requests[2]?.url.searchParams.get("updatePersonFields")).toBe("phoneNumbers");
    expect(requests[2]?.body).toMatchObject({ metadata: person.metadata, phoneNumbers: [
      { value: "12345678", type: "work" }, { value: "10000002", type: "home" },
    ] });
    expect(await api.create("row", newCard("row", { name: "A", email: "a@test.co", phone: "", company: "", title: "" }))).toMatchObject({ href: "people/c525" });
    await expect(api.delete(card.href, "second")).rejects.toThrow(/changed/);
    expect(requests.some((r) => r.method === "DELETE")).toBe(false);
  });

  it("discards broken snapshots instead of inferring deletions", async () => {
    const short = new GoogleContactsBook("token", async () => Response.json({ connections: [person], totalItems: 2 }));
    await expect(short.list()).rejects.toThrow(/Incomplete/);
    const api = new GoogleContactsBook("token", async () => Response.json({ connections: [person], nextPageToken: "repeat" }));
    await expect(api.list()).rejects.toThrow(/Incomplete/);
    await expect(api.fetch([person.resourceName])).rejects.toThrow(/unavailable/);
  });
});
