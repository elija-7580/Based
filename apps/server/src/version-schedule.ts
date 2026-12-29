// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { programVersions } from "./program-versions.js";

type Check = () => ReturnType<typeof programVersions>;
const day = 86_400_000;

/** One schedule per host. Only consent and the next due time survive a restart. */
export class VersionSchedule {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: ReturnType<Check> | undefined;
  private report: Awaited<ReturnType<Check>> | undefined;
  private stopped = false;
  private failed = false;
  constructor(private next: number | null, private save: (next: number | null) => void, private probe: Check) {
    if (next !== null) this.arm(Math.max(30_000, Math.min(day, next - Date.now())));
  }

  state() {
    return { enabled: this.next !== null, next: this.next, report: this.report, failed: this.failed };
  }

  configure(enabled: boolean) {
    if (this.stopped || enabled === (this.next !== null)) return;
    const next = enabled ? Date.now() + day : null;
    this.save(next);
    this.next = next;
    this.failed = false;
    clearTimeout(this.timer);
    if (enabled) this.arm(day);
  }

  private arm(delay: number) {
    this.timer = setTimeout(() => {
      if (this.stopped || this.next === null) return;
      const due = Date.now() + day;
      try {
        this.save(due);
        this.next = due;
      } catch {
        // Do not check on behalf of an inaccessible account directory.
        this.failed = true;
        this.arm(day);
        return;
      }
      this.arm(day);
      void this.check().catch(() => { this.failed = true; });
    }, delay);
    this.timer.unref();
  }

  check() {
    this.pending ??= this.probe().then(report => {
      this.failed = false;
      this.report = report;
      return report;
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  dispose() {
    this.stopped = true;
    clearTimeout(this.timer);
  }
}
