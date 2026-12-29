// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ensureRuntimeDir } from "./runtime-accounts.js";
import { CodingError, parseChatEvents, type ChatImage, type CodingSessions, type StoredChatEvent } from "@based/brain";

type Job = { id: string; at: number; count: number; agentId: string; account?: string; model?: string; thinking?: string; cwd: string; events: StoredChatEvent[]; failed?: boolean };

function isJob(value: unknown): value is Job {
  if (!value || typeof value !== "object") return false;
  const j = value as Partial<Job>;
  return typeof j.id === "string" && !!j.id && typeof j.agentId === "string" && !!j.agentId &&
    typeof j.cwd === "string" && j.cwd.startsWith("/") && (j.account === undefined || typeof j.account === "string") &&
    (j.model === undefined || typeof j.model === "string") && (j.thinking === undefined || typeof j.thinking === "string") &&
    Number.isSafeInteger(j.at) && Number.isSafeInteger(j.count) && Array.isArray(j.events) &&
    j.count === j.events.length && parseChatEvents(j.events).length === j.count &&
    (j.failed === undefined || typeof j.failed === "boolean");
}

const instruction = "Continue the previous request from where the usage limit stopped you. Check the current work first. Do not repeat completed actions.";

/** One deliberate reservation on the same account. Claim before dispatch, never replay a possibly sent prompt. */
export class ResetQueue {
  private timer?: ReturnType<typeof setTimeout>;
  private jobs: Job[] = [];
  private readonly file: string;
  private disposed = false;
  private readonly starting = new Map<string, { stopped: boolean }>();
  private blocked = false;

  constructor(private coding: CodingSessions, private root: string, private warn: (message: string) => void = () => {}) {
    this.file = join(root, "resume.json");
    if (existsSync(this.file)) {
      try {
        const jobs: unknown = JSON.parse(readFileSync(this.file, "utf8"));
        if (!Array.isArray(jobs) || !jobs.every(isJob) || new Set(jobs.map(j => j.id)).size !== jobs.length) throw Error();
        this.jobs = jobs;
      } catch {
        try {
          renameSync(this.file, this.file + ".unreadable-" + randomUUID());
          this.warn("Moved unreadable resume.json aside. Check scheduled sessions before resuming.");
        } catch {
          this.blocked = true;
          this.warn("Could not move unreadable resume.json aside. Scheduling is unavailable.");
        }
      }
      this.arm();
    }
  }

  list() { return this.jobs.map(({ id, agentId, at, failed }) => ({ id, agentId, at, ...(failed && { failed }) })); }

  private save(jobs: Job[]) {
    if (this.blocked) throw new CodingError("Check the server’s scheduled sessions file.", 503);
    if (this.disposed) throw new CodingError("The server is shutting down.", 503);
    ensureRuntimeDir(this.coding, this.root);
    if (!jobs.length) {
      if (existsSync(this.file)) unlinkSync(this.file);
    } else {
      const file = join(this.root, randomUUID());
      writeFileSync(file, JSON.stringify(jobs), { flag: "wx", mode: 0o600 });
      renameSync(file, this.file);
    }
    this.jobs = jobs;
    this.arm();
  }

  async schedule(id: string) {
    const { events, session: s } = await this.coding.events(id, 0);
    this.checkAvailable(id);
    const at = s.limit?.reset;
    if (!at || at <= Date.now() || !["idle", "failed"].includes(s.state) || this.jobs.some(j => j.id === id))
      throw new CodingError("No upcoming reset for this session.", 409);
    this.save([...this.jobs, { id, at, count: s.eventCount, agentId: s.agentId, ...(s.account && { account: s.account }),
      ...(s.model && { model: s.model }), ...(s.thinking && { thinking: s.thinking }), cwd: s.cwd, events }]);
  }

  private checkAvailable(id: string) {
    if (this.disposed) throw new CodingError("The server is shutting down.", 503);
    if (this.starting.has(id)) throw new CodingError("This session is already continuing. Check its progress in Coding.", 409);
  }

  // The timer and an explicit switch must claim the source before awaiting the CLI.
  // Leave the journal untouched until a switch succeeds so that failure restores its timer.
  private begin(id: string) {
    this.checkAvailable(id);
    const attempt = { stopped: false };
    this.starting.set(id, attempt);
    this.arm();
    return attempt;
  }

  async handoff(id: string, start: () => ReturnType<CodingSessions["create"]>) {
    const attempt = this.begin(id);
    try {
      const view = await start();
      if (this.disposed || attempt.stopped) {
        if (view.state === "idle" && view.id !== id) this.coding.close(view.id);
        throw new CodingError("The switch was stopped.", 409);
      }
      if (view.state === "idle") this.stop(id);
      return view;
    } finally {
      this.starting.delete(id);
      this.arm();
    }
  }

  prompt(id: string, text: string, files?: string[], images?: readonly ChatImage[]) {
    this.checkAvailable(id);
    const job = this.jobs.find(j => j.id === id);
    this.stop(id);
    try {
      this.coding.prompt(id, text, files, images);
    } catch (error) {
      // A refused prompt has not been dispatched. An unexpected error needs a manual retry.
      if (job) this.save([...this.jobs, error instanceof CodingError ? job : { ...job, failed: true }]);
      throw error;
    }
  }

  stop(id: string) {
    if (this.jobs.some(j => j.id === id)) this.save(this.jobs.filter(j => j.id !== id));
    const attempt = this.starting.get(id);
    if (attempt) attempt.stopped = true;
  }

  retry(id: string) {
    this.checkAvailable(id);
    const job = this.jobs.find(j => j.id === id && j.failed);
    if (!job) throw new CodingError("No failed reset for this session.", 409);
    this.save(this.jobs.map(j => j === job ? { ...j, failed: false, at: Date.now() } : j));
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private arm(minimumWait = 0) {
    clearTimeout(this.timer);
    const pending = this.jobs.filter(j => !j.failed && !this.starting.has(j.id));
    if (this.disposed || !pending.length) return;
    const next = pending.reduce((at, job) => Math.min(at, job.at), Infinity);
    const wait = Math.max(minimumWait, Math.min(2_000_000_000, next - Date.now()));
    this.timer = setTimeout(() => { void this.run().catch(() => this.warn("Could not save the scheduled session. Check server storage.")); }, wait);
    this.timer.unref();
  }

  async run(now = Date.now()) {
    if (this.disposed) return;
    const job = this.jobs.find(j => !j.failed && j.at <= now && !this.starting.has(j.id));
    if (!job) { this.arm(); return; }
    const current = this.coding.get(job.id);
    // Keep the reservation until startup finishes. The person can still cancel it,
    // and shutdown before dispatch leaves it for the next server.
    this.begin(job.id);
    let claimed = false;
    try {
      if (current && (current.eventCount !== job.count || current.state === "closed" || current.state === "running" || !current.limit)) return this.stop(job.id);
      const view = current?.state === "idle" ? current : await this.coding.create({
        agentId: job.agentId, account: job.account, model: job.model, thinking: job.thinking, cwd: job.cwd, mode: "askEdits", recovery: job.events,
      });
      if (this.disposed || !this.jobs.includes(job)) {
        if (view !== current && view.state === "idle") this.coding.close(view.id);
        return;
      }
      if (view.state !== "idle") throw new CodingError("Session did not start.", 409);
      this.stop(job.id);
      claimed = true;
      this.coding.prompt(view.id, instruction);
      return view.id;
    } catch {
      if (this.disposed || (!claimed && !this.jobs.includes(job))) return;
      // Preserve the transcript for an explicit retry. Never log the exception or
      // let one refused launch cancel independent timers.
      this.warn("Scheduled session could not resume. Check the program and retry in Coding.");
      this.save([...this.jobs.filter(j => j !== job), { ...job, failed: true }]);
    } finally {
      this.starting.delete(job.id);
      // A failure to persist the reservation must not create a tight timer loop.
      if (this.jobs.includes(job)) this.arm(30_000);
    }
  }
}
