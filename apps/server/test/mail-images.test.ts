// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bilder einer Mail über den Server (POST /mail/v1/images): nur https, nur Bildtypen, gedeckelt, einmal geholt.
import { httpMailApi } from "@based/brain/mail";
import { afterEach, describe, expect, it } from "vitest";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { MAIL_IMAGE_BYTES, mailImageLoader } from "../src/mail/images.js";
import { guardedGet } from "../src/web-research.js";
import { auth, startApp, TOKEN } from "./helpers.js";

const PNG = Buffer.from("iVBORw0KGgo=", "base64");
const answers: Record<string, { status?: number; contentType: string; body: Buffer }> = {
  "https://n.example/a.png": { contentType: "image/png", body: PNG },
  "https://n.example/page": { contentType: "text/html; charset=utf-8", body: Buffer.from("<html>") },
  "https://n.example/vector.svg": { contentType: "image/svg+xml", body: Buffer.from("<svg/>") },
  "https://n.example/gone.png": { status: 404, contentType: "image/png", body: PNG },
  "https://n.example/huge.jpg": { contentType: "image/jpeg", body: Buffer.alloc(MAIL_IMAGE_BYTES + 1) },
};
function getter() {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const a = answers[url];
    if (!a) throw new Error("unreachable");
    return { status: a.status ?? 200, contentType: a.contentType, body: a.body };
  };
  return { asked, get };
}

let apps: { close: () => Promise<void> }[] = [];
afterEach(async () => { for (const a of apps) await a.close(); apps = []; });

describe("Bilder einer Mail über den Server", () => {
  it("holt nur https-Bilder, lässt alles andere ohne Daten und fragt jede Adresse nur einmal an", async () => {
    const { asked, get } = getter();
    let now = 1_000;
    const load = mailImageLoader(get, () => now);
    const urls = ["https://n.example/a.png", "http://n.example/a.png", "https://user:pw@n.example/a.png", "not a url", "https://n.example/page", "https://n.example/vector.svg", "https://n.example/gone.png", "https://n.example/huge.jpg", "https://n.example/missing.png", "https://n.example/a.png"];
    const out = await load(urls);
    expect(out.map((i) => i.url)).toEqual([...new Set(urls)]);
    expect(out.filter((i) => i.data)).toEqual([{ url: "https://n.example/a.png", type: "image/png", data: PNG.toString("base64") }]);
    // http, Zugangsdaten und Unsinn gehen gar nicht erst ins Netz
    expect(asked.some((u) => u.startsWith("http://") || u.includes("user:pw") || u === "not a url")).toBe(false);
    // Eine Umleitung von https auf http zählt nicht
    const hop = mailImageLoader(async () => ({ url: "http://n.example/a.png", status: 200, contentType: "image/png", body: PNG }));
    expect(await hop(["https://n.example/a.png"])).toEqual([{ url: "https://n.example/a.png" }]);
    // Ein unterwegs abgebrochenes Bild zählt nicht und wird nicht gemerkt
    let half = true;
    const cut = mailImageLoader(async () => ({ status: 200, contentType: "image/png", body: PNG, ...(half ? { truncated: true } : {}) }));
    expect(await cut(["https://n.example/a.png"])).toEqual([{ url: "https://n.example/a.png" }]);
    half = false;
    expect((await cut(["https://n.example/a.png"]))[0]!.data).toBe(PNG.toString("base64"));
    // Der Standardweg prüft vor jedem Sprung: http wird gar nicht erst angefragt
    await expect(guardedGet("http://n.example/a.png", { httpsOnly: true })).rejects.toThrow(/https/);
    const before = asked.length;
    await load(["https://n.example/a.png"]);
    expect(asked).toHaveLength(before);
    now += 2 * 60 * 60 * 1000;
    await load(["https://n.example/a.png"]);
    expect(asked).toHaveLength(before + 1);
  });

  it("Route: nur für den Besitzer, geprüfte Eingabe, der Client aus @based/brain spricht denselben Vertrag", async () => {
    const { get } = getter();
    const app = await startApp({ mail: { transport: new FakeMailTransport(), imageGet: get } });
    apps.push(app);
    const api = httpMailApi({ url: app.url, token: TOKEN });
    expect(await api.images!(["https://n.example/a.png", "https://n.example/page"])).toEqual([
      { url: "https://n.example/a.png", type: "image/png", data: PNG.toString("base64") }, { url: "https://n.example/page" },
    ]);
    const post = (body: unknown, headers: Record<string, string> = auth) => fetch(app.url + "/mail/v1/images", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await post({ urls: ["https://n.example/a.png"] }, {})).status).toBe(401);
    expect((await post({ urls: [] })).status).toBe(400);
    expect((await post({ urls: Array.from({ length: 41 }, (_, i) => `https://n.example/${i}.png`) })).status).toBe(400);
    expect((await post({ urls: ["https://n.example/a.png"], extra: 1 })).status).toBe(400);
  });
});
