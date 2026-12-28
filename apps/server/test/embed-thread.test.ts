// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Das Embedding-Modell rechnet in einem eigenen Thread (src/embed-thread.ts): der Server antwortet, während der Index
// wächst, und ein abgebrochener Thread kostet weder Index noch Suche. Mit der echten Laufzeit und einem winzigen Modell.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, expect, it, vi } from "vitest";
import { createPage } from "@based/core";
import { Recall, type localModels } from "@based/brain";
import { createApp } from "../src/index.js";
import { TOKEN } from "./helpers.js";

/** 32 breit, je Token sin(Kennung × 1…32); daneben vier Produkte 700 × 700, damit ein Aufruf rund 100 ms rechnet. */
const MODEL = Buffer.from("CAg6vgYKHwoJaW5wdXRfaWRzEgFmIgRDYXN0KgkKAnRvGAGgAQIKFwoBZgoEbGFzdBIBdSIJVW5zcXVlZXplChMKAXUKA2hpZBIBZSIGRXhwYW5kCg8KAWUKAXcSAm0wIgNNdWwKDAoCbTASAXYiA1NpbgomCgFmEgRtZWFuIgpSZWR1Y2VNZWFuKg8KCGtlZXBkaW1zGACgAQIKFgoEbWVhbgoCc3ESAmEwIgZFeHBhbmQKFAoCYTAKAmEwEgJjMCIGTWF0TXVsChMKAmMwCgR0aW55EgJiMSIDTXVsChQKAmIxCgJhMBICYzEiBk1hdE11bAoTCgJjMQoEdGlueRICYjIiA011bAoUCgJiMgoCYTASAmMyIgZNYXRNdWwKEwoCYzIKBHRpbnkSAmIzIgNNdWwKFAoCYjMKAmEwEgJjMyIGTWF0TXVsChMKAmMzCgR0aW55EgJiNCIDTXVsCiUKAmI0EgJ6MCIKUmVkdWNlTWVhbioPCghrZWVwZGltcxgAoAECChIKAnowCgR0aW55EgF6IgNNdWwKHgoBdgoBehIRbGFzdF9oaWRkZW5fc3RhdGUiA0FkZBIBdCoUCAEQB0IEbGFzdEoI//////////8qIwgDEAdCA2hpZEoYAQAAAAAAAAABAAAAAAAAACAAAAAAAAAAKhoIAhAHQgJzcUoQvAIAAAAAAAC8AgAAAAAAACoOEAFCBHRpbnlKBGBCog0qigEIIBABQgF3SoABAACAPwAAAEAAAEBAAACAQAAAoEAAAMBAAADgQAAAAEEAABBBAAAgQQAAMEEAAEBBAABQQQAAYEEAAHBBAACAQQAAiEEAAJBBAACYQQAAoEEAAKhBAACwQQAAuEEAAMBBAADIQQAA0EEAANhBAADgQQAA6EEAAPBBAAD4QQAAAEJaHQoJaW5wdXRfaWRzEhAKDggHEgoKAxIBYgoDEgFzWiIKDmF0dGVudGlvbl9tYXNrEhAKDggHEgoKAxIBYgoDEgFzWiIKDnRva2VuX3R5cGVfaWRzEhAKDggHEgoKAxIBYgoDEgFzYikKEWxhc3RfaGlkZGVuX3N0YXRlEhQKEggBEg4KAxIBYgoDEgFzCgIIIEIECgAQEQ==", "base64");
const TOKENIZER = Buffer.from(JSON.stringify({
  added_tokens: ["<s>", "<pad>", "</s>", "<unk>"].map((content, id) => ({ id, content, special: true })),
  pre_tokenizer: { type: "Metaspace", replacement: "▁", add_prefix_space: true },
  post_processor: { type: "TemplateProcessing", single: [{ SpecialToken: { id: "<s>" } }, { Sequence: { id: "A" } }, { SpecialToken: { id: "</s>" } }] },
  model: { type: "Unigram", unk_id: 3, vocab: [["<s>", 0], ["<pad>", 0], ["</s>", 0], ["<unk>", 0], ["▁", -2], ...[..."abcdefghijklmnopqrstuvwxyz0123456789:"].map((c) => [c, -3])] },
}));

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

/** Server, dessen Modellordner das winzige Modell enthält. `workers`: die Threads, denen er ein Modell gab. `endAt`: Nachricht, nach der ihr Thread abbricht. */
function server(dir: string, retryMs = 20, endAt = 0) {
  const files = { "model.onnx": MODEL, "tokenizer.json": TOKENIZER };
  const spec: localModels.LocalModelSpec = { id: "tiny", purpose: "embeddings", name: "tiny", version: "1", license: "-", files: Object.entries(files).map(([path, b]) => ({ path, size: b.length, sha256: createHash("sha256").update(b).digest("hex") })) };
  for (const [path, b] of Object.entries(files)) {
    const to = join(dir, "models", spec.id, spec.version, path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, b);
  }
  const workers: Worker[] = [], post = Worker.prototype.postMessage;
  let sent = 0;
  vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (this: Worker, ...a) {
    if ((a[0] as { model?: unknown }).model) workers.push(this);
    post.apply(this, a);
    if (++sent === endAt) void this.terminate();
  });
  const app = createApp({ token: TOKEN, db: join(dir, "based.sqlite"), brain: { modelsDir: join(dir, "models"), indexFile: join(dir, "based.vectors"), pauseMs: 0, threads: 1, retryMs } });
  Object.assign(app.brain, { spec });
  return { app, workers };
}
const folder = () => { const dir = mkdtempSync(join(tmpdir(), "based-embed-")); cleanup.push(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const until = async (done: () => boolean | Promise<boolean>) => { for (let i = 0; i < 500 && !(await done()); i++) await new Promise((r) => setTimeout(r, 20)); expect(await done()).toBe(true); };

it("der Server antwortet, während der Index wächst", async () => {
  const { app } = server(folder());
  cleanup.push(() => app.close());
  for (let i = 0; i < 12; i++) createPage(app.pages.store, { title: `page ${i}` });
  await app.brain.start();
  let last = performance.now(), stood = 0;
  const begin = last, timer = setInterval(() => { const now = performance.now(); if (now - last > 60) stood += now - last; last = now; }, 5);
  await app.brain.idle();
  await new Promise((r) => setTimeout(r, 10));
  clearInterval(timer);
  expect(await app.brain.state()).toMatchObject({ ready: true, runtime: expect.stringMatching(/^(native|wasm)$/), pending: 0, sections: 12 });
  expect(stood / (last - begin)).toBeLessThan(0.5);
}, 30_000);

it("bricht der Thread ab, trägt die Wortsuche; danach geht es ohne Lücke weiter", async () => {
  const { app, workers } = server(folder());
  cleanup.push(() => app.close());
  for (let i = 0; i < 8; i++) createPage(app.pages.store, { title: `page ${i}` });
  await app.brain.start();
  await until(async () => (await app.brain.state()).sections >= 2);
  const asked = app.pages.recall().run("page 3");
  await workers[0]!.terminate();
  expect(Recall.format(await asked)).toContain("page 3");
  expect((await app.brain.state()).ready).toBe(false);
  await until(async () => (await app.brain.state()).sections === 8);
  expect(workers).toHaveLength(2);
  const state = await app.brain.state();
  expect(state).toMatchObject({ ready: true, pending: 0 });
  expect(state).not.toHaveProperty("error");
}, 30_000);

it("Beenden mitten in der Rechnung: sofort, und der nächste Start rechnet nur den Rest", async () => {
  const dir = folder(), first = server(dir);
  for (let i = 0; i < 10; i++) createPage(first.app.pages.store, { title: `page ${i}` });
  await first.app.brain.start();
  await until(async () => (await first.app.brain.state()).sections >= 3);
  await first.app.close();
  vi.restoreAllMocks();

  const { app } = server(dir);
  cleanup.push(() => app.close());
  await app.brain.start();
  const had = (await app.brain.state()).sections;
  expect(had).toBeGreaterThanOrEqual(3);
  expect(had).toBeLessThan(10);
  await until(async () => (await app.brain.state()).sections === 10);
}, 30_000);

it("Entfernen, während das Modell lädt: es bleibt weg, samt Thread und Datei", async () => {
  const dir = folder(), { app, workers } = server(dir);
  cleanup.push(() => app.close());
  createPage(app.pages.store, { title: "page" });
  const starting = app.brain.start();
  await until(() => workers.length === 1);
  const ended = new Promise((r) => workers[0]!.once("exit", r));
  await app.brain.remove();
  await Promise.all([starting, ended]);
  await new Promise((r) => setTimeout(r, 100));
  expect(await app.brain.state()).toMatchObject({ installed: false, ready: false, sections: 0 });
  expect(existsSync(join(dir, "based.vectors"))).toBe(false);
  expect(workers).toHaveLength(1);
}, 30_000);

it.each([["beim Öffnen", 1], ["bei der ersten Probe", 2]])("bricht der Thread %s ab, kommt trotzdem ein neuer Versuch", async (_, message) => {
  const { app, workers } = server(folder(), 20, message);
  cleanup.push(() => app.close());
  createPage(app.pages.store, { title: "page" });
  await app.brain.start();
  await until(async () => (await app.brain.state()).sections === 1);
  expect(workers).toHaveLength(2);
}, 30_000);

it("der wartende Thread hält den Prozess nicht am Leben", async () => {
  const src = new URL("../src/embed-thread.ts", import.meta.url).href;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `const { openEmbedThread } = await import(${JSON.stringify(src)}); const wait = setInterval(() => {}, 1000); const t = await openEmbedThread(new Uint8Array(Buffer.from(${JSON.stringify(MODEL.toString("base64"))}, "base64")), { threads: 1 }); clearInterval(wait); console.log(t.kind);`], { cwd: new URL("..", import.meta.url), stdio: ["ignore", "pipe", "inherit"] });
  cleanup.push(() => void child.kill());
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  expect(await new Promise((r) => child.once("exit", r))).toBe(0);
  expect(out).toMatch(/native|wasm/);
}, 20_000);
