// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein falsches Notion auf diesem Rechner: die erfundene Welt des Kerns als HTTP-Server samt Dateien. Für den Durchlauf
// der echten Befehle (Prozess, Token aus der Umgebung, fetch) ohne Netz.
//   node --import tsx test/fake-notion.ts ORDNER [Seiten]   Export schreiben und Server starten
import { createServer, type Server } from "node:http";
import { writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { crc32, type JSONValue } from "@based/core";
import { IDS, bigWorld, smallWorld, uid, type World } from "../../../packages/core/test/fixtures/hybrid-world.js";

export const TOKEN = "ntn_test_only_0123456789";

/** Einfarbiges PNG mit Verlauf, damit man auf dem Bildschirmfoto etwas erkennt. */
export function png(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * (width * 3 + 1) + 1 + x * 3, f = 0.5 + x / width / 2;
    rows[at] = r * f; rows[at + 1] = g * f; rows[at + 2] = b * f;
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** Die kleine Welt mit Titelbild, Icons, Farben, langer Seite, Formel, Rollup und einem Block, den die API nicht hergibt. */
export function richWorld(files: string): World {
  const w = smallWorld();
  const file = (name: string): JSONValue => ({ type: "file", file: { url: `${files}/${name}?X-Amz-Signature=x` } });
  const home = w.pages.get(IDS.HOME)!, spec = w.pages.get(IDS.SPEC)!, notes = w.pages.get(IDS.NOTES)!;
  home.icon = { type: "emoji", emoji: "🏡" };
  home.cover = file("cover.png");
  spec.icon = { type: "emoji", emoji: "📐" };
  notes.cover = file("gone.png");
  // „Notes“ ist nach dem Export bearbeitet und kommt über die API: Farben, Spalten, Callout, unbekannter Block.
  notes.edited = "2026-11-03T08:00:00.000Z";
  const rich = (content: string, color = "default"): JSONValue => [{ type: "text", plain_text: content, href: null, text: { content }, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color } }];
  let n = 0;
  const id = () => uid(0xc0, ++n);
  const p = (text: string, color?: string) => ({ t: "raw" as const, id: id(), type: "paragraph", body: { rich_text: rich(text, color), color: "default" } });
  notes.body = [
    { t: "raw", id: id(), type: "heading_2", body: { rich_text: rich("Colours and columns"), color: "default", is_toggleable: false } },
    p("A red sentence from the invented world.", "red"),
    { t: "raw", id: id(), type: "column_list", body: {}, children: [
      { t: "raw", id: id(), type: "column", body: {}, children: [p("Left column")] },
      { t: "raw", id: id(), type: "column", body: {}, children: [p("Right column", "blue")] },
    ] },
    { t: "raw", id: id(), type: "callout", body: { rich_text: rich("A callout with an icon"), icon: { type: "emoji", emoji: "💡" }, color: "yellow_background" } },
    { t: "raw", id: id(), type: "image", body: { type: "file", file: { url: `${files}/picture.png?X-Amz-Signature=y` }, caption: rich("An invented picture") } },
    { t: "raw", id: id(), type: "ai_block", body: {} },
  ];
  spec.body = [...Array.from({ length: 60 }, (_, i) => ({ t: "p" as const, id: id(), text: `Paragraph ${i + 1} of a long invented page, so that the screenshot has to grow.` })), ...spec.body];
  const tasks = w.databases.get(IDS.TASKS)!, people = w.databases.get(IDS.PEOPLE)!;
  tasks.properties.Label = { id: "lb", name: "Label", type: "formula", formula: { expression: "if(prop(\"Done\"), \"finished\", \"open\")" } };
  people.properties.Tasks = { id: "tk", name: "Tasks", type: "relation", relation: { data_source_id: IDS.TASKS_DS, type: "single_property", single_property: {} } };
  people.properties["Done tasks"] = { id: "ru", name: "Done tasks", type: "rollup", rollup: { relation_property_id: "tk", relation_property_name: "Tasks", rollup_property_id: "dn", rollup_property_name: "Done", function: "checked" } };
  w.pages.get(IDS.ADA)!.values = { Tasks: { id: "tk", type: "relation", relation: [{ id: IDS.T1 }], has_more: false } };
  return w;
}

export interface FakeNotion { server: Server; api: string; requests: { method: string; path: string }[]; close(): void }

export async function startFakeNotion(world: (files: string) => World, port = 0): Promise<FakeNotion & { world: World }> {
  const requests: FakeNotion["requests"] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => void (async () => {
      const u = new URL(req.url ?? "/", "http://x");
      requests.push({ method: req.method ?? "", path: u.pathname });
      if (u.pathname.startsWith("/files/")) {
        if (req.headers.authorization !== undefined) { res.writeHead(500).end("credentials must not reach the file host"); return; }
        if (u.pathname.includes("gone")) { res.writeHead(403).end(); return; }
        res.writeHead(200, { "content-type": "image/png" }).end(u.pathname.includes("cover") ? png(1500, 400, [90, 140, 220]) : png(900, 500, [230, 150, 70]));
        return;
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401).end(JSON.stringify({ code: "unauthorized", message: "API token is invalid." })); return; }
      if (u.pathname === "/v1/users/me") { res.writeHead(200).end(JSON.stringify({ object: "user", type: "bot" })); return; }
      const body = Buffer.concat(chunks).toString("utf8");
      const r = await fake.transport.send(req.method ?? "GET", "http://x" + (req.url ?? "/"), {}, body === "" ? undefined : body);
      res.writeHead(r.status, { "content-type": "application/json" }).end(Buffer.from(r.body));
    })());
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const w = world(origin + "/files");
  const fake = { transport: w.transport() };
  return { server, world: w, api: origin + "/v1", requests, close: () => { server.closeAllConnections(); server.close(); } };
}

if (process.argv[1]?.endsWith("fake-notion.ts")) {
  const [dir, pages] = process.argv.slice(2);
  const fake = await startFakeNotion((files) => (pages ? bigWorld(Number(pages)) : richWorld(files)), 4399);
  writeFileSync(join(dir!, "Export.zip"), fake.world.zip());
  console.log(fake.api);
  setInterval(() => console.log(`${fake.requests.length} requests`), 30_000).unref();
}
