// BSD-235 Teil 2: Gast-Link lesen, Kennung, Ablage, /share/v1/me.
import { describe, expect, it, vi } from "vitest";
import { fetchGuestMe, guestID, guestIDFromSearch, guestStartPage, loadGuest, parseShareFragment, rememberGuest, watchGuestRevocation } from "./guest.js";
import { memoryKV, SecretStore } from "./secrets.js";

describe("Gast-Modus (BSD-235)", () => {
  it("parseShareFragment: Server mit Pfad, Unterseite, kaputte Eingaben", () => {
    const url = "https://based.example.com/base/s/bdl_SECRET123/page-1";
    expect(parseShareFragment("#/share/" + encodeURIComponent(url))).toEqual({ server: "https://based.example.com/base", secret: "bdl_SECRET123", page: "page-1" });
    expect(parseShareFragment("#/share/" + encodeURIComponent("http://127.0.0.1:9000/s/bdl_x"))).toEqual({ server: "http://127.0.0.1:9000", secret: "bdl_x" });
    expect(parseShareFragment("#/share/" + encodeURIComponent("javascript:alert(1)//s/x"))).toBeUndefined();
    expect(parseShareFragment("#/share/%E0%A4%A")).toBeUndefined();
    expect(parseShareFragment("#prefs-sync")).toBeUndefined();
    expect(parseShareFragment("#/share/" + encodeURIComponent("https://x.example/p/abc"))).toBeUndefined();
  });

  it("Kennung verrät das Geheimnis nicht; Ablage verschlüsselt und wieder lesbar", async () => {
    const cfg = { server: "https://x.example", secret: "bdl_TOPSECRET" };
    const id = await guestID(cfg);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(guestIDFromSearch(`?guest=${id}`)).toBe(id);
    expect(guestIDFromSearch("?guest=../x")).toBeUndefined();
    const kv = memoryKV();
    const vault = new SecretStore(kv);
    expect(await rememberGuest(vault, cfg)).toBe(id);
    expect(JSON.stringify([...kv.map.entries()].map(([k, v]) => [k, v instanceof Object && "data" in (v as object) ? "sealed" : v]))).not.toContain("TOPSECRET");
    expect(await loadGuest(vault, id)).toEqual(cfg);
    expect(await loadGuest(vault, "0000000000000000")).toBeUndefined();
  });

  it("fetchGuestMe: Token als Bearer, 401 = widerrufen, Netzfehler = undefined; Startseite", async () => {
    const cfg = { server: "https://x.example/", secret: "bdl_s" };
    const seen: string[] = [];
    const ok: typeof fetch = async (input, init) => {
      seen.push(`${String(input)} ${new Headers(init?.headers).get("authorization")}`);
      return new Response(JSON.stringify({ kind: "link", name: "Link", pages: [{ id: "p1", title: "Wiki", role: "edit" }] }), { status: 200 });
    };
    const me = await fetchGuestMe(cfg, ok);
    expect(seen).toEqual(["https://x.example/share/v1/me Bearer bdl_s"]);
    expect(me !== "revoked" && guestStartPage(cfg, me)).toBe("p1");
    expect(guestStartPage({ ...cfg, page: "sub" }, me === "revoked" ? undefined : me)).toBe("sub");
    expect(await fetchGuestMe(cfg, async () => Response.json({ error: "unauthorized" }, { status: 401 }))).toBe("revoked");
    expect(await fetchGuestMe(cfg, async () => { throw new TypeError("offline"); })).toBeUndefined();
  });
});

describe("Wer antwortet, ist nicht immer der Server", () => {
  const cfg = { server: "https://x.example", secret: "bdl_s" };
  it("eine Absage gilt nur vom Based-Server selbst, nicht von einem Proxy davor", async () => {
    for (const r of [new Response("404 page not found", { status: 404 }), new Response("<html>Forbidden</html>", { status: 403 }), new Response("", { status: 401 }), Response.json({ message: "No route" }, { status: 404 }), Response.json({ error: "no such host" }, { status: 404 })])
      expect(await fetchGuestMe(cfg, async () => r)).toBeUndefined();
    for (const r of [Response.json({ error: "unauthorized" }, { status: 401 }), Response.json({ error: "not found" }, { status: 404 })])
      expect(await fetchGuestMe(cfg, async () => r)).toBe("revoked");
  });
  it("eine Anmeldeseite mit HTTP 200 ist keine Auskunft", async () => {
    expect(await fetchGuestMe(cfg, async () => new Response("<html>Sign in</html>"))).toBeUndefined();
    expect(await fetchGuestMe(cfg, async () => Response.json({}))).toBeUndefined();
  });
  it("die Frage hat eine Frist", async () => {
    let signal: AbortSignal | null | undefined;
    await fetchGuestMe(cfg, async (_url, init) => { signal = init?.signal; throw new TypeError("offline"); });
    expect(signal).toBeInstanceOf(AbortSignal);
  });
  it("bei offener Seite zählt erst die zweite Absage", async () => {
    vi.useFakeTimers();
    let left = 1, revoked = 0;
    const fetcher = (async () => left-- > 0 ? Response.json({ error: "unauthorized" }, { status: 401 }) : Response.json({ pages: [] })) as unknown as typeof fetch;
    const w = watchGuestRevocation(cfg, () => { revoked++; }, { intervalMs: 60_000, fetcher, events: new EventTarget() });
    w.poke();
    await vi.advanceTimersByTimeAsync(5000);
    expect(revoked).toBe(0);
    left = 2;
    w.poke();
    await vi.advanceTimersByTimeAsync(5000);
    expect(revoked).toBe(1);
    vi.useRealTimers();
  });
});

describe("BSD-282: endgültig löschen im Gast-Modus", () => {
  it("nur mit „Full access“; unbekannte Rolle zählt als „Can edit“", async () => {
    const { mayDeleteForever, setGuestAccess } = await import("./guest.js");
    expect(mayDeleteForever()).toBe(true); // Besitzer
    setGuestAccess({ pages: [{ id: "a", title: "A", role: "edit" }] });
    expect(mayDeleteForever()).toBe(false);
    setGuestAccess(undefined);
    expect(mayDeleteForever()).toBe(false);
    setGuestAccess({ pages: [{ id: "a", title: "A", role: "edit" }, { id: "b", title: "B", role: "full" }] });
    expect(mayDeleteForever()).toBe(true);
  });
});

describe("BSD-235: nur lesen bei „Can view“/„Can comment“", () => {
  it("nächste geteilte Seite nach oben entscheidet; ohne Gast/Rolle oder ohne Treffer: bearbeiten", async () => {
    const { guestMayEdit, setGuestAccess } = await import("./guest.js");
    const parents: Record<string, string> = { child: "viewed", grand: "child", row: "edited" };
    const parentOf = (id: string) => parents[id];
    setGuestAccess({ pages: [{ id: "viewed", title: "V", role: "view" }, { id: "edited", title: "E", role: "edit" }, { id: "c", title: "C", role: "comment" }] });
    expect(guestMayEdit("viewed", parentOf)).toBe(false);
    expect(guestMayEdit("grand", parentOf)).toBe(false);
    expect(guestMayEdit("c", parentOf)).toBe(false);
    expect(guestMayEdit("row", parentOf)).toBe(true);
    expect(guestMayEdit("elsewhere", parentOf)).toBe(true);
    // Unterseite mit eigener Freigabe „edit“ unter einer „view“-Seite: die nähere gilt
    setGuestAccess({ pages: [{ id: "viewed", title: "V", role: "view" }, { id: "child", title: "C", role: "full" }] });
    expect(guestMayEdit("grand", parentOf)).toBe(true);
    setGuestAccess(undefined);
    expect(guestMayEdit("viewed", parentOf)).toBe(true);
  });
});

describe("Widerruf während der Gast offen ist (BSD-235 Teil 3)", () => {
  it("prüft im Takt und bei Ereignissen; ruft onRevoked genau einmal; Netzfehler zählen nicht", async () => {
    vi.useFakeTimers();
    let status = 200;
    let fail = false;
    const calls: string[] = [];
    const fetcher = (async (url: string) => {
      calls.push(url);
      if (fail) throw new TypeError("offline");
      return new Response(JSON.stringify(status === 200 ? { role: "edit", pages: [] } : { error: "unauthorized" }), { status });
    }) as unknown as typeof fetch;
    const events = new EventTarget();
    let revoked = 0;
    const w = watchGuestRevocation({ server: "https://s.example", secret: "bdl_x" }, () => { revoked++; }, { intervalMs: 1000, fetcher, events });
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);
    expect(revoked).toBe(0);
    fail = true;
    events.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(revoked).toBe(0);
    fail = false;
    status = 403;
    w.poke();
    await vi.advanceTimersByTimeAsync(1500);
    expect(revoked).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    events.dispatchEvent(new Event("focus"));
    expect(revoked).toBe(1);
    expect(calls).toHaveLength(4);
    vi.useRealTimers();
  });

  it("Seitenkopf des Gastes: wessen Seite, welche Rolle – die der nächsten geteilten Seite nach oben", async () => {
    const { guestHome, guestNotice, guestRole, guestWorkspaceName, setGuestAccess } = await import("./guest.js");
    const parents: Record<string, string> = { sub: "root", deep: "sub" };
    const parentOf = (id: string) => parents[id];
    setGuestAccess({ workspace: " Northwind Studio ", pages: [{ id: "root", title: "Offer", role: "comment" }, { id: "deep", title: "Deep", role: "edit" }] }, "root");
    expect(guestHome()).toBe("root");
    expect(guestWorkspaceName()).toBe("Northwind Studio");
    expect(guestRole("sub", parentOf)).toBe("comment");
    expect(guestRole("deep", parentOf)).toBe("edit");
    expect(guestRole("elsewhere", parentOf)).toBeUndefined();
    expect(guestNotice(guestRole("sub", parentOf))).toBe("Shared by Northwind Studio · Can comment");
    expect(guestNotice("view")).toBe("Shared by Northwind Studio · Can view");
    expect(guestNotice("full")).toBe("Shared by Northwind Studio · Full access");
    // Älterer Server (nennt den Workspace nicht) oder Rolle unbekannt: kein erfundener Name, keine erfundene Rolle.
    setGuestAccess({ pages: [{ id: "root", title: "Offer", role: "edit" }] });
    expect(guestHome()).toBeUndefined();
    expect(guestNotice(guestRole("root", parentOf))).toBe("Shared with you · Can edit");
    setGuestAccess(undefined);
    expect(guestNotice(guestRole("root", parentOf))).toBe("Shared with you");
  });

  it("der Weg hinaus lässt `?guest=` fallen", async () => {
    const { leaveGuest } = await import("./guest.js");
    const seen: string[] = [];
    leaveGuest({ pathname: "/app/", replace: (to: string | URL) => { seen.push(String(to)); } });
    expect(seen).toEqual(["/app/"]);
  });
  it("ein gültiger Link bleibt beim Löschen und Wiederherstellen offen, ein entzogenes Nutzerrecht nicht", async () => {
    const { guestAccessChange, setGuestAccess } = await import("./guest.js");
    const page = { id: "p", title: "Plan", role: "edit" };
    setGuestAccess({ kind: "link", pages: [page] });
    expect(guestAccessChange({ kind: "link", pages: [] })).toBeUndefined();
    expect(guestAccessChange({ kind: "link", pages: [page] })).toBeUndefined();
    expect(guestAccessChange({ kind: "link", pages: [{ ...page, role: "view" }] })).toContain("Can view");
    setGuestAccess({ kind: "user", pages: [page] });
    expect(guestAccessChange({ kind: "user", pages: [] })).toBeDefined();
    setGuestAccess(undefined);
  });
  it("Rollenwechsel bei offener Seite: ein Satz für den Gast, der das Neuladen überlebt; gleiche Rolle = nichts", async () => {
    const { guestAccessChange, keepGuestNotice, setGuestAccess, takeGuestNotice } = await import("./guest.js");
    const page = (role: string) => ({ id: "root", title: "Offer", role });
    setGuestAccess({ pages: [page("edit")] }, "root");
    expect(guestAccessChange({ pages: [page("edit")] })).toBeUndefined();
    expect(guestAccessChange({ pages: [page("view")] })).toBe("The owner changed your access to “Can view”.");
    expect(guestAccessChange({ pages: [page("edit"), { id: "other", title: "More", role: "comment" }] })).toBe("The owner changed what this link can do.");
    // Rolle beim Start unbekannt (Server nicht erreichbar): kein Vergleich, kein Neuladen in Schleife
    setGuestAccess(undefined);
    expect(guestAccessChange({ pages: [page("view")] })).toBeUndefined();
    const kv = new Map<string, string>();
    const store = { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => { kv.set(k, v); }, removeItem: (k: string) => { kv.delete(k); } };
    keepGuestNotice("The owner changed your access to “Can view”.", store);
    expect(takeGuestNotice(store)).toBe("The owner changed your access to “Can view”.");
    expect(takeGuestNotice(store)).toBeUndefined();
  });

  it("bleibt der Gast nach dem Wechsel auf der Seite, gilt die neue Rolle sofort, auch ohne geteilte Seite (#978)", async () => {
    const { changeGuestRoles, guestAccessChange, guestKnownTitle, guestMayEdit, guestRole, mayDeleteForever, setGuestAccess } = await import("./guest.js");
    const page = (role: string) => ({ id: "root", title: "Offer", role });
    const parentOf = (id: string) => (id === "child" ? "root" : undefined);
    setGuestAccess({ pages: [page("full")] }, "root");
    expect(guestMayEdit("child", parentOf)).toBe(true);
    changeGuestRoles([page("view")]);
    expect([guestMayEdit("child", parentOf), guestRole("child", parentOf), mayDeleteForever()]).toEqual([false, "view", false]);
    expect(guestKnownTitle("root")).toBe("Offer");
    // Derselbe Stand fragt nicht noch einmal, der nächste Wechsel schon.
    expect(guestAccessChange({ pages: [page("view")] })).toBeUndefined();
    expect(guestAccessChange({ pages: [page("edit")] })).toContain("Can edit");
    // Link widerrufen: nichts ist mehr geteilt, also auch nichts mehr zu bearbeiten – auch wenn die Rolle beim Start unbekannt war.
    for (const start of [{ pages: [page("edit")] }, undefined]) {
      setGuestAccess(start, "root");
      expect(guestMayEdit("child", parentOf)).toBe(true);
      changeGuestRoles([]);
      expect([guestMayEdit("child", parentOf), guestMayEdit("elsewhere", parentOf)]).toEqual([false, false]);
    }
    // Ein neuer Start zählt wieder wie immer.
    setGuestAccess(undefined);
    expect(guestMayEdit("child", parentOf)).toBe(true);
  });

  it("watchGuestRevocation meldet jede gültige Antwort an onAccess", async () => {
    vi.useFakeTimers();
    const me = { kind: "link", name: "Guest", pages: [{ id: "root", title: "Offer", role: "view" }], guestApp: true };
    const fetcher = (async () => new Response(JSON.stringify(me), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    const seen: string[] = [];
    const w = watchGuestRevocation({ server: "https://s.example", secret: "bdl_x" }, () => { seen.push("revoked"); }, { intervalMs: 1000, fetcher, events: new EventTarget(), onAccess: (m) => { seen.push(m.pages[0]?.role ?? "?"); } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen).toEqual(["view"]);
    w.stop();
    vi.useRealTimers();
  });
});
