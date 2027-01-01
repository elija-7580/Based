// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { OBJECT_TYPES } from "@based/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contactRows, matchScore, objectDirectory, objectSourceTypes, objectsChanged, registerObjectSource, resetObjectDirectory } from "./objectDirectory.js";
import { OBJECTS_WITHOUT_SOURCE, registerBuiltinObjectSources } from "./objectSources.js";
import { readObjectAttr } from "./objects.js";
import type { StoreClient } from "../worker/client.js";

afterEach(() => resetObjectDirectory());

describe("object contract (Etappe 3)", () => {
  it("every kind of thing is either findable with @ or says why not", () => {
    const off = registerBuiltinObjectSources({ getState: () => ({}), subscribe: () => () => undefined, subscribeObjects: () => () => undefined } as unknown as StoreClient);
    const covered = new Set([...objectSourceTypes(), ...Object.keys(OBJECTS_WITHOUT_SOURCE)]);
    expect(OBJECT_TYPES.filter((t) => !covered.has(t))).toEqual([]);
    expect(objectSourceTypes().filter((t) => t in OBJECTS_WITHOUT_SOURCE)).toEqual([]);
    off();
  });

  it("files and folders share one drive snapshot (each one redraws the app)", async () => {
    const driveSnapshot = vi.fn(async () => ({ files: [{ id: "f1", name: "Seeds.pdf" }], folders: [{ id: "d1", name: "Seeds" }] }));
    const off = registerBuiltinObjectSources({ getState: () => ({}), subscribe: () => () => undefined, subscribeObjects: () => () => undefined,
      customers: async () => ({ people: [], companies: [] }), calls: async () => [], agents: async () => [], chatList: async () => [], agentSnapshot: async () => ({ projects: [], runs: [] }), driveSnapshot,
    } as unknown as StoreClient);
    expect((await objectDirectory(() => undefined).search("seeds")).map((h) => h.link).sort()).toEqual(["based://file/f1", "based://folder/d1"]);
    expect(driveSnapshot).toHaveBeenCalledTimes(1);
    off();
  });

  it("finds things of every kind and mentions them by their one address", async () => {
    registerObjectSource({ type: "person", list: async () => [{ id: "c1", title: "Anna Berg", detail: "Acme" }, { id: "c2", title: "Ben Kurz" }] });
    registerObjectSource({ type: "call", list: async () => [{ id: "k1", title: "Weekly with Anna" }] });
    const dir = objectDirectory(() => undefined);
    const hits = await dir.search("anna");
    expect(hits.map((h) => h.link)).toEqual(["based://person/c1", "based://call/k1"]);
    expect(hits[0]).toMatchObject({ title: "Anna Berg", noun: "Person", detail: "Acme" });
    expect(dir.get("based://person/c1")?.title).toBe("Anna Berg");
  });

  it("archived people and companies are not suggested, but mentions of them keep their name and home", async () => {
    const overview = {
      people: [{ id: "p1", name: "Anna Archived", archived: true }, { id: "p2", name: "Anna Active", archived: false }],
      companies: [{ id: "c1", name: "Anna Inc", domains: [], archived: true }], pipelines: [],
    };
    const off = registerBuiltinObjectSources({ getState: () => ({}), subscribe: () => () => undefined, subscribeObjects: () => () => undefined,
      customers: async () => overview, calls: async () => [], chatList: async () => [], agentSnapshot: async () => ({ projects: [], runs: [] }), driveSnapshot: async () => ({ files: [], folders: [] }),
    } as unknown as StoreClient);
    const dir = objectDirectory(() => undefined);
    const people = async (q: string) => (await dir.search(q)).map((h) => h.link).filter((l) => /person|company/.test(l));
    expect(await people("")).toEqual(["based://person/p2"]);
    expect(await people("a")).toEqual(["based://person/p2"]);
    // sie sind auch Datenbankzeilen: die Seitensuche darf sie nicht durch die Hintertür anbieten
    expect(["p1", "p2", "c1"].filter((id) => dir.hidden!(id))).toEqual(["p1", "c1"]);
    expect(dir.get("based://person/p1")?.title).toBe("Anna Archived");
    expect([...(await contactRows(new Set(["p1", "c1"]), 0)).keys()].sort()).toEqual(["c1", "p1"]);
    off();
  });

  it("shows one thing of each kind before typing", async () => {
    registerObjectSource({ type: "person", list: async () => [{ id: "c1", title: "Anna" }, { id: "c2", title: "Ben" }] });
    registerObjectSource({ type: "file", list: async () => [{ id: "f1", title: "Offer.pdf" }] });
    const hits = await objectDirectory(() => undefined).search("");
    expect(hits.map((h) => h.link)).toEqual(["based://person/c1", "based://file/f1"]);
  });

  it("loads an unknown title in the background and tells the editor", async () => {
    const list = vi.fn(async () => [{ id: "k1", title: "Kickoff" }]);
    registerObjectSource({ type: "call", list });
    const dir = objectDirectory(() => undefined);
    const changed = vi.fn();
    dir.subscribe!(changed);
    expect(dir.get("based://call/k1")).toBeUndefined();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(dir.get("based://call/k1")?.title).toBe("Kickoff");
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("after a change the next search reads again and mentions on screen get the new name", async () => {
    let people = [{ id: "c1", title: "Ben" }];
    registerObjectSource({ type: "person", list: async () => people });
    const dir = objectDirectory(() => undefined);
    await dir.search("ben");
    people = [{ id: "c1", title: "Benjamin" }, { id: "c2", title: "Lena" }];
    expect(await dir.search("lena")).toEqual([]);
    objectsChanged(["person"]);
    expect((await dir.search("lena")).map((h) => h.link)).toEqual(["based://person/c2"]);
    people = [{ id: "c1", title: "Benny" }];
    objectsChanged(["person"]);
    const changed = vi.fn();
    dir.subscribe!(changed);
    expect(dir.get("based://person/c1")?.title).toBe("Benjamin");
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(dir.get("based://person/c1")?.title).toBe("Benny");
  });

  it("large sources search themselves and only from two letters", async () => {
    const search = vi.fn(async (q: string) => [{ id: "<m1>", title: `Re: ${q}` }]);
    registerObjectSource({ type: "mail", search });
    const dir = objectDirectory(() => undefined);
    expect(await dir.search("a")).toEqual([]);
    expect((await dir.search("offer")).map((h) => h.link)).toEqual(["based://mail/%3Cm1%3E"]);
  });

  it("a failing source does not hide the others", async () => {
    registerObjectSource({ type: "person", list: async () => { throw new Error("offline"); } });
    registerObjectSource({ type: "file", list: async () => [{ id: "f1", title: "Plan" }] });
    expect((await objectDirectory(() => undefined).search("pl")).map((h) => h.title)).toEqual(["Plan"]);
  });

  it("ranks title starts before word starts before anywhere", () => {
    expect(matchScore({ id: "1", title: "Anna" }, "an")).toBe(4);
    expect(matchScore({ id: "1", title: "Call with Anna" }, "an")).toBe(3);
    expect(matchScore({ id: "1", title: "Joanna" }, "an")).toBe(2);
    expect(matchScore({ id: "1", title: "X", detail: "Acme Anna" }, "an")).toBe(1);
  });

  it("findet wie bei Seiten ohne Umlaute, in anderer Reihenfolge und mit einem Tippfehler", async () => {
    registerObjectSource({ type: "folder", list: async () => [{ id: "1", title: "Verträge" }, { id: "2", title: "Straßenplan" }] });
    registerObjectSource({ type: "file", list: async () => [{ id: "3", title: "Übergabe Protokoll.md" }] });
    const dir = objectDirectory(() => undefined);
    const find = async (q: string) => (await dir.search(q)).map((h) => h.title);
    expect(await find("vertrage")).toEqual(["Verträge"]);
    expect(await find("Vertraege")).toEqual(["Verträge"]);
    expect(await find("strasse")).toEqual(["Straßenplan"]);
    expect(await find("protokoll ubergabe")).toEqual(["Übergabe Protokoll.md"]);
    expect(await find("protokol")).toEqual(["Übergabe Protokoll.md"]);
    expect(await find("protkoll")).toEqual(["Übergabe Protokoll.md"]);
    expect(await find("xyz")).toEqual([]);
  });

  it("a mention chip carries the full address and gets the menu of its kind", () => {
    expect(readObjectAttr("based://person/c1")).toEqual({ type: "person", id: "c1" });
  });
});

it("reports unavailable sources alongside good hits and retries immediately", async () => {
  const unavailable = vi.fn();
  const list = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([{ id: "1", title: "Test" }]);
  registerObjectSource({ type: "person", list });
  registerObjectSource({ type: "call", list: async () => [{ id: "2", title: "Testing" }] });
  const dir = objectDirectory(() => undefined);
  expect(await dir.search("test", unavailable)).toHaveLength(1);
  expect(unavailable).toHaveBeenCalledWith("person");
  expect(await dir.search("test", unavailable)).toHaveLength(2);
});

describe("Quick Find under load", () => {
  it("publishes local matches before mail completes, then ranks all sources together", async () => {
    const local = [{ id: "1", title: "Team notes" }];
    let finish!: (value: typeof local) => void;
    const mail = new Promise<typeof local>(resolve => { finish = resolve; });
    registerObjectSource({ type: "person", list: async () => local });
    registerObjectSource({ type: "mail", search: async () => mail });
    const early = vi.fn();
    const result = objectDirectory(() => undefined).search("notes", undefined, early);
    await vi.waitFor(() => expect(early).toHaveBeenCalledWith([expect.objectContaining({ title: "Team notes" })]));
    finish([{ id: "2", title: "Notes from Kim" }]);
    expect((await result).map(h => h.title)).toEqual(["Notes from Kim", "Team notes"]);
  });

  it("does not publish a stale query after cancellation", async () => {
    const cancel = new AbortController();
    const early = vi.fn();
    registerObjectSource({ type: "person", list: async () => [{ id: "1", title: "Anna" }] });
    registerObjectSource({ type: "mail", search: async () => [{ id: "2", title: "Anna" }] });
    const request = objectDirectory(() => undefined).search("an", undefined, early, cancel.signal);
    cancel.abort();
    expect(await request).toEqual([]);
    expect(early).not.toHaveBeenCalled();
  });

  it("matches full stable sorting across sources, title ties and delimiters", async () => {
    const names = ["Ann", "JoAnn", "Ann X", "Team-Ann", "Ann.x", "Ann_Ann", "Johann.Ann", "ann@team", "Other"];
    const sources = ["person", "file"].map(type => {
      const entries = Array.from({ length: 600 }, (_, i) => ({ id: type + i, title: names[i % names.length]!, detail: "Team Ann" }));
      registerObjectSource({ type, list: async () => entries });
      return entries;
    });
    for (const q of ["ann", "ann.", "team ann", "nn", "x", ".an", "absent"]) {
      const expected = sources.flat().map(e => {
        const t = e.title.toLowerCase();
        const score = t.startsWith(q) ? 4 : t.split(/[\s\-_.@]+/).some(w => w.startsWith(q)) ? 3
          : t.includes(q) ? 2 : e.detail.toLowerCase().includes(q) ? 1 : 0;
        return { ...e, score };
      }).filter(h => h.score).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, 8);
      const hits = await objectDirectory(() => undefined).search(q);
      expect(hits.map(h => h.link.split("/").at(-1))).toEqual(expected.map(h => h.id));
    }
  });

  it("M207: ein Lauf von heute steht mit dem heutigen Tag da", async () => {
    const now = Date.now(), seconds = now / 1000 - 978_307_200;
    const off = registerBuiltinObjectSources({ getState: () => ({}), subscribe: () => () => undefined, subscribeObjects: () => () => undefined,
      customers: async () => ({ people: [], companies: [] }), calls: async () => [], agents: async () => [{ id: "r1", title: "Water the seeds", updatedAt: seconds }], chatList: async () => [],
      agentSnapshot: async () => ({ projects: [], runs: [] }), driveSnapshot: async () => ({ files: [], folders: [] }),
    } as unknown as StoreClient);
    const run = (await objectDirectory(() => undefined).search("water")).find((h) => h.link === "based://run/r1");
    expect(run?.detail).toBe(new Date(now).toLocaleDateString(undefined, { day: "numeric", month: "short" }));
    off();
  });
});

it("only stable Based events appear, with an all-day label and no device-only IDs", async () => {
  const startMs = new Date(2028, 1, 17, 9).getTime();
  const off = registerBuiltinObjectSources({
    getState: () => ({}), subscribe: () => () => undefined, subscribeObjects: () => () => undefined,
    agents: async () => ["workspace:42", "device:17", "caldav:12", undefined, "", "workspace:", "workspace: ", "workspace:42:rev", "workspace:42@invalid"].map(id => ({ id, title: "Lunora", startMs, allDay: true })),
  } as unknown as StoreClient);
  try {
    const hits = await objectDirectory(() => undefined).search("lunora", undefined, undefined, undefined, { type: "event", titleOnly: false });
    expect(hits).toMatchObject([{ title: "Lunora", link: "based://event/workspace%3A42", detail: expect.stringContaining("All day") }]);
  } finally { off(); }
});

it("title-only file search ignores a folder match, and other kinds cannot crowd files out", async () => {
  registerObjectSource({ type: "file", list: async () => [
    { id: "1", title: "Lunora.pdf" }, { id: "2", title: "Minutes.pdf", detail: "Lunora" },
  ] });
  const unrelated = vi.fn(async () => Array.from({ length: 10 }, (_, n) => ({ id: String(n), title: "Lunora" })));
  registerObjectSource({ type: "person", list: unrelated });
  const dir = objectDirectory(() => undefined);
  const hits = await dir.search("lunora", undefined, undefined, undefined, { type: "file", titleOnly: true });
  expect(hits.map(h => h.title)).toEqual(["Lunora.pdf"]);
  expect(unrelated).not.toHaveBeenCalled();
});
