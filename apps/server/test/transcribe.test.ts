// BSD-231 Teil 3c: POST /local/transcribe – whisper.cpp auf dem eigenen Server (Meeting Notes). Hier mit einem
// Doppel für whisper-cli (Node-Skript): prüft Argumente ohne Shell, WAV-Kopf, Sprache, Fehler, Aufräumen, Reihenfolge.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { localModels } from "@based/brain";
import { defaultModelsDir, FileModelStore } from "../src/models.js";
import { languageCuts } from "../src/language-cuts.js";
import { silentLogger } from "../src/log.js";
import { Router } from "../src/router.js";
import { checkWav, downloadModelFile, findWhisper, registerTranscribeRoutes, whisperFromEnv } from "../src/transcribe.js";
import { startApp, TOKEN } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

function fakeWhisper(dir: string, mode: "ok" | "fail" = "ok") {
  const bin = join(dir, "whisper-cli");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const a = process.argv.slice(2);
const at = (f) => a[a.indexOf(f) + 1];
fs.appendFileSync(${JSON.stringify(join(dir, "calls.jsonl"))}, JSON.stringify(a) + "\\n");
if (${JSON.stringify(mode)} === "fail") { process.stderr.write("error: failed to read WAV file\\n"); process.exit(1); }
const wav = fs.readFileSync(at("-f"));
const seconds = (wav.length - 44) / 32000;
fs.writeFileSync(at("-of") + ".json", JSON.stringify({ result: { language: at("-l") }, transcription: [
  { offsets: { from: 0, to: 1500 }, text: " Hallo zusammen." },
  { offsets: { from: 1500, to: Math.round(seconds * 1000) }, text: " [BLANK_AUDIO]" },
] }));
`);
  chmodSync(bin, 0o755);
  const model = join(dir, "ggml-base.bin");
  writeFileSync(model, "model");
  return { bin, model };
}

const wav = (seconds: number) => localModels.encodeWav(new Float32Array(16_000 * seconds).map((_, i) => Math.sin(i / 10) * 0.2));
const post = (url: string, body: Uint8Array) => fetch(url, { method: "POST", body, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "audio/wav" } });

describe("POST /local/transcribe (BSD-231 Teil 3c)", () => {
  it("WAV → whisper-cli-JSON; Sprache und Prompt als Argumente, ohne Shell; temporäre Dateien weg", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const app = await startApp({ whisper: fakeWhisper(dir) });
    apps.push(app);
    const r = await post(`${app.url}/local/transcribe?language=de&prompt=${encodeURIComponent("Based, Elijá; $(rm -rf /)\u0007")}`, wav(2));
    expect(r.status).toBe(200);
    const json = (await r.json()) as localModels.WhisperJSON;
    expect(localModels.parseWhisperJSON(json)).toEqual([{ start: 0, end: 1.5, text: "Hallo zusammen." }]);
    const args = JSON.parse(readFileSync(join(dir, "calls.jsonl"), "utf8").trim()) as string[];
    expect(args[args.indexOf("-l") + 1]).toBe("de");
    expect(args[args.indexOf("--prompt") + 1]).toBe("Based, Elijá; $(rm -rf /)");
    expect(args).toContain("-oj");
    // BSD-650: genau der Arbeitsordner dieses Laufs (Pfad aus den Argumenten) ist weg – nicht alle based-whisper-*
    // im gemeinsamen /tmp zählen, dort legen parallele Läufe (andere Arbeitsordner) eigene an.
    const work = dirname(args[args.indexOf("-f") + 1]!);
    expect(work.startsWith(join(tmpdir(), "based-whisper-"))).toBe(true);
    expect(existsSync(work)).toBe(false);
    expect((await (await fetch(`${app.url}/local/transcribe`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json())).toEqual({ engine: "whisper.cpp", engineInstalled: true, decoder: false, ready: true, model: { source: "file", installed: true } });
  });

  it("Falsches Format, falsche Sprache, ohne Token, Fehler von whisper-cli", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const app = await startApp({ whisper: fakeWhisper(dir, "fail") });
    apps.push(app);
    expect((await post(`${app.url}/local/transcribe`, new TextEncoder().encode("hello"))).status).toBe(400);
    const stereo = wav(1);
    new DataView(stereo.buffer).setUint16(22, 2, true);
    expect((await post(`${app.url}/local/transcribe`, stereo)).status).toBe(400);
    expect((await post(`${app.url}/local/transcribe?language=../x`, wav(1))).status).toBe(400);
    expect((await fetch(`${app.url}/local/transcribe`, { method: "POST", body: wav(1) })).status).toBe(401);
    const failed = await post(`${app.url}/local/transcribe`, wav(1));
    expect(failed.status).toBe(500);
    expect(((await failed.json()) as { error: string }).error).toMatch(/failed to read WAV/);
    // BSD-650: auch nach einem Fehler ist der Arbeitsordner dieses Laufs weg
    const calls = readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]);
    const work = dirname(calls.at(-1)![calls.at(-1)!.indexOf("-f") + 1]!);
    expect(existsSync(work)).toBe(false);
  });

  it("Mehrere Anfragen laufen nacheinander; ohne Einrichtung keine Route", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const app = await startApp({ whisper: fakeWhisper(dir) });
    apps.push(app);
    const rs = await Promise.all([1, 2, 3].map(() => post(`${app.url}/local/transcribe`, wav(1))));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n")).toHaveLength(3);
    const plain = await startApp();
    apps.push(plain);
    expect((await post(`${plain.url}/local/transcribe`, wav(1))).status).toBe(404);
  });

  it("wer nicht mehr wartet, belegt whisper-cli nicht; über der Grenze sagt der Server, dass er beschäftigt ist", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const { bin, model } = fakeWhisper(dir);
    const go = join(dir, "go"), calls = () => (existsSync(join(dir, "calls.jsonl")) ? readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").length : 0);
    // Der erste Lauf hält an, bis die Datei da ist.
    writeFileSync(bin, readFileSync(bin, "utf8").replace("const wav =", `while (!fs.existsSync(${JSON.stringify(go)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);\nconst wav =`));
    const app = await startApp({ whisper: { bin, model } });
    apps.push(app);
    const url = `${app.url}/local/transcribe`, headers = { Authorization: `Bearer ${TOKEN}` };
    const first = post(url, wav(1));
    await expect.poll(calls).toBe(1);
    const gone = new AbortController();
    const left = fetch(url, { method: "POST", body: wav(1), headers, signal: gone.signal }).catch(() => "gone");
    await new Promise((r) => setTimeout(r, 200));
    gone.abort();
    expect(await left).toBe("gone");
    // Rund 256 MB dürfen warten: siebzehn Stücke zu knapp 16 MB nicht mehr.
    const big = wav(1), body = new Uint8Array((16 << 20) - 1024);
    body.set(big.subarray(0, 44));
    const many = Array.from({ length: 17 }, () => post(url, body).then((r) => r.status));
    const busy = await Promise.race(many);
    expect(busy).toBe(503);
    writeFileSync(go, "");
    expect((await first).status).toBe(200);
    const all = await Promise.all(many);
    expect(all.filter((x) => x === 200).length).toBeGreaterThanOrEqual(15);
    // Der erste, die angenommenen; der abgebrochene lief nie.
    expect(calls()).toBe(1 + all.filter((x) => x === 200).length);
  }, 60_000);

  it("Teil 3d: Modell aus dem Katalog erst auf ausdrücklichen Aufruf laden (geprüft), dann transkribieren, entfernen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const { bin } = fakeWhisper(dir);
    const bytes = new TextEncoder().encode("ggml fake model bytes");
    const spec: localModels.LocalModelSpec = { id: "whisper-test", purpose: "transcription", name: "Whisper test", version: "v1", license: "MIT",
      files: [{ path: "ggml-test.bin", url: "https://example.invalid/ggml-test.bin", size: bytes.length, sha256: await localModels.sha256Hex(bytes) }] };
    const requested: string[] = [];
    const fakeFetch = (async (u: string | URL | Request) => { requested.push(String(u)); return new Response(bytes); }) as typeof fetch;
    const modelsDir = join(dir, "models");
    const app = await startApp({ whisper: { bin, modelsDir, spec, fetch: fakeFetch } });
    apps.push(app);
    const state = async () => (await (await fetch(`${app.url}/local/transcribe`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json()) as { ready: boolean; model: { installed: boolean; downloading: boolean; source: string } };
    expect(await state()).toMatchObject({ ready: false, model: { source: "catalog", installed: false, downloading: false } });
    expect(requested).toEqual([]); // ohne Aufruf keine Anfrage
    expect((await post(`${app.url}/local/transcribe`, wav(1))).status).toBe(503);
    const model = (action: string) => fetch(`${app.url}/local/transcribe/model`, { method: "POST", body: JSON.stringify({ action }), headers: { Authorization: `Bearer ${TOKEN}` } });
    expect((await model("download")).status).toBe(202);
    await expect.poll(async () => (await state()).ready, { timeout: 5000 }).toBe(true);
    expect(requested).toEqual(["https://example.invalid/ggml-test.bin"]);
    expect(readFileSync(join(modelsDir, "whisper-test", "v1", "ggml-test.bin"), "utf8")).toBe("ggml fake model bytes");
    expect((await post(`${app.url}/local/transcribe`, wav(1))).status).toBe(200);
    const args = JSON.parse(readFileSync(join(dir, "calls.jsonl"), "utf8").trim()) as string[];
    expect(args[args.indexOf("-m") + 1]).toBe(join(modelsDir, "whisper-test", "v1", "ggml-test.bin"));
    expect((await model("remove")).status).toBe(200);
    expect((await state()).ready).toBe(false);
    expect((await model("explode")).status).toBe(400);
  });

  it("Lokaler Server der Mac-App: findet ein installiertes whisper-cli selbst und sagt, was fehlt (Feedback 17. 11.)", async () => {
    // Suche: PATH zuerst, dann die üblichen Homebrew-Orte; alter Name whisper-cpp zählt; relative Einträge nie.
    const has = (...files: string[]) => (f: string) => files.includes(f);
    expect(findWhisper("/a:/b", has("/b/whisper-cli"))).toBe("/b/whisper-cli");
    expect(findWhisper("/a", has("/opt/homebrew/bin/whisper-cli"))).toBe("/opt/homebrew/bin/whisper-cli");
    expect(findWhisper("/a", has("/a/whisper-cpp"))).toBe("/a/whisper-cpp");
    expect(findWhisper("rel:.:", has("rel/whisper-cli", "whisper-cli"), [])).toBeUndefined();
    expect(findWhisper(undefined, () => false)).toBeUndefined();
    // Ohne BASED_WHISPER_BIN: nur der lokale Server bekommt die Routen.
    expect(whisperFromEnv({})).toBeUndefined();
    expect(whisperFromEnv({}, { local: true })).toMatchObject({ bin: "" });
    expect(whisperFromEnv({ BASED_WHISPER_BIN: "/x/whisper-cli" }, { local: true })).toEqual({ bin: "/x/whisper-cli", findFfmpeg: expect.any(Function) });
    // BSD-231: das mit der Mac-App gelieferte Programm geht vor einem installierten; fehlt die Datei, wird gesucht
    const bundledDir = mkdtempSync(join(tmpdir(), "based-whisper-bundled-"));
    writeFileSync(join(bundledDir, "whisper-cli"), "x");
    expect(whisperFromEnv({ BASED_WHISPER_BUNDLED: join(bundledDir, "whisper-cli") }, { local: true })?.find?.()).toBe(join(bundledDir, "whisper-cli"));
    expect(whisperFromEnv({ BASED_WHISPER_BUNDLED: join(bundledDir, "missing") }, { local: true })?.find?.()).not.toBe(join(bundledDir, "missing"));

    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const { model } = fakeWhisper(dir);
    let installed = false;
    const app = await startApp({ whisper: { bin: "", find: () => (installed ? join(dir, "whisper-cli") : undefined), model } });
    apps.push(app);
    const state = async () => (await (await fetch(`${app.url}/local/transcribe`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json()) as { ready: boolean; engineInstalled: boolean };
    expect(await state()).toMatchObject({ ready: false, engineInstalled: false });
    expect((await post(`${app.url}/local/transcribe`, wav(1))).status).toBe(503);
    installed = true; // „brew install whisper-cpp“, ohne Neustart
    expect(await state()).toMatchObject({ ready: true, engineInstalled: true });
    expect((await post(`${app.url}/local/transcribe`, wav(1))).status).toBe(200);
  });

  it("Elija 17.11.: mehrere Modelle – Auswahl, Laden macht es zum gewählten, Rückfall auf ein geladenes, Auswahl bleibt nach Neustart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const { bin } = fakeWhisper(dir);
    const mk = async (id: string, text: string): Promise<localModels.LocalModelSpec> => {
      const bytes = new TextEncoder().encode(text);
      return { id, purpose: "transcription", name: id, version: "v1", license: "MIT", files: [{ path: `ggml-${id}.bin`, url: `https://example.invalid/${id}.bin`, size: bytes.length, sha256: await localModels.sha256Hex(bytes) }] };
    };
    const specs = [await mk("fast", "fast model"), await mk("best", "the best model")];
    const requested: string[] = [];
    const fakeFetch = (async (u: string | URL | Request) => { requested.push(String(u)); return new Response(String(u).includes("fast") ? "fast model" : "the best model"); }) as typeof fetch;
    const modelsDir = join(dir, "models");
    const cfg = { bin, modelsDir, specs, fetch: fakeFetch };
    type State = { ready: boolean; model: { id: string; installed: boolean }; models: { id: string; installed: boolean; active: boolean }[] };
    const run = async (url: string) => {
      const state = async () => (await (await fetch(`${url}/local/transcribe`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json()) as State;
      const model = (action: string, id?: string) => fetch(`${url}/local/transcribe/model`, { method: "POST", body: JSON.stringify({ action, ...(id ? { id } : {}) }), headers: { Authorization: `Bearer ${TOKEN}` } });
      return { state, model };
    };
    const app = await startApp({ whisper: cfg });
    const a = await run(app.url);
    // ohne Vermerk ist das erste gewählt (der echte Katalog nimmt small); nichts wird von selbst geladen
    expect((await a.state()).models).toEqual([expect.objectContaining({ id: "fast", active: true, installed: false }), expect.objectContaining({ id: "best", active: false, installed: false })]);
    expect(requested).toEqual([]);
    expect((await a.model("download", "nope")).status).toBe(404);
    // „best“ laden: wird das gewählte; nur diese Datei wird geholt
    expect((await a.model("download", "best")).status).toBe(202);
    await expect.poll(async () => (await a.state()).ready, { timeout: 5000 }).toBe(true);
    expect(requested).toEqual(["https://example.invalid/best.bin"]);
    expect((await a.state()).model).toMatchObject({ id: "best", installed: true });
    expect(readFileSync(join(modelsDir, "best", "v1", "ggml-best.bin.sha256"), "utf8")).toBe(specs[1]!.files[0]!.sha256);
    // „fast“ nur wählen (nicht geladen): transkribiert wird mit dem geladenen „best“
    expect((await a.model("select", "fast")).status).toBe(200);
    expect(await a.state()).toMatchObject({ ready: true, model: { id: "fast", installed: false } });
    expect((await post(`${app.url}/local/transcribe`, wav(1))).status).toBe(200);
    const args = JSON.parse(readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").at(-1)!) as string[];
    expect(args[args.indexOf("-m") + 1]).toBe(join(modelsDir, "best", "v1", "ggml-best.bin"));
    // Neustart: Auswahl und geladenes Modell bleiben
    await app.close();
    const again = await startApp({ whisper: cfg });
    apps.push(again);
    const b = await run(again.url);
    expect(await b.state()).toMatchObject({ ready: true, model: { id: "fast" }, models: [{ id: "fast", active: true, installed: false }, { id: "best", active: false, installed: true }] });
    expect((await b.model("remove", "best")).status).toBe(200);
    expect((await b.state()).ready).toBe(false);
    expect(existsSync(join(modelsDir, "best", "v1", "ggml-best.bin"))).toBe(false);
  });

  it("Modelldatei: lässt sich nichts schreiben, scheitert nur dieser Download", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const bytes = new Uint8Array(200_000), uncaught: unknown[] = [];
    const file = { path: "m.bin", url: "https://example.invalid/m.bin", size: bytes.length, sha256: await localModels.sha256Hex(bytes) };
    const seen = (e: unknown) => { uncaught.push(e); };
    process.on("uncaughtException", seen);
    try {
      // Der Ordner verschwindet, bevor die Datei darin angelegt wird: derselbe Weg wie eine volle Platte.
      const gone = (async () => { rmSync(join(dir, "sub"), { recursive: true }); return new Response(bytes); }) as typeof fetch;
      await expect(downloadModelFile(file, join(dir, "sub", "m.bin"), { fetch: gone })).rejects.toThrow("ENOENT");
      await new Promise((r) => setTimeout(r, 20));
      expect(uncaught).toEqual([]);
    } finally { process.off("uncaughtException", seen); rmSync(dir, { recursive: true, force: true }); }
  });

  it("Elija 17.11.: Modelldatei direkt auf die Platte – Fortsetzen per Range, falsche Prüfsumme wird verworfen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-whisper-test-"));
    const bytes = new TextEncoder().encode("0123456789abcdefghij");
    const file = { path: "m.bin", url: "https://example.invalid/m.bin", size: bytes.length, sha256: await localModels.sha256Hex(bytes) };
    const dest = join(dir, "sub", "m.bin");
    // erster Versuch bricht nach 8 Bytes ab (Verbindung weg)
    const ranges: (string | undefined)[] = [];
    const cut = (async (_u: string | URL | Request, init?: RequestInit) => {
      ranges.push((init?.headers as Record<string, string> | undefined)?.Range);
      let sent = false;
      return new Response(new ReadableStream({ pull(c) { if (!sent) { sent = true; c.enqueue(bytes.slice(0, 8)); } else c.error(new Error("connection lost")); } }));
    }) as typeof fetch;
    await expect(downloadModelFile(file, dest, { fetch: cut })).rejects.toThrow("connection lost");
    expect(readFileSync(dest + ".part", "utf8")).toBe("01234567");
    expect(existsSync(dest)).toBe(false);
    // zweiter Versuch setzt fort (206) und meldet den Fortschritt ab dem vorhandenen Teil
    const progress: number[] = [];
    const resume = (async (_u: string | URL | Request, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      ranges.push(range);
      const from = Number(/bytes=(\d+)-/.exec(range ?? "")?.[1] ?? 0);
      return new Response(bytes.slice(from), { status: from ? 206 : 200 });
    }) as typeof fetch;
    await downloadModelFile(file, dest, { fetch: resume, onProgress: (n) => progress.push(n) });
    expect(ranges).toEqual([undefined, "bytes=8-"]);
    expect(progress.at(-1)).toBe(bytes.length);
    expect(readFileSync(dest, "utf8")).toBe("0123456789abcdefghij");
    expect(existsSync(dest + ".part")).toBe(false);
    // Server ohne Range (200): von vorn, Ergebnis stimmt trotzdem
    const dest2 = join(dir, "m2.bin");
    writeFileSync(dest2 + ".part", "XXXX");
    await downloadModelFile(file, dest2, { fetch: (async () => new Response(bytes)) as typeof fetch });
    expect(readFileSync(dest2, "utf8")).toBe("0123456789abcdefghij");
    // falscher Inhalt gleicher Länge: Fehler, nichts bleibt liegen; nur https
    const dest3 = join(dir, "m3.bin");
    await expect(downloadModelFile(file, dest3, { fetch: (async () => new Response("X".repeat(bytes.length))) as typeof fetch })).rejects.toThrow("checksum mismatch");
    expect(existsSync(dest3)).toBe(false);
    expect(existsSync(dest3 + ".part")).toBe(false);
    await expect(downloadModelFile(file, dest3, { fetch: (async () => new Response("too short")) as typeof fetch })).rejects.toThrow(/size 9, expected 20/);
    await expect(downloadModelFile({ ...file, url: "http://example.invalid/m.bin" }, dest3, { fetch: cut })).rejects.toThrow("only https");
  });

  it("Einrichtung aus der Umgebung, WAV-Kopf", () => {
    expect(whisperFromEnv({})).toBeUndefined();
    expect(whisperFromEnv({ BASED_WHISPER_BIN: "/x/whisper-cli", BASED_WHISPER_MODEL: "/m.bin", BASED_WHISPER_THREADS: "4" })).toEqual({ bin: "/x/whisper-cli", model: "/m.bin", threads: 4, findFfmpeg: expect.any(Function) });
    // Im Server-Image nennt BASED_FFMPEG_BIN das Programm fest.
    expect(whisperFromEnv({ BASED_WHISPER_BIN: "/x/whisper-cli", BASED_FFMPEG_BIN: "/usr/bin/ffmpeg" })).toEqual({ bin: "/x/whisper-cli", ffmpeg: "/usr/bin/ffmpeg" });
    expect(whisperFromEnv({ BASED_WHISPER_BIN: "/x/whisper-cli" })).toEqual({ bin: "/x/whisper-cli", findFfmpeg: expect.any(Function) });
    expect(defaultModelsDir("/data/based.sqlite")).toBe("/data/based.models");
    expect(defaultModelsDir(":memory:")).toBeUndefined();
    const store = new FileModelStore(mkdtempSync(join(tmpdir(), "based-models-")));
    expect(() => store.pathOf("../x")).toThrow(/invalid/);
    expect(() => store.pathOf("a//b")).toThrow(/invalid/);
    expect(checkWav(wav(1))).toBeUndefined();
    expect(checkWav(localModels.encodeWav(new Float32Array(10), 44_100))).toMatch(/16 kHz/);
    expect(existsSync("/definitely/not/here")).toBe(false);
  });
});

describe("Language changes across pauses", () => {
  const recording = (...seconds: number[]) => {
    const samples = new Float32Array(seconds.reduce((sum, n) => sum + n, 0) * 16_000);
    let pos = 0;
    for (const [i, n] of seconds.entries()) {
      if (i % 2 === 0) samples.fill(0.25, pos, pos + n * 16_000);
      pos += n * 16_000;
    }
    return localModels.encodeWav(samples);
  };

  it("splits at the midpoint of long pauses only when speech resumes", () => {
    expect(languageCuts(recording(9, 2, 8, 2, 10))).toEqual([10_000, 20_000]);
    expect(languageCuts(recording(10, 1, 12))).toEqual([]);
    expect(languageCuts(recording(0, 12, 10, 12, 0))).toEqual([]);
    expect(languageCuts(recording(10, 8, 0.25))).toEqual([]);
    expect(languageCuts(recording(6, 2, 2))).toEqual([]);
    expect(languageCuts(recording(...Array.from({ length: 20 }, () => [8, 2]).flat(), 8))).toHaveLength(11);
    const padded = recording(10, 2, 10);
    padded[36] = 0;
    expect(languageCuts(padded)).toEqual([]);
  });

  it("re-detects languages in uploaded WAV files with metadata without moving or dropping samples", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-voice-wave-"));
    try {
      const whisper = fakeWhisper(dir);
      const captured = join(dir, "samples");
      writeFileSync(whisper.bin, readFileSync(whisper.bin, "utf8").replace("const seconds =",
        "fs.appendFileSync(" + JSON.stringify(captured) + ", wav.subarray(44));\nconst seconds ="));
      const ready = registerTranscribeRoutes(new Router({ token: "test-only", log: silentLogger }), whisper, silentLogger);
      const transcribe = (await ready())!;
      const canonical = recording(9, 2, 12);
      const audio = Buffer.concat([canonical.subarray(0, 36),
        Buffer.from("LIST\x04\x00\x00\x00INFOJUNK\x03\x00\x00\x00abc\x00"), canonical.subarray(36)]);
      audio.writeUInt32LE(audio.length - 8, 4);
      expect(checkWav(audio)).toBeUndefined();
      const path = join(dir, "voice.wav");
      writeFileSync(path, audio);
      for (const input of [{ path }, audio]) {
        writeFileSync(captured, "");
        expect((await transcribe(input)).map(line => line.start)).toEqual([0, 10]);
        expect(readFileSync(captured).equals(canonical.subarray(44))).toBe(true);
      }
      // A broken chunk length must not make us cut into metadata or discard part of the recording.
      audio.writeUInt32LE(0xffffffff, 40);
      writeFileSync(captured, "");
      expect(await transcribe(audio)).toHaveLength(1);
      expect(readFileSync(captured).equals(audio.subarray(44))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("re-detects each language in auto, retains all audio and offsets, and respects a manual choice", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-languages-"));
    const whisper = fakeWhisper(dir);
    writeFileSync(whisper.bin, readFileSync(whisper.bin, "utf8")
      .replace('language: at("-l")', 'language: seconds === 10 ? "de" : "fr"')
      .replace('text: " Hallo zusammen."', 'text: seconds === 10 ? " Hallo." : " Bonjour."'));
    const app = await startApp({ whisper });
    apps.push(app);
    const audio = recording(9, 2, 12);
    const result = await post(app.url + "/local/transcribe?language=auto", audio);
    expect(result.status).toBe(200);
    const json = await result.json() as localModels.WhisperJSON;
    expect(json.result?.language).toBeUndefined();
    expect(localModels.parseWhisperJSON(json)).toEqual([
      { start: 0, end: 1.5, text: "Hallo." }, { start: 10, end: 11.5, text: "Bonjour." },
    ]);
    expect(json.transcription?.at(-1)?.offsets?.to).toBe(23_000);
    const manual = await post(app.url + "/local/transcribe?language=de", audio);
    expect(manual.status).toBe(200);
    const calls = readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line) as string[]);
    expect(calls.map(args => args[args.indexOf("-l") + 1])).toEqual(["auto", "auto", "de"]);
  });
});
