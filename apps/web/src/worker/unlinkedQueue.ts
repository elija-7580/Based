// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

type MentionRequests = { ids: number[]; pageID: string };

/**
 * Wartende Anfragen zu derselben Seite teilen sich den Durchlauf. Der laufende nimmt keine mehr an: Er sucht den Titel
 * vom Beginn, und wer jetzt fragt, hat die Seite vielleicht gerade umbenannt.
 */
export class UnlinkedQueue {
  private readonly waiting = new Map<string, MentionRequests>();
  private active: MentionRequests | undefined;

  constructor(private readonly cancel: (id: number) => void) {}

  add(pageID: string, id: number): void {
    const group = this.waiting.get(pageID) ?? { ids: [], pageID };
    group.ids.push(id);
    this.waiting.delete(pageID);
    this.waiting.set(pageID, group);
    if (this.waiting.size > 4) {
      const oldest = this.waiting.values().next().value!;
      this.waiting.delete(oldest.pageID);
      for (const id of oldest.ids) this.cancel(id);
    }
  }

  get waitingForScan(): boolean { return this.waiting.size > 0 && !this.active; }

  async scan<T>(run: (pageID: string) => Promise<T>, reply: (ids: number[], result: T) => void, fail: (ids: number[], error: unknown) => void): Promise<void> {
    const group = this.waiting.values().next().value;
    if (!group || this.active) return;
    this.waiting.delete(group.pageID);
    this.active = group;
    try {
      const result = await run(group.pageID);
      reply(group.ids, result);
    } catch (e) {
      fail(group.ids, e);
    } finally { this.active = undefined; }
  }

  stop(): void {
    for (const group of [...this.waiting.values(), ...(this.active ? [this.active] : [])]) {
      for (const id of group.ids.splice(0)) this.cancel(id);
    }
    this.waiting.clear();
  }
}
