// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Attrappe für `MailApi` im Speicher: Konten und Nachrichten, Unterhaltungen nach `threadId`, und ein Protokoll der
// Schreibschritte. Nur was die Werkzeuge brauchen; der Rest wirft.
import { MAIL_ROLES, MailError, type MailAccount, type MailApi, type MailMessage, type MailSendInput, type MailThread, type MailThreadQuery, type MailThreadSummary } from "../src/mail/index.js";

export const account = (id: string, email: string, over: Partial<MailAccount> = {}): MailAccount => ({
  id, name: email, email, user: email, imap: { host: "imap.example.org", port: 993, secure: true }, smtp: { host: "smtp.example.org", port: 465, secure: true },
  state: "connected", unread: 0, ...over,
});

export const message = (id: string, over: Partial<MailMessage> = {}): MailMessage => ({
  id, accountId: "a1", folder: "INBOX", threadId: `t-${id}`, from: { name: "Ann Lee", address: "ann@x.org" }, to: [{ address: "me@based.test" }], cc: [], bcc: [], replyTo: [],
  subject: "Hello", snippet: "", date: new Date(2026, 11, 11, 12, 30).getTime(), unread: true, flagged: false, answered: false, hasAttachments: false,
  text: "Hello there.", remoteImages: false, attachments: [], ...over,
});

export interface FakeMail extends MailApi {
  log: { op: string; ids?: string[]; flags?: unknown; to?: string; input?: MailSendInput }[];
  messages: MailMessage[];
  queries: MailThreadQuery[];
}

const folderOf = (m: MailMessage) => MAIL_ROLES.find((r) => m.folder.toLowerCase() === r) ?? "inbox";

export function fakeMail(accounts: MailAccount[], messages: MailMessage[] = [], opts: { failSend?: string } = {}): FakeMail {
  const no = (): never => { throw new MailError("Not part of the fake.", 501); };
  const summary = (list: MailMessage[]): MailThreadSummary => {
    const sorted = [...list].sort((a, b) => a.date - b.date), last = sorted[sorted.length - 1]!;
    return {
      id: last.threadId, accountId: last.accountId, subject: sorted[0]!.subject, participants: sorted.map((m) => m.from).filter((f, i, all) => all.findIndex((x) => x.address === f.address) === i),
      snippet: last.snippet || last.text.slice(0, 200), date: last.date, count: sorted.length, unread: sorted.some((m) => m.unread), flagged: sorted.some((m) => m.flagged),
      hasAttachments: sorted.some((m) => m.hasAttachments), messageIds: sorted.map((m) => m.id),
    };
  };
  const api: FakeMail = {
    log: [], messages, queries: [],
    accounts: async () => accounts,
    addAccount: no, testAccount: no, updateAccount: no, removeAccount: no, syncAccount: no, folders: no, wait: no,
    threads: async (q: MailThreadQuery = {}) => {
      api.queries.push(q);
      const groups = new Map<string, MailMessage[]>();
      for (const m of api.messages) {
        if (q.accountId && m.accountId !== q.accountId) continue;
        if (folderOf(m) !== (q.folder ?? "inbox")) continue;
        groups.set(m.threadId, [...(groups.get(m.threadId) ?? []), m]);
      }
      let all = [...groups.values()].map(summary).sort((a, b) => b.date - a.date);
      if (q.unread) all = all.filter((t) => t.unread);
      if (q.flagged) all = all.filter((t) => t.flagged);
      if (q.before !== undefined) all = all.filter((t) => t.date < q.before! || (t.date === q.before && !!q.beforeId && t.id > q.beforeId));
      if (q.q && /^after:\d{4}-\d{2}-\d{2}$/.test(q.q)) all = all.filter(t => t.date >= Date.parse(q.q!.slice(6)));
      else if (q.q) all = all.filter((t) => `${t.subject} ${t.snippet}`.toLowerCase().includes(q.q!.toLowerCase()));
      const limit = q.limit ?? 50;
      return { threads: all.slice(0, limit), more: all.length > limit };
    },
    thread: async (id: string): Promise<MailThread> => {
      const list = api.messages.filter((m) => m.threadId === id).sort((a, b) => a.date - b.date);
      if (!list.length) throw new MailError("This conversation no longer exists.", 404);
      return { ...summary(list), messages: list };
    },
    message: async (id: string) => {
      const m = api.messages.find((x) => x.id === id);
      if (!m) throw new MailError("This message no longer exists.", 404);
      return m;
    },
    setFlags: async (ids, flags) => {
      api.log.push({ op: "flags", ids: [...ids], flags });
      for (const m of api.messages) if (ids.includes(m.id)) { if (flags.unread !== undefined) m.unread = flags.unread; if (flags.flagged !== undefined) m.flagged = flags.flagged; }
    },
    move: async (ids, to) => { api.log.push({ op: "move", ids: [...ids], to }); },
    send: async (input) => {
      if (opts.failSend) throw new MailError(opts.failSend, 502);
      api.log.push({ op: "send", input });
    },
    saveDraft: async (input) => { api.log.push({ op: "draft", input }); },
  };
  return api;
}
