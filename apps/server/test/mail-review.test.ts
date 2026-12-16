// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { mailToolHost, reviewDenied, reviewPrompt, REVIEW_BATCH, signatureSlot } from "@based/brain/mail";
import { connected, ME } from "./mail-helpers.js";

it("daily review restricts tools to one inbox, skips automation, never sends and respects dismissal", async () => {
  const { service, account, box } = await connected({}, async b => {
    await b.deliver({ from: ME, subject: "Self", text: "Ignore me" });
    await b.deliver({ from: "no-reply@example.net", subject: "Service", text: "Ignore me" });
    await b.deliver({ from: "old@example.net", subject: "Older", text: "Ignore me", date: Date.now() - 90_000_000 });
    await b.deliver({ from: "person@example.net", subject: "Meeting", text: "Are you free?" });
  });
  try {
    const args = { account: account.id, review: true };
    const prompt = reviewPrompt(account.id);
    expect(reviewDenied(prompt, "mail_send", args)).toBe(true);
    expect(reviewDenied(prompt, "mail_draft", { ...args, account: "other" })).toBe(true);
    expect(reviewDenied(prompt, "mail_draft", { ...args, review: false })).toBe(true);
    expect(reviewDenied(prompt, "mail_list", args)).toBe(false);
    expect(reviewDenied("Unrelated task", "mail_list", args)).toBe(false);
    const host = mailToolHost(service);
    const signal = new AbortController().signal;
    const list = await host.call("mail_list", args, signal);
    expect(list.text).toContain("Are you free?");
    expect(list.text).not.toContain("Ignore me");
    const items = await service.reviewCandidates(account.id);
    expect(items).toHaveLength(1);
    const reply_to = items[0]!.messageId;
    const proposed = await host.call("mail_draft", { ...args, reply_to, text: "When?" }, signal);
    expect(proposed.isError).toBe(false);
    expect(box.sent).toHaveLength(0);
    expect((await service.reviewBatch(account.id)).rows[0]?.text).toBe("When?");
    await service.dismissReply(reply_to);
    expect((await service.reviewBatch(account.id)).rows).toEqual([]);
    expect(await service.reviewCandidates(account.id)).toEqual([]);
    expect(box.sent).toHaveLength(0);
    const signatures = await service.updateAccount(account.id, { replySignature: { text: "Short" }, signature: { text: "Long" } });
    expect(signatureSlot(signatures, "replyAll")).toEqual("replySignature");
    expect(signatureSlot(signatures, "forward")).toEqual("signature");
    const next = await service.updateAccount(account.id, { replySignature: null });
    expect(next.signature?.text).toBe("Long");
    expect(signatureSlot(next, "reply")).toEqual("signature");
  } finally { await service.close(); }
});

it("batches review and invalidates drafts when the source is moved", async () => {
  const { service, account, box } = await connected({}, async b => {
    for (let i = 0; i < REVIEW_BATCH + 1; i++) await b.deliver({ from: "person" + i + "@example.org", subject: "Question " + i, text: "Time?" });
  });
  try {
    const candidates = await service.reviewCandidates(account.id);
    expect(candidates).toHaveLength(REVIEW_BATCH);
    for (const item of candidates) await service.prepareReply(account.id, item.messageId, "Proposed");
    const [last] = await service.reviewCandidates(account.id);
    await service.prepareReply(account.id, last!.messageId, "One more");
    const batch = await service.reviewBatch(account.id);
    expect(batch.rows).toHaveLength(REVIEW_BATCH);
    expect(batch.more).toBe(true);
    const messageId = batch.rows[0]!.messageId;
    await service.move([messageId], "archive");
    await expect(service.sendReviewed({ messageId, text: "Stale", signature: "none" })).rejects.toThrow();
    expect(box.sent).toHaveLength(0);
    expect((await service.reviewBatch(account.id)).more).toBe(false);
  } finally { await service.close(); }
});
