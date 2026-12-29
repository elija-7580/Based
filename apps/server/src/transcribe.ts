// BSD-231 Teil 3c: Transkription auf dem eigenen based-server mit whisper.cpp (Meeting Notes, BSD-226). Nur der
// Besitzer; nur WAV 16 kHz mono 16 Bit (das schickt WhisperServerTranscriber, Stücke von höchstens 5 Minuten);
// whisper-cli läuft ohne Shell mit festen Argumenten, eine Datei nach der anderen, mit Zeitlimit, temporäre Dateien
// werden immer entfernt. Ohne BASED_WHISPER_BIN gibt es die Route nicht (404). Modell: BASED_WHISPER_MODEL (eigene
// Datei) oder – Teil 3d – whisper-base aus dem Katalog, das der Besitzer ausdrücklich laden lässt
// (POST /local/transcribe/model {"action":"download"}; feste Quelle, Größe und SHA-256 geprüft, Ordner `<db>.models`).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { localModels } from "@based/brain";
import type { Logger } from "./log.js";
import { languageCuts } from "./language-cuts.js";
import { FileModelStore } from "./models.js";
import { error, json, type Router } from "./router.js";

export interface WhisperConfig {
  /** whisper-cli (whisper.cpp ≥ 1.7). Leer: `find` sucht es (lokaler Server der Mac-App). */
  bin: string;
  /**
   * Feedback 17. 11.: Der lokale Server der Mac-App bekommt kein BASED_WHISPER_BIN – er sucht ein installiertes
   * whisper-cli selbst, bei jeder Anfrage neu (nach `brew install whisper-cpp` ohne Neustart bereit).
   */
  find?: () => string | undefined;
  /** Eigenes ggml-Modell; ohne: whisper-base aus dem Katalog in `modelsDir` (erst nach ausdrücklichem Laden). */
  model?: string;
  /** Ordner für Modelle aus dem Katalog (Standard `<db>.models`). */
  modelsDir?: string;
  /** Tests: Netz und Katalogeintrag (einer) bzw. Katalogeinträge (mehrere; der erste ist ohne Standard der gewählte). */
  fetch?: typeof fetch;
  spec?: localModels.LocalModelSpec;
  specs?: readonly localModels.LocalModelSpec[];
  threads?: number;
  /** Zeitlimit je Stück (Standard 10 min). */
  timeoutMs?: number;
  /**
   * Abnahme Runde 2 (22.12.2026): ffmpeg, damit der Server Aufnahmen vom Handy (webm, m4a) und von der Uhr (m4a)
   * selbst dekodiert. Leer: `findFfmpeg` sucht es bei jedem Lauf; ohne ffmpeg bleibt es bei WAV.
   */
  ffmpeg?: string;
  findFfmpeg?: () => string | undefined;
  /** Längste Aufnahme, die der Server dekodiert (Standard `DECODE_MAX_SECONDS`). */
  maxSeconds?: number;
}

/** Größte WAV (16 MiB ≈ 8,7 min bei 16 kHz mono 16 Bit). */
export const TRANSCRIBE_BODY_LIMIT = 16 << 20;
/** So viel Ton darf insgesamt auf whisper-cli warten (rund 2 h in Stücken von 5 min); er liegt im Arbeitsspeicher. */
export const TRANSCRIBE_QUEUE_BYTES = 256 << 20;

/** Namen des Programms: `whisper-cli` (whisper.cpp ≥ 1.7.4, Homebrew `whisper-cpp`), davor `whisper-cpp`. */
export const WHISPER_NAMES = ["whisper-cli", "whisper-cpp"] as const;
/** Übliche Orte auf dem Mac, falls der PATH der Login-Shell sie nicht nennt (Homebrew auf Apple Silicon und Intel). */
export const WHISPER_DIRS = ["/opt/homebrew/bin", "/usr/local/bin"] as const;

/** Sucht whisper-cli im PATH und an den üblichen Orten; nur absolute Ordner, erste vorhandene Datei gewinnt. */
export function findWhisper(path: string | undefined, exists: (file: string) => boolean = existsSync, extra: readonly string[] = WHISPER_DIRS): string | undefined {
  const seen = new Set<string>();
  for (const dir of [...(path ?? "").split(delimiter), ...extra]) {
    if (!dir.startsWith("/") || seen.has(dir)) continue;
    seen.add(dir);
    for (const name of WHISPER_NAMES) {
      const file = join(dir, name);
      if (exists(file)) return file;
    }
  }
  return undefined;
}

/** Sucht ffmpeg wie `findWhisper`: PATH und die üblichen Orte auf dem Mac. */
export function findFfmpeg(path: string | undefined, exists: (file: string) => boolean = existsSync, extra: readonly string[] = WHISPER_DIRS): string | undefined {
  const seen = new Set<string>();
  for (const dir of [...(path ?? "").split(delimiter), ...extra]) {
    if (!dir.startsWith("/") || seen.has(dir)) continue;
    seen.add(dir);
    if (exists(join(dir, "ffmpeg"))) return join(dir, "ffmpeg");
  }
  return undefined;
}

/**
 * Welches Containerformat eine Aufnahme hat, an ihren ersten Bytes erkannt (nicht am Namen oder MIME-Typ, die vom
 * Gerät kommen). Nur diese Formate gehen an ffmpeg, mit festem Demuxer: Wiedergabelisten und andere Formate, die
 * auf weitere Dateien oder Adressen zeigen können, werden so gar nicht erst gelesen.
 */
export function audioContainer(head: Uint8Array): "matroska" | "mov" | "ogg" | "wav" | "caf" | "aac" | "mp3" | undefined {
  const tag = (at: number, n = 4) => String.fromCharCode(...head.subarray(at, at + n));
  if (head.length < 12) return undefined;
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "matroska";
  if (tag(4) === "ftyp") return "mov";
  if (tag(0) === "OggS") return "ogg";
  if (tag(0) === "RIFF" && tag(8) === "WAVE") return "wav";
  if (tag(0) === "caff") return "caf";
  if (tag(0, 3) === "ID3") return "mp3";
  if (head[0] === 0xff && (head[1]! & 0xf6) === 0xf0) return "aac";
  if (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0) return "mp3";
  return undefined;
}

/** Längste Aufnahme, die der Server dekodiert. Was darüber hinausgeht, nennt das Transkript am Ende. */
export const DECODE_MAX_SECONDS = 12 * 3600;
const PCM_BYTES_PER_SECOND = 32_000;
/** Stücke für whisper-cli: 5 min wie in der App (`CHUNK_SECONDS`). */
const DECODE_CHUNK_BYTES = localModels.CHUNK_SECONDS * PCM_BYTES_PER_SECOND;

/**
 * ffmpeg: ein Stück der Datei (ab `from` Sekunden, höchstens `seconds` lang) → rohes PCM (16 kHz, mono, 16 Bit) in
 * `out`. Ohne Shell, feste Argumente, nur lokale Datei. Stückweise, weil /tmp im Server-Container im Arbeitsspeicher
 * liegt: so stehen dort nie mehr als rund 10 MB, gleich wie lang die Aufnahme ist.
 */
export async function decodeToPcm(ffmpeg: string, input: string, format: string, out: string, from = 0, seconds = DECODE_MAX_SECONDS, timeoutMs = 300_000): Promise<void> {
  const args = ["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", format, "-i", input, "-vn", "-sn", "-dn",
    "-ss", String(from), "-t", String(seconds), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "s16le", "-y", out];
  await new Promise<void>((resolve, reject) => {
    execFile(ffmpeg, args, { timeout: timeoutMs, maxBuffer: 1 << 20, windowsHide: true }, (e, _stdout, stderr) => {
      if (e) reject(new Error(`decoding failed: ${(stderr || e.message).toString().trim().split("\n").slice(-2).join(" ").slice(0, 300)}`));
      else resolve();
    });
  });
}

/** 44 Bytes WAV-Kopf für PCM 16 kHz mono 16 Bit. */
function wavHeader(bytes: number): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + bytes, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16_000, 24); h.writeUInt32LE(PCM_BYTES_PER_SECOND, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(bytes, 40);
  return h;
}

/** Auto detection uses sample offsets relative to the PCM data. A WAV from an
 * uploaded voice note can carry LIST or JUNK chunks between fmt and data.
 * Leave ordinary WAV and unknown or inconsistent layouts untouched. */
function speechWav(wav: Uint8Array): Uint8Array {
  if (wav.length < 44) return wav;
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  if (view.getUint32(16, true) !== 16 || view.getUint32(4, true) !== wav.length - 8) return wav;
  for (let pos = 36; pos + 8 <= wav.length;) {
    const tag = view.getUint32(pos), size = view.getUint32(pos + 4, true);
    if (tag === 0x64617461) { // data
      if (pos === 36 || size % 2 || pos + 8 + size !== wav.length) return wav;
      return Buffer.concat([wavHeader(size), wav.subarray(pos + 8)]);
    }
    if (tag !== 0x4c495354 && tag !== 0x4a554e4b) return wav; // LIST, JUNK
    pos += 8 + size + size % 2; // RIFF pads odd chunk sizes to a word boundary.
  }
  return wav;
}

export type TranscriptLine = { start: number; end: number; text: string };
/** Was der Server intern transkribiert: eine fertige WAV im Speicher oder eine Datei in einem der erkannten Formate. */
export type TranscribeInput = Uint8Array | { path: string };

/**
 * Einrichtung aus der Umgebung. Mit BASED_WHISPER_BIN wie bisher. `local` (lokaler Server der Mac-App): auch ohne
 * die Variable gibt es die Routen – das Programm wird gesucht, und GET /local/transcribe sagt, was noch fehlt.
 */
export function whisperFromEnv(env: NodeJS.ProcessEnv, opts: { local?: boolean } = {}): WhisperConfig | undefined {
  const bin = env.BASED_WHISPER_BIN, model = env.BASED_WHISPER_MODEL;
  if (!bin && !opts.local) return undefined;
  const threads = Number(env.BASED_WHISPER_THREADS);
  return {
    // BSD-231: zuerst das mit der Mac-App gelieferte Programm (BASED_WHISPER_BUNDLED), dann ein installiertes.
    bin: bin ?? "", ...(bin ? {} : { find: () => (env.BASED_WHISPER_BUNDLED && existsSync(env.BASED_WHISPER_BUNDLED) ? env.BASED_WHISPER_BUNDLED : findWhisper(process.env.PATH)) }),
    ...(model ? { model } : {}), ...(Number.isInteger(threads) && threads > 0 ? { threads } : {}),
    // BASED_FFMPEG_BIN (im Server-Image gesetzt) oder ein installiertes ffmpeg (Mac: Homebrew).
    ...(env.BASED_FFMPEG_BIN ? { ffmpeg: env.BASED_FFMPEG_BIN } : { findFfmpeg: () => findFfmpeg(process.env.PATH) }),
  };
}

/** Prüft den WAV-Kopf: PCM, mono, 16 kHz, 16 Bit. */
export function checkWav(b: Uint8Array): string | undefined {
  if (b.length < 44) return "not a WAV file";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(12) !== "fmt ") return "not a WAV file";
  if (v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== 1 || v.getUint32(24, true) !== 16_000 || v.getUint16(34, true) !== 16) return "WAV must be PCM, mono, 16 kHz, 16 bit";
  return undefined;
}

const LANGUAGE = /^(auto|[a-z]{2,3})$/;

/** Ein whisper-cli-Lauf; gibt das JSON (`-oj`) zurück. */
export async function runWhisper(cfg: Pick<WhisperConfig, "bin" | "threads" | "timeoutMs"> & { model: string }, wav: Uint8Array, opts: { language?: string; prompt?: string; signal?: AbortSignal } = {}): Promise<unknown> {
  const dir = await mkdtemp(join(tmpdir(), "based-whisper-"));
  try {
    const input = join(dir, "in.wav"), out = join(dir, "out");
    await writeFile(input, wav);
    const args = ["-m", cfg.model, "-f", input, "-oj", "-np", "-l", opts.language ?? "auto"];
    if (cfg.threads) args.push("-t", String(cfg.threads));
    if (opts.prompt) args.push("--prompt", opts.prompt);
    const deadline = performance.now() + (cfg.timeoutMs ?? 600_000);
    const run = (output: string, cpu: boolean) => new Promise<boolean>((resolve, reject) => {
      const remaining = Math.ceil(deadline - performance.now());
      if (remaining <= 0) return reject(new Error("whisper timed out"));
      const command = [...args, "-of", output, ...(cpu ? ["-ng"] : [])];
      execFile(cfg.bin, command, { timeout: remaining, maxBuffer: 4 << 20, windowsHide: true, ...(opts.signal ? { signal: opts.signal } : {}) }, (e, _stdout, stderr) => {
        if (!e) return resolve(true);
        // A backend buffer abort reports its assertion. The bundled Mac build instead
        // exits with SIGSEGV and no output. Both can recover with GPU use disabled.
        const bufferAbort = (e.signal === "SIGABRT" || e.code === 134)
          && /ggml-backend\.cpp:\d+: GGML_ASSERT\(buffer\) failed/.test(stderr);
        const macCrash = process.platform === "darwin" && e.signal === "SIGSEGV" && !stderr.trim()
          && cfg.bin.endsWith("/Contents/Resources/whisper/whisper-cli");
        if (!cpu && !e.killed && !opts.signal?.aborted && (bufferAbort || macCrash)) return resolve(false);
        // execFile's default error includes the full argument list, possibly a private prompt.
        const detail = stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300);
        reject(new Error(`whisper failed: ${detail || e.signal || e.code || "decoder stopped"}`));
      });
    });
    let output = out;
    if (!await run(out, false)) {
      opts.signal?.throwIfAborted();
      output = join(dir, "cpu");
      await run(output, true);
    }
    return JSON.parse(await readFile(output + ".json", "utf8"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Elija 17.11.: eine Modelldatei direkt auf die Platte laden – ohne sie im Speicher zu halten (large-v3-turbo hat
 * 1,6 GB). Schreibt nach `<ziel>.part`, rechnet SHA-256 mit, setzt einen abgebrochenen Download per Range fort und
 * benennt erst nach Größen- und Prüfsummen-Kontrolle um. Wirft bei falscher Größe oder Prüfsumme (Teil wird gelöscht).
 */
export async function downloadModelFile(file: localModels.LocalModelFile, dest: string, o: { fetch: typeof fetch; signal?: AbortSignal; onProgress?: (loaded: number) => void }): Promise<void> {
  if (!file.url?.startsWith("https://")) throw new Error(`${file.path}: only https sources`);
  mkdirSync(dirname(dest), { recursive: true });
  const part = dest + ".part";
  let have = existsSync(part) ? statSync(part).size : 0;
  if (have >= file.size) { rmSync(part, { force: true }); have = 0; }
  const headers: Record<string, string> = have > 0 ? { Range: `bytes=${have}-` } : {};
  const res = await o.fetch(file.url, { credentials: "omit", headers, ...(o.signal ? { signal: o.signal } : {}) });
  if (!res.ok) throw new Error(`${file.path}: HTTP ${res.status}`);
  // Der Server ignoriert Range (200 statt 206): von vorn.
  if (have > 0 && res.status !== 206) { rmSync(part, { force: true }); have = 0; }
  const hash = createHash("sha256");
  if (have > 0) for await (const chunk of createReadStream(part)) hash.update(chunk as Buffer);
  const out = createWriteStream(part, { flags: have > 0 ? "a" : "w" });
  // Platte voll o. Ä.: der Fehler gehört zu diesem Download, nicht zum ganzen Server.
  let broken: Error | undefined;
  out.on("error", (e) => { broken ??= e; });
  let got = have;
  try {
    const reader = res.body?.getReader();
    if (!reader) throw new Error(`${file.path}: empty response`);
    for (;;) {
      o.signal?.throwIfAborted();
      if (broken) { await reader.cancel().catch(() => undefined); throw broken; }
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (got > file.size) { await reader.cancel(); throw new Error(`${file.path}: larger than expected`); }
      hash.update(value);
      if (!out.write(value)) await once(out, "drain");
      o.onProgress?.(got);
    }
  } finally {
    await new Promise<void>((resolve) => { if (out.closed) resolve(); else { out.once("close", resolve); out.end(); } });
  }
  if (broken) throw broken;
  if (got !== file.size) throw new Error(`${file.path}: size ${got}, expected ${file.size}`);
  if (hash.digest("hex") !== file.sha256) { rmSync(part, { force: true }); throw new Error(`${file.path}: checksum mismatch`); }
  renameSync(part, dest);
  writeFileSync(dest + ".sha256", file.sha256);
}

/** SHA-256 einer Datei, ohne sie ganz in den Speicher zu lesen. */
async function fileSha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Ein Modell aus dem Katalog auf dem Server: Stand, Laden (im Hintergrund), Abbrechen, Entfernen. */
class ServerModel {
  readonly store: FileModelStore;
  private installed: boolean | undefined;
  private download: { ctl: AbortController; loaded: number; total: number } | undefined;
  private lastError: string | undefined;

  constructor(readonly spec: localModels.LocalModelSpec, dir: string, private readonly cfg: WhisperConfig, private readonly log: Logger) {
    this.store = new FileModelStore(dir);
  }

  private get size() { return this.spec.files.reduce((n, f) => n + f.size, 0); }
  private fileOf(f: localModels.LocalModelFile) { return this.store.pathOf(localModels.storePath(this.spec, f)); }

  /**
   * Vollständig und geprüft? Größe muss stimmen; die Prüfsumme steht nach dem Laden in `<datei>.sha256` (sonst würde
   * jeder Start 1,6 GB lesen). Fehlt der Vermerk (Datei von einer älteren Version geladen), wird einmal nachgerechnet.
   */
  private async check(): Promise<boolean> {
    for (const f of this.spec.files) {
      const file = this.fileOf(f);
      if (!existsSync(file) || statSync(file).size !== f.size) return false;
      const mark = file + ".sha256";
      if (existsSync(mark) && (await readFile(mark, "utf8")).trim() === f.sha256) continue;
      if ((await fileSha256(file)) !== f.sha256) return false;
      writeFileSync(mark, f.sha256);
    }
    return true;
  }

  /** Pfad der ggml-Datei, wenn vollständig und geprüft. */
  async path(): Promise<string | undefined> {
    if (this.download) return undefined;
    this.installed ??= await this.check();
    const file = this.spec.files.find((f) => f.path.endsWith(".bin")) ?? this.spec.files[0]!;
    return this.installed ? this.fileOf(file) : undefined;
  }

  async state() {
    const ready = (await this.path()) !== undefined;
    return {
      id: this.spec.id, name: this.spec.name, license: this.spec.license, size: this.size,
      installed: ready, downloading: this.download !== undefined,
      ...(this.download ? { loaded: this.download.loaded } : {}), ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  start() {
    if (this.download) return;
    const ctl = new AbortController();
    const d = { ctl, loaded: 0, total: this.size };
    this.download = d;
    this.lastError = undefined;
    this.installed = undefined;
    const fetcher = this.cfg.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    void (async () => {
      const errors = localModels.validateSpec(this.spec);
      if (errors.length) throw new Error(errors.join("; "));
      let before = 0;
      for (const f of this.spec.files) {
        const file = this.fileOf(f);
        if (!(existsSync(file) && statSync(file).size === f.size && (await fileSha256(file)) === f.sha256)) {
          const base = before;
          await downloadModelFile(f, file, { fetch: fetcher, signal: ctl.signal, onProgress: (n) => { d.loaded = base + n; } });
        } else writeFileSync(file + ".sha256", f.sha256);
        before += f.size;
        d.loaded = before;
      }
    })().then(
      () => { this.installed = true; this.log.info("whisper model ready", { model: this.spec.id }); },
      (e: unknown) => {
        this.installed = false;
        this.lastError = ctl.signal.aborted ? "cancelled" : e instanceof Error ? e.message : String(e);
        this.log.warning("whisper model download failed", { message: this.lastError });
      },
    ).finally(() => { if (this.download === d) this.download = undefined; });
  }

  cancel() { this.download?.ctl.abort(); }

  async remove() {
    this.cancel();
    for (const f of this.spec.files) {
      const file = this.fileOf(f);
      for (const x of [file, file + ".sha256", file + ".part"]) rmSync(x, { force: true });
    }
    this.installed = false;
    this.lastError = undefined;
  }
}

/**
 * Elija 17.11.: mehrere Modelle zur Auswahl (Katalog: base, small, large-v3-turbo). Eines ist gewählt (Vermerk in
 * `<ordner>/transcription.json`, Standard small); transkribiert wird mit dem gewählten, wenn es geladen ist, sonst mit
 * einem anderen geladenen (wer früher base geladen hat, verliert nichts).
 */
class ServerModels {
  readonly models: ServerModel[];
  private active: string;
  private readonly note: string;

  constructor(dir: string, cfg: WhisperConfig, log: Logger) {
    const specs = cfg.specs ?? (cfg.spec ? [cfg.spec] : localModels.catalogAll("transcription"));
    this.models = specs.map((s) => new ServerModel(s, dir, cfg, log));
    this.note = join(dir, "transcription.json");
    let saved: unknown;
    try { saved = (JSON.parse(readFileSync(this.note, "utf8")) as { active?: unknown }).active; } catch { /* noch nichts gewählt */ }
    const known = (id: unknown): id is string => typeof id === "string" && specs.some((s) => s.id === id);
    this.active = known(saved) ? saved : known(localModels.DEFAULT_TRANSCRIPTION_MODEL) ? localModels.DEFAULT_TRANSCRIPTION_MODEL : specs[0]!.id;
  }

  get(id: unknown): ServerModel | undefined { return this.models.find((m) => m.spec.id === (id ?? this.active)); }

  select(id: string) {
    this.active = id;
    mkdirSync(dirname(this.note), { recursive: true });
    writeFileSync(this.note, JSON.stringify({ active: id }));
  }

  /** Datei des gewählten Modells; ist es nicht geladen, die eines anderen geladenen. */
  async path(): Promise<string | undefined> {
    const chosen = await this.get(undefined)?.path();
    if (chosen) return chosen;
    for (const m of this.models) { const p = await m.path(); if (p) return p; }
    return undefined;
  }

  async state() {
    const all = await Promise.all(this.models.map(async (m) => ({ ...(await m.state()), active: m.spec.id === this.active })));
    return { active: all.find((m) => m.active)!, all };
  }
}

export function registerTranscribeRoutes(router: Router, cfg: WhisperConfig, log: Logger) {
  let queue: Promise<unknown> = Promise.resolve();
  const catalog = !cfg.model && cfg.modelsDir ? new ServerModels(cfg.modelsDir, cfg, log) : undefined;
  const modelPath = async () => (cfg.model ? (existsSync(cfg.model) ? cfg.model : undefined) : await catalog?.path());
  const binPath = () => (cfg.bin && existsSync(cfg.bin) ? cfg.bin : cfg.find?.());
  const ffmpegPath = () => (cfg.ffmpeg && existsSync(cfg.ffmpeg) ? cfg.ffmpeg : cfg.findFfmpeg?.());
  /** Datei dekodieren und in Stücken von 5 min transkribieren; die Zeiten zählen ab Beginn der Aufnahme. */
  const transcribeFile = async (bin: string, model: string, path: string): Promise<TranscriptLine[]> => {
    const file = await open(path, "r");
    let format: ReturnType<typeof audioContainer>;
    try {
      const head = Buffer.alloc(64);
      const { bytesRead } = await file.read(head, 0, 64, 0);
      format = audioContainer(head.subarray(0, bytesRead));
    } finally { await file.close(); }
    if (!format) throw new Error("Unknown audio format");
    if (format === "wav" && (await stat(path)).size <= TRANSCRIBE_BODY_LIMIT) {
      const wav = await readFile(path);
      if (!checkWav(wav)) return localModels.parseWhisperJSON(await submit(bin, model, wav, {}) as localModels.WhisperJSON);
    }
    const ffmpeg = ffmpegPath();
    if (!ffmpeg) throw new Error("ffmpeg is missing on the server");
    const dir = await mkdtemp(join(tmpdir(), "based-decode-"));
    try {
      const pcm = join(dir, "audio.pcm");
      const lines: TranscriptLine[] = [];
      const max = cfg.maxSeconds ?? DECODE_MAX_SECONDS;
      for (let offset = 0; ; offset += localModels.CHUNK_SECONDS) {
        // ffmpeg liest jedes Mal von vorn: spätere Stücke dürfen länger brauchen.
        await decodeToPcm(ffmpeg, path, format, pcm, offset, offset < max ? localModels.CHUNK_SECONDS : 1, 300_000 + offset * 50);
        const data = await readFile(pcm);
        // Weniger als eine Zehntelsekunde: die Aufnahme ist zu Ende.
        if (data.length < PCM_BYTES_PER_SECOND / 10) break;
        if (offset >= max) {
          const text = `[This recording is longer than ${Math.round(max / 360) / 10} hours. The rest was not transcribed.]`;
          lines.push({ start: offset, end: offset, text });
          log.warning("recording transcribed only in part", { seconds: max });
          break;
        }
        const wav = Buffer.concat([wavHeader(data.length), data]);
        for (const l of localModels.parseWhisperJSON(await submit(bin, model, wav, {}) as localModels.WhisperJSON)) {
          lines.push({ start: l.start + offset, end: l.end + offset, text: l.text });
        }
        // Deutlich kürzer als ein Stück: das war das letzte (Opus und AAC lassen am Anfang ein paar Millisekunden weg).
        if (data.length < DECODE_CHUNK_BYTES - PCM_BYTES_PER_SECOND) break;
      }
      return lines;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  let queuedBytes = 0;
  const submit = (bin: string, model: string, wav: Uint8Array, options: { language?: string; prompt?: string; signal?: AbortSignal }) => {
    const run = queue.then(async () => {
      options.signal?.throwIfAborted(); // niemand wartet mehr auf dieses Stück
      const auto = !options.language || options.language === "auto";
      const audio = auto ? speechWav(wav) : wav;
      const cuts = auto ? languageCuts(audio) : [];
      if (!cuts.length) return runWhisper({ ...cfg, bin, model }, wav, options);
      // Whisper detects only one language per call. A deliberate pause gives it a fresh
      // start, with the same cancellation signal and total time budget for the recording.
      const deadline = performance.now() + (cfg.timeoutMs ?? 600_000);
      const languages = new Set<string>();
      const transcription: NonNullable<localModels.WhisperJSON["transcription"]> = [];
      let start = 0;
      for (const end of [...cuts, (audio.length - 44) / 32]) {
        options.signal?.throwIfAborted();
        const timeoutMs = Math.ceil(deadline - performance.now());
        if (timeoutMs <= 0) throw new Error("whisper timed out");
        const samples = audio.subarray(44 + start * 32, 44 + end * 32);
        const part = Buffer.concat([wavHeader(samples.length), samples]);
        const result = await runWhisper({ ...cfg, bin, model, timeoutMs }, part, options) as localModels.WhisperJSON;
        if (!Array.isArray(result.transcription)) throw new Error("Whisper did not return a transcript");
        if (result.result?.language) languages.add(result.result.language);
        for (const line of result.transcription) {
          const from = Math.max(0, Math.min(end - start, line.offsets?.from ?? 0));
          const to = Math.max(from, Math.min(end - start, line.offsets?.to ?? from));
          transcription.push({ ...line, offsets: { from: from + start, to: to + start } });
        }
        start = end;
      }
      return { result: languages.size === 1 ? { language: [...languages][0] } : {}, transcription };
    });
    queue = run.catch(() => undefined);
    return run;
  };
  router.add("GET", "/local/transcribe", async () => {
    const models = await catalog?.state();
    return json({
      engine: "whisper.cpp",
      // Feedback 17. 11.: getrennt melden, was fehlt – das Programm oder das Modell (Einstellungen → Meeting notes).
      engineInstalled: binPath() !== undefined,
      // Kann der Server webm und m4a selbst dekodieren (Sprachnotizen ohne geöffnete App)?
      decoder: ffmpegPath() !== undefined,
      ready: binPath() !== undefined && (await modelPath()) !== undefined,
      // `model`: das gewählte (wie bisher); `models`: alle zur Auswahl, `active` markiert das gewählte.
      model: cfg.model ? { source: "file", installed: existsSync(cfg.model) } : models ? { source: "catalog", ...models.active } : { source: "none", installed: false },
      ...(models ? { models: models.all } : {}),
    });
  });
  // Teil 3d: Modell aus dem Katalog laden lassen (nur Besitzer, nur auf ausdrücklichen Aufruf). `id` wählt das Modell
  // (ohne: das gewählte); „download“ und „select“ machen es zum gewählten.
  router.add("POST", "/local/transcribe/model", async ({ body }) => {
    if (!catalog) return error(cfg.model ? "the server uses its own model file (BASED_WHISPER_MODEL)" : "no models folder", 409);
    let action: unknown, id: unknown;
    try { ({ action, id } = JSON.parse(new TextDecoder().decode(body)) as { action?: unknown; id?: unknown }); } catch { return error("JSON body {action, id?}", 400); }
    const model = catalog.get(id);
    if (!model) return error("unknown model", 404);
    if (action === "download") { catalog.select(model.spec.id); model.start(); }
    else if (action === "select") catalog.select(model.spec.id);
    else if (action === "cancel") model.cancel();
    else if (action === "remove") await model.remove();
    else return error("action must be download, select, cancel or remove", 400);
    return json({ ...(await model.state()), models: (await catalog.state()).all }, action === "download" ? 202 : 200);
  }, { bodyLimit: 1024 });
  router.add("POST", "/local/transcribe", async ({ url, body, signal }) => {
    const bad = checkWav(body);
    if (bad) return error(bad, 400);
    const language = url.searchParams.get("language") ?? "auto";
    if (!LANGUAGE.test(language)) return error("language must be auto or an ISO code", 400);
    // Fachwörter als Startkontext; ohne Steuerzeichen, kurz.
    const prompt = [...(url.searchParams.get("prompt") ?? "")].map((c) => (c.charCodeAt(0) < 32 || c === "\u007f" ? " " : c)).join("").slice(0, 400).trim();
    const model = await modelPath();
    const bin = binPath();
    if (!bin || !model) return error("whisper.cpp or its model is missing on the server", 503);
    if (queuedBytes + body.length > TRANSCRIBE_QUEUE_BYTES) {
      log.warning("transcribe queue is full", { bytes: queuedBytes });
      return { status: 503, json: { error: "The server is still transcribing other recordings. Try again in a few minutes." }, headers: { "Retry-After": "60" } };
    }
    const started = Date.now();
    queuedBytes += body.length;
    try {
      const result = await submit(bin, model, body, { language, signal, ...(prompt ? { prompt } : {}) });
      log.info("transcribed", { seconds: Math.round((body.length - 44) / 32_000), ms: Date.now() - started });
      return json(result);
    } catch (e) {
      if (signal.aborted) return error("cancelled", 499);
      log.warning("transcribe failed", { message: e instanceof Error ? e.message : String(e) });
      return error(e instanceof Error ? e.message : String(e), 500);
    } finally {
      queuedBytes -= body.length;
    }
  }, { bodyLimit: TRANSCRIBE_BODY_LIMIT });
  return async () => {
    const model = await modelPath(), bin = binPath();
    if (!bin || !model) return undefined;
    return async (input: TranscribeInput): Promise<TranscriptLine[]> => {
      if (!(input instanceof Uint8Array)) return transcribeFile(bin, model, input.path);
      const wav = input;
      if (wav.length > TRANSCRIBE_BODY_LIMIT || checkWav(wav)) throw new Error("Invalid recording");
      const json = await submit(bin, model, wav, {});
      return localModels.parseWhisperJSON(json as localModels.WhisperJSON);
    };
  };
}
