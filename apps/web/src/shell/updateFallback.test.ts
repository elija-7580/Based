import { describe, expect, it } from "vitest";
import { checkReleasesFallback, compareVersions, fallbackText, isMissingUpdateManifest, newestNextVersion, releaseLine } from "./updateFallback.js";

describe("updateFallback", () => {
  it("vergleicht Versionen numerisch", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBe(1);
    expect(compareVersions("0.1.5", "0.1.5")).toBe(0);
    expect(compareVersions("0.1", "0.1.1")).toBe(-1);
  });

  it("findet die neueste next-Version und ignoriert next-latest, Swift-Releases und Entwürfe", () => {
    expect(newestNextVersion([
      { tag_name: "next-latest" }, { tag_name: "v0.1.298" }, { tag_name: "next-0.1.5" }, { tag_name: "next-0.1.12" },
      { tag_name: "next-0.1.99", draft: true }, { tag_name: 3 },
    ])).toBe("0.1.12");
    expect(newestNextVersion([])).toBeUndefined();
  });

  it("Based Beta sucht nur in der eigenen Linie beta-v<version>, Based Next nur in next-<version>", async () => {
    const all = [{ tag_name: "next-0.1.155" }, { tag_name: "beta-v0.2.2" }, { tag_name: "beta-v0.2.10" }, { tag_name: "beta-latest" }];
    const beta = releaseLine("beta");
    expect(newestNextVersion(all, beta.tagPrefix)).toBe("0.2.10");
    expect(newestNextVersion(all, releaseLine("dev").tagPrefix)).toBe("0.1.155");
    expect(beta.downloadPage).toBe("https://basednotes.app/download");
    expect(releaseLine("dev").downloadPage).toBeNull();
    const ok = (async () => new Response(JSON.stringify(all), { status: 200 })) as unknown as typeof fetch;
    // 0.2.2 ist in der Beta-Linie nicht „älter als next-0.1.155“ und nicht „neuer“ – es zählt nur die eigene Linie.
    expect(await checkReleasesFallback("0.2.10", ok, beta.tagPrefix)).toEqual({ kind: "current" });
    expect(await checkReleasesFallback("0.2.2", ok, beta.tagPrefix)).toEqual({ kind: "newer", version: "0.2.10" });
  });

  it("Based Notes (stabil) sucht nur in stable-v<version>: ein neuerer Stand von Based Next ist kein Update", async () => {
    const all = [{ tag_name: "next-0.1.700" }, { tag_name: "beta-v0.2.16" }, { tag_name: "stable-v1.0.0" }, { tag_name: "stable-latest" }];
    const line = releaseLine("stable");
    expect(newestNextVersion(all, line.tagPrefix)).toBe("1.0.0");
    expect(newestNextVersion(all, releaseLine("dev").tagPrefix)).toBe("0.1.700");
    expect(newestNextVersion(all, releaseLine("beta").tagPrefix)).toBe("0.2.16");
    expect(fallbackText({ name: "Based Notes", version: "1.0.0" }, { kind: "unknown" }, line)).toContain("releases/tag/stable-latest");
  });

  it("erkennt die Meldung „kein Update-Kanal“", () => {
    expect(isMissingUpdateManifest("Could not fetch a valid release JSON from the remote")).toBe(true);
    expect(isMissingUpdateManifest("network unreachable")).toBe(false);
  });

  it("meldet eine neuere Version aus den Releases", async () => {
    const ok = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    expect(await checkReleasesFallback("0.1.5", ok([{ tag_name: "next-0.1.7" }]))).toEqual({ kind: "newer", version: "0.1.7" });
    expect(await checkReleasesFallback("0.1.7", ok([{ tag_name: "next-0.1.7" }]))).toEqual({ kind: "current" });
    const fail = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await checkReleasesFallback("0.1.5", fail)).toEqual({ kind: "unknown" });
  });
  it("BSD-573: Beta verweist nie auf eine GitHub-Release-Seite (dort gibt es seit BSD-553 keine DMG), sondern auf den Einladungslink", () => {
    const beta = releaseLine("beta");
    const app = { name: "Based Notes Beta", version: "0.2.2" };
    for (const text of [fallbackText(app, { kind: "newer", version: "0.2.10" }, beta), fallbackText(app, { kind: "unknown" }, beta)]) {
      expect(text).not.toMatch(/github\.com|releases/);
      expect(text).toContain("https://basednotes.app/download");
      expect(text).toContain("invitation email");
      expect(text).toContain("hello@basednotes.app");
      expect(text).toMatch(/\.$/);
    }
    expect(fallbackText(app, { kind: "newer", version: "0.2.10" }, beta)).toMatch(/^Based Notes Beta 0\.2\.10 is available \(you have 0\.2\.2\)\./);
  });

  it("verweist bei privaten Builds nur auf den internen Mac-Updater", async () => {
    const app = { name: "Based Next", version: "0.1.773" };
    const line = releaseLine("dev");
    const drafts = async () => Response.json([{ tag_name: "next-0.1.774", draft: true }]);
    const found = await checkReleasesFallback(app.version, drafts, line.tagPrefix);
    expect(found).toEqual({ kind: "unknown" });
    for (const kind of [{ kind: "unknown" }, { kind: "newer", version: "0.1.774" }] as const) {
      const text = fallbackText(app, kind, line);
      expect(text).toContain("Based Next 0.1.773");
      expect(text).toContain("private Mac updater");
      expect(text).not.toMatch(/https?:|next-latest|DMG|0\.1\.774|newest version|not set up/i);
    }
  });
});
