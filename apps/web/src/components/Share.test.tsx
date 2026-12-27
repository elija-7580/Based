// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Teilen: Kopieren und Rollen ändern nehmen niemandem den Zugriff, und nichts wandert von einer Seite zur nächsten.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShareLinkInfo } from "@based/sync";
import { mountView } from "../test/dom.js";

const state = vi.hoisted(() => ({
  config: { url: "https://one.test", token: "test-token" } as { url: string; token: string } | undefined,
  secrets: new Map<string, string>(), copied: [] as string[], vault: undefined as Promise<void> | undefined,
}));
vi.mock("../shell/storage.js", () => ({
  syncConfig: { get: () => state.config },
  secretVault: () => ({
    getSecret: async (name: string) => { await state.vault; return state.secrets.get(name); },
    setSecret: async (name: string, value: string) => { state.secrets.set(name, value); },
  }),
}));
vi.mock("../shell/copyText.js", () => ({ copyText: async (text: string) => { state.copied.push(text); return true; } }));
const { SharePanel } = await import("./Share.js");

let links: ShareLinkInfo[], calls: string[], failCreate: boolean, shareURL: string | undefined, roleRoute: boolean, me: Promise<void> | undefined;
/** Links, deren Änderung oder Widerruf der Server ablehnt (Status), und ob er den Stand noch zeigt. */
let refuse: Record<string, number>, readable: boolean;
/** So viele Antworten auf einen neuen Link kommen nicht an; `ops`: die Kennungen dieser Anfragen. */
let lost: number, ops: (string | null)[];
let view: ReturnType<typeof mountView> | undefined;
const link = (id: string, more: Partial<ShareLinkInfo> = {}): ShareLinkInfo => ({ id, kind: "access", role: "edit", pageID: "P1", label: null, active: true, ...more });

beforeEach(() => {
  state.config = { url: "https://one.test", token: "test-token" };
  state.secrets.clear(); state.copied = []; state.vault = undefined;
  links = []; calls = []; failCreate = false; shareURL = undefined; roleRoute = true; me = undefined;
  refuse = {}; readable = true; lost = 0; ops = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const { pathname, search } = new URL(input), method = init?.method ?? "GET";
    if (method !== "GET") calls.push(`${method} ${pathname}`);
    if (pathname.endsWith("/me")) { await me; return Response.json({ kind: "owner", name: "Me", ...(shareURL ? { shareURL } : {}) }); }
    const refused = refuse[pathname.split("/").at(-1) + " " + pathname.split("/").at(-2)];
    if (refused) return Response.json({ error: "Refused by the test server." }, { status: refused });
    if (method === "GET" && !readable) return Response.json({ error: "down" }, { status: 503 });
    if (pathname.endsWith("/role")) {
      if (!roleRoute) return Response.json({}, { status: 404 });
      const role = (JSON.parse(String(init?.body)) as { role: ShareLinkInfo["role"] }).role, id = pathname.split("/").at(-2);
      links = links.map((l) => l.id === id ? { ...l, role } : l);
      return Response.json({});
    }
    if (method === "DELETE" || pathname.endsWith("/revoke")) { links = links.filter((l) => !pathname.includes("/" + l.id)); return Response.json({}); }
    if (method === "POST" && pathname.endsWith("/links")) {
      ops.push(new URL(input).searchParams.get("op"));
      if (failCreate) return Response.json({ error: "no" }, { status: 500 });
      const body = JSON.parse(String(init?.body)) as Partial<ShareLinkInfo>, made = link("new" + links.length, { kind: body.kind!, role: body.role!, label: body.label ?? null });
      if (lost > 0) { lost--; throw new TypeError("Failed to fetch"); }
      links = [...links, made];
      return Response.json({ ...made, path: "/s/secret-" + made.id });
    }
    return Response.json({ pageID: "P1", people: [], links: search.includes("P2") || pathname.includes("P2") ? [] : links });
  });
});
afterEach(() => { view?.close(); view = undefined; vi.unstubAllGlobals(); });

const panel = (pageID = "P1") => <SharePanel pageID={pageID} title="Plan" onNavigate={() => undefined} onClose={() => undefined} />;
const copy = () => view!.maybeButton(/^Copy link/);
const ready = () => vi.waitFor(() => expect(copy()?.disabled).toBe(false));
/** Rolle unter „General access“: „Can edit“ und „Can view“ gibt es auch neben dem Einladungsfeld. */
const chooseRole = async (role: string) => {
  const area = document.querySelector('section[aria-label="General access"]')!;
  [...area.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Can edit")!.click();
  await vi.waitFor(() => {
    const item = [...area.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => el.textContent?.startsWith(role));
    if (!item) throw new Error("No menu item " + role);
    item.click();
  });
};

it("„Copy link“ ohne das Geheimnis des alten Links widerruft ihn nicht, sondern legt einen mit derselben Rolle dazu", async () => {
  links = [link("old", { role: "comment" })];
  view = mountView(panel());
  await ready();
  view.press(/^Copy link/);
  await vi.waitFor(() => expect(state.copied).toEqual(["https://one.test/s/secret-new1"]));
  expect(links.map((l) => [l.id, l.role])).toEqual([["old", "comment"], ["new1", "comment"]]);
  // Ein zweites Mal kopiert denselben Link, statt immer neue anzulegen.
  await ready();
  view.press(/^Copy link/);
  await vi.waitFor(() => expect(state.copied).toHaveLength(2));
  expect(state.copied[1]).toBe(state.copied[0]);
  expect(links).toHaveLength(2);
});

it("„Copy link“ fragt, bevor es die Seite für alle mit dem Link öffnet; Abbrechen legt nichts an", async () => {
  view = mountView(panel());
  await ready();
  view.press(/^Copy link/);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Let anyone with the link view this page?"));
  view.press(/^Cancel/);
  await new Promise((r) => setTimeout(r, 20));
  expect(calls).toEqual([]);
  view.press(/^Copy link/);
  await vi.waitFor(() => expect(view!.maybeButton(/^Create and copy link/)).toBeTruthy());
  view.press(/^Create and copy link/);
  await vi.waitFor(() => expect(state.copied).toEqual(["https://one.test/s/secret-new0"]));
  expect(links.map((l) => [l.id, l.role])).toEqual([["new0", "view"]]);
  // Jetzt ist sie offen: ein zweites Mal fragt nichts mehr.
  await ready();
  view.press(/^Copy link/);
  await vi.waitFor(() => expect(state.copied).toHaveLength(2));
  expect(links).toHaveLength(1);
});

it("„Copy link“ wartet, bis auch die Geheimnisse dieses Geräts gelesen sind", async () => {
  links = [link("old")];
  state.secrets.set("share.link.old", "/s/known");
  let open!: () => void;
  state.vault = new Promise((r) => { open = r; });
  view = mountView(panel());
  await new Promise((r) => setTimeout(r, 30));
  expect(copy()?.disabled).toBe(true);
  open();
  await ready();
  view.press(/^Copy link/);
  await vi.waitFor(() => expect(state.copied).toEqual(["https://one.test/s/known"]));
  expect(calls).toEqual([]);
});

it("Rolle ändern an einem älteren Server: scheitert der neue Link, bleibt der alte bestehen", async () => {
  links = [link("old")];
  roleRoute = false; failCreate = true;
  view = mountView(panel());
  await ready();
  await chooseRole("Can view");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Couldn't update sharing"));
  expect(links.map((l) => l.id)).toEqual(["old"]);
  failCreate = false;
  await ready();
  await chooseRole("Can view");
  await vi.waitFor(() => expect(links.map((l) => l.role)).toEqual(["view"]));
});

it("Rolle ändern gilt für alle Links der Seite, auch für den eines anderen Geräts", async () => {
  links = [link("a"), link("b")];
  view = mountView(panel());
  await ready();
  await chooseRole("Can view");
  await vi.waitFor(() => expect(links.map((l) => [l.id, l.role])).toEqual([["a", "view"], ["b", "view"]]));
});

it("Eine andere Seite oder ein anderer Server beginnt mit einem leeren Panel", async () => {
  links = [link("old")];
  view = mountView(panel());
  await ready();
  expect(view.maybeButton("Anyone with the link")).toBeTruthy();
  view.render(panel("P2"));
  expect(copy()?.disabled).toBe(true);
  expect(view.maybeButton("Anyone with the link")).toBeUndefined();
  await ready();
  state.config = { url: "https://two.test", token: "test-token" };
  view.render(panel("P2"));
  expect(copy()?.disabled).toBe(true);
});

it("Wird die Adresse zum Teilen erst nach dem Öffnen ungültig, sagt das Panel es, statt abzustürzen", async () => {
  let answer!: () => void;
  me = new Promise((r) => { answer = r; });
  shareURL = "ftp://nowhere.test";
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  view = mountView(panel());
  await ready();
  answer();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Invalid sharing address"));
  expect(errors.mock.calls.flat().map(String).join("\n")).not.toMatch(/hooks/i);
  errors.mockRestore();
});

const general = () => document.querySelector('section[aria-label="General access"]')!.textContent ?? "";
const status = () => document.querySelector("[data-testid=share-status]")?.textContent ?? "";
const chooseMode = async (from: string, to: string) => {
  view!.press(from);
  await vi.waitFor(() => {
    const item = [...document.querySelectorAll<HTMLElement>('section[aria-label="General access"] [role=menuitem]')].find((el) => el.textContent?.startsWith(to));
    if (!item) throw new Error("No menu item " + to);
    item.click();
  });
};

it("Enger stellen gelingt nur bei einem Link: das Panel meldet es und zeigt weiter die weiteste Rolle, die noch gilt", async () => {
  links = [link("a"), link("b")];
  refuse = { "role b": 500 };
  view = mountView(panel());
  await ready();
  await chooseRole("Can view");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Refused by the test server."));
  await ready();
  expect(links.map((l) => [l.id, l.role])).toEqual([["a", "view"], ["b", "edit"]]);
  expect(general()).toContain("Can edit");
  expect(status()).not.toContain("now");
  // Noch einmal dieselbe Wahl bringt es zu Ende.
  refuse = {};
  await chooseRole("Can view");
  await vi.waitFor(() => expect(links.map((l) => l.role)).toEqual(["view", "view"]));
});

it("Nimmt ein Link die neue Rolle nicht an, bleibt er nicht mit der alten stehen", async () => {
  links = [link("a"), link("b")];
  refuse = { "role b": 404 };
  view = mountView(panel());
  await ready();
  await chooseRole("Can view");
  await vi.waitFor(() => expect(links.map((l) => [l.id, l.role])).toEqual([["a", "view"]]));
});

it("Älterer Server: lässt sich der alte Link nicht widerrufen, bleibt kein zweiter daneben", async () => {
  links = [link("a"), link("b")];
  roleRoute = false;
  refuse = { "revoke a": 500 };
  view = mountView(panel());
  await ready();
  await chooseRole("Can view");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Refused by the test server."));
  await ready();
  expect(links.map((l) => [l.id, l.role])).toEqual([["a", "edit"]]);
  expect(general()).toContain("Can edit");
  expect(state.copied).toEqual([]);
});

it("„Only people invited“: ein Link, der sich nicht widerrufen lässt, hält die anderen nicht offen und wird nicht als zu gemeldet", async () => {
  links = [link("a"), link("b")];
  refuse = { "revoke a": 500 };
  view = mountView(panel());
  await ready();
  await chooseMode("Anyone with the link", "Only people invited");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Refused by the test server."));
  await ready();
  expect(links.map((l) => l.id)).toEqual(["a"]);
  expect(general()).toContain("Anyone with the link");
  expect(status()).not.toContain("Only invited people");
});

it("Lässt sich der Stand nach einem Fehler nicht lesen, sagt das Panel, dass ein Teil geschehen sein kann", async () => {
  links = [link("a"), link("b")];
  refuse = { "role b": 500 };
  view = mountView(panel());
  await ready();
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => { const r = await real(input, init); if (input.endsWith("/b/role")) readable = false; return r; });
  await chooseRole("Can view");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Part of the change may have been made"));
});

it("Kommt auf „Invite“ keine Antwort, meint der nächste Klick dieselbe Einladung; danach ist es eine neue", async () => {
  view = mountView(panel());
  await ready();
  const invite = async (count: number) => {
    view!.type("Invite", "Mia");
    await vi.waitFor(() => expect(view!.maybeButton("Invite")?.disabled).toBe(false));
    view!.press("Invite");
    await vi.waitFor(() => { expect(ops.length).toBe(count); expect(copy()?.disabled).toBe(false); });
  };
  lost = 1;
  await invite(1);
  expect(document.body.textContent).toContain("Can't reach the server");
  await invite(2);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Invite link for Mia copied."));
  await invite(3);
  expect(ops[0]).toMatch(/^[\w-]{16,64}$/);
  expect(ops[1]).toBe(ops[0]);
  expect(ops[2]).not.toBe(ops[0]);
});
