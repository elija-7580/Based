// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Zählt je Schlüssel, höchstens `limit` in einer Minute. */
export class PerMinute {
  private readonly buckets = new Map<string, { since: number; count: number }>();

  constructor(private readonly limit: number, private readonly now: () => number = Date.now) {}

  /** `false`: Für diese Minute ist es genug. */
  take(key: string): boolean {
    const now = this.now();
    for (const [k, b] of this.buckets) if (b.since + 60_000 <= now) this.buckets.delete(k); else break;
    const bucket = this.buckets.get(key) ?? { since: now, count: 0 };
    this.buckets.set(key, bucket);
    return ++bucket.count <= this.limit;
  }
}
