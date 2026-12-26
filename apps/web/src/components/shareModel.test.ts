// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { ShareAPIError, type PageAccess, type ShareLinkInfo } from "@based/sync";
import { changeLinkRole, guestAppHint, shareHost, generalAccess, inviteMailto, isLocalURL, isTailnetURL, looksLikeEmail, ownAccessLinks, pendingInvites, memberByLogin, membersToAdd } from "./shareModel.js";
import { isShareShortcut } from "./Share.js";

const link = (id: string, kind: ShareLinkInfo["kind"], extra: Partial<ShareLinkInfo> = {}): ShareLinkInfo => ({ id, kind, role: "view", pageID: "p", label: null, active: true, ...extra });
const access = (...links: ShareLinkInfo[]): PageAccess => ({ pageID: "p", people: [], links });

describe("Teilen wie in Notion", () => {
  it("General access: eigener Link vor geerbtem, widerrufene zählen nicht", () => {
    expect(generalAccess(undefined)).toEqual({ mode: "restricted" });
    expect(generalAccess(access(link("a", "access", { active: false }), link("i", "invite")))).toEqual({ mode: "restricted" });
    const up = link("u", "access", { inherited: true, role: "edit" });
    expect(generalAccess(access(up))).toMatchObject({ mode: "link", own: false, role: "edit" });
    expect(generalAccess(access(up, link("o", "access", { role: "comment" })))).toMatchObject({ mode: "link", own: true, role: "comment", link: { id: "o" } });
    expect(ownAccessLinks(access(up, link("o", "access"))).map((l) => l.id)).toEqual(["o"]);
    expect(pendingInvites(access(link("i", "invite", { label: "ana@x.de" }), link("j", "invite", { active: false }))).map((l) => l.id)).toEqual(["i"]);
  });

  it("E-Mail erkennen und Einladungsmail bauen", () => {
    expect(looksLikeEmail(" ana@example.com ")).toBe(true);
    expect(looksLikeEmail("Ana Müller")).toBe(false);
    const m = inviteMailto("ana@example.com", "Launch Plan", "https://s.example/s/bdl_x");
    expect(m.startsWith("mailto:ana%40example.com?subject=")).toBe(true);
    expect(decodeURIComponent(m)).toContain("https://s.example/s/bdl_x");
    expect(decodeURIComponent(m)).toContain("“Launch Plan”");
  });

  it("erkennt Server, die nur im Tailnet oder lokal erreichbar sind", () => {
    expect(isTailnetURL("https://openclaw-vps.tail1234.ts.net:8447")).toBe(true);
    expect(isTailnetURL("http://100.101.2.3:8447")).toBe(true);
    expect(isTailnetURL("http://100.12.2.3")).toBe(false);
    expect(isTailnetURL("https://sync.basednotes.app")).toBe(false);
    expect(isLocalURL("http://127.0.0.1:8080")).toBe(true);
    expect(isLocalURL("https://sync.basednotes.app")).toBe(false);
  });

  it("⌥⌘S öffnet das Panel, nach physischer Taste", () => {
    expect(isShareShortcut({ metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, code: "KeyS" })).toBe(true);
    expect(isShareShortcut({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, code: "KeyS" })).toBe(false);
    expect(isShareShortcut({ metaKey: true, ctrlKey: false, altKey: true, shiftKey: true, code: "KeyS" })).toBe(false);
  });
});

it("keeps malformed local and public addresses out of the Share dialog", () => {
  for (const raw of ["", "name@", "ü", "%", "/", "https://", "ftp://server", "https://user@example.com", "https://host/#secret"]) {
    expect(shareHost(raw)).toBeUndefined();
  }
  expect(shareHost("http://localhost:3000/base")).toBe("localhost:3000");
});

describe("Rechte eines Links ändern (Abnahme G-4)", () => {
  const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("ändert die Rolle am bestehenden Link, mit dem Token des Geräts", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = await changeLinkRole({ url: "https://based.example.com/", token: "bdo_x" }, "L 1", "comment", async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return answer(200, { id: "L 1", role: "comment" });
    });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://based.example.com/share/v1/links/L%201/role");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ role: "comment" });
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer bdo_x");
  });

  it("älterer Server (404/405): false, das Panel ersetzt den Link dann wie früher; andere Antworten sind Fehler", async () => {
    expect(await changeLinkRole({ url: "https://s", token: "t" }, "l", "edit", async () => answer(404, { error: "not found" }))).toBe(false);
    expect(await changeLinkRole({ url: "https://s", token: "t" }, "l", "edit", async () => answer(405))).toBe(false);
    const denied = changeLinkRole({ url: "https://s", token: "t" }, "l", "edit", async () => answer(403, { error: "Needs full access." }));
    await expect(denied).rejects.toBeInstanceOf(ShareAPIError);
    await expect(denied).rejects.toMatchObject({ status: 403, message: "Needs full access." });
  });

  it("sagt nur dann, dass Gäste bloß lesen können, wenn der Server es so meldet", () => {
    expect(guestAppHint(false)).toContain("only read");
    expect(guestAppHint(false)).toContain("BASED_WEB_URL");
    expect(guestAppHint(true)).toBeUndefined();
    expect(guestAppHint(undefined)).toBeUndefined();
  });
});

describe("members in the share panel", () => {
  const members = [{ login: "mia@example.org", name: "Mia", shareUser: "u1" }, { login: "ben@example.org", name: "Ben", shareUser: "u2" }, { login: "admin@example.org", name: "Ada" }];
  it("offers members without access, by name or email", () => {
    expect(membersToAdd(members, undefined, "").map((m) => m.name)).toEqual(["Ben", "Mia"]);
    expect(membersToAdd(members, undefined, " MIA@").map((m) => m.name)).toEqual(["Mia"]);
    const access = { pageID: "p", links: [], people: [{ id: "g", userID: "u1", name: "Mia", pageID: "p", role: "view" as const, inherited: false }] };
    expect(membersToAdd(members, access, "").map((m) => m.name)).toEqual(["Ben"]);
  });
  it("takes a typed address for the member's account, admins and strangers excepted", () => {
    expect(memberByLogin(members, " Mia@Example.org ")?.shareUser).toBe("u1");
    expect([memberByLogin(members, "mia"), memberByLogin(members, "admin@example.org")]).toEqual([undefined, undefined]);
  });
});
