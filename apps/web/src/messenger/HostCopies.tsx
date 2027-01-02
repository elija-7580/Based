// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState } from "react";
import { BasedButton, BasedConfirm } from "@based/ui/astryx";
import { Group, Lines, Note, Row } from "../screens/settings/parts.js";
import { syncConfig } from "../shell/storage.js";
import { HostError, isGone } from "./host.js";
import { findCopies, releaseAll, releaseChat, remembered, startKept, type Copies, type Copy } from "./kept.js";
import { label, threadKey } from "./model.js";
import { KEPT_HERE } from "./session.js";

const OFF = "Beeper is switched off on the Based host, or Based there is too old for this. Without Beeper, Based deletes its copies when it starts.";
const sameCopy = (a: Copy, b: Copy) => threadKey(a.chat) === threadKey(b.chat) && a.userID === b.userID;
const message = (e: unknown) => e instanceof Error ? e.message : "Could not reach Based. Check your connection.";

/**
 * What the Based host stores, whether or not this device shows it. Listing is a separate step and brings names only.
 * `kept` is the number the host gave when this device last asked for the accounts.
 */
export function HostCopies({ kept, onKept }: { kept: number; onKept: (count: number) => void }) {
  const [found, setFound] = useState<{ copies: Copies; server: unknown }>();
  const [asking, setAsking] = useState<Copy | "all">();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  // A list from another connection, or from before another tab deleted something, says nothing any more.
  const copies = found?.server === syncConfig.get() ? found?.copies : undefined;
  useEffect(() => {
    const changed = (e: StorageEvent) => { if (e.key === KEPT_HERE || e.key === null) setFound(undefined); };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      setNote(await action());
    } catch (e) {
      if (!isGone(e)) setNote(message(e));
    } finally { setBusy(false); }
  }
  const list = () => run(async () => {
    const server = syncConfig.get();
    setFound(undefined);
    const answer = await findCopies().catch((e: unknown) => { throw e instanceof HostError && e.status === 404 ? new Error(OFF) : e; });
    setFound({ copies: answer, server });
    onKept(answer.list.length);
    return answer.problem ?? (answer.list.length ? "" : `No copies on ${answer.device}.`);
  });
  const remove = (target: Copy | "all") => run(async () => {
    const problem = target === "all" ? await releaseAll() : await releaseChat(target.chat, true, target.userID);
    const left = target === "all" ? [] : copies?.list.filter(c => !sameCopy(c, target)) ?? [];
    setFound(now => now && { ...now, copies: { ...now.copies, list: left, problem, unreadable: target === "all" ? !!problem : now.copies.unreadable } });
    onKept(left.length);
    return problem ?? (target === "all" ? "All copies deleted." : "Copy deleted.");
  });
  const show = () => {
    startKept();
    setFound(undefined);
    setNote("Showing the kept chats on this device.");
  };
  const some = copies ? copies.list.length > 0 : kept > 0;

  return <Lines>
    <Row label="Copies on the Based host" hint={kept > 0 && !remembered()
      ? `${kept === 1 ? "1 chat is" : `${kept} chats are`} kept there. This device does not show ${kept === 1 ? "it" : "them"}.`
      : "Chats you keep up to date are stored there, also while this device is disconnected. The list shows names only."}>
      <BasedButton label={copies ? "Refresh list" : "List copies"} disabled={busy} onClick={() => void list()} />
      {some && !remembered() && <BasedButton label="Show on this device" disabled={busy} onClick={show} />}
    </Row>
    {!!copies?.list.length && <Group>{copies.list.map(copy => <Row key={threadKey(copy.chat) + copy.userID} label={label(copy.chat)}
      hint={"Last refreshed " + new Date(copy.at).toLocaleString()}>
      <BasedButton label="Delete copy" ariaLabel={"Delete copy · " + label(copy.chat)} variant="ghost" disabled={busy} onClick={() => setAsking(copy)} />
    </Row>)}</Group>}
    {copies && (copies.list.length > 0 || copies.unreadable) && <BasedButton label="Delete all copies" variant="ghost" disabled={busy} onClick={() => setAsking("all")} />}
    <p role="status" className="t-desc">{note}</p>
    {remembered() && <Note>To stop showing them only here, use Disconnect. That deletes nothing on the host.</Note>}
    <BasedConfirm open={!!asking} busy={busy} actionLabel={asking === "all" ? "Delete all copies" : "Delete copy"}
      title={!asking || asking === "all" ? "Delete all copies on the Based host?" : `Delete the copy of ${label(asking.chat)}?`}
      description="This deletes the stored messages with your notes and drafts for all your devices. Nothing changes in Beeper."
      onClose={() => setAsking(undefined)} onConfirm={() => asking ? remove(asking) : undefined} />
  </Lines>;
}
