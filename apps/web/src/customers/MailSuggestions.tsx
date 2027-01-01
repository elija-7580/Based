// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton, BasedPicker } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import type { Encounter } from "../worker/customers.js";

/** Only look at inbox senders after the user picks a specific account. Never copy bodies or recipients. */
export function MailSuggestions({ onChange }: { onChange: (rows: Encounter[]) => void }) {
  const [accounts, setAccounts] = useState<{ id: string; label: string }[]>();
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const choose = async () => {
    setBusy(true);
    try {
      const api = await (await import("../mail/store.js")).mailApi();
      const items = await api?.accounts() ?? [];
      setAccounts(items.map(a => ({ id: a.id, label: a.email })));
      setStatus(items.length ? "" : "Connect an email account to review senders.");
    } catch { setStatus("Couldn’t load mail accounts. Try again."); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    if (!account) return;
    let live = true;
    const load = async () => {
      const api = await (await import("../mail/store.js")).mailApi();
      if (!api) throw new Error();
      const own = new Set((await api.accounts()).map(a => a.email.toLowerCase()));
      const { threads } = await api.threads({ accountId: account, folder: "inbox", limit: 50 });
      if (!live) return;
      const rows = threads.filter(t => t.accountId === account).flatMap(t => t.participants
        .filter(p => !own.has(p.address.toLowerCase()))
        .map(p => ({ email: p.address, ...(p.name ? { name: p.name } : {}), title: t.subject || "(no subject)", atMs: t.date, source: { kind: "mail" as const, id: t.id } })));
      onChange(rows);
      setStatus("Checked up to 50 recent inbox conversations. Only new contacts appear below.");
    };
    void load().catch(() => { if (live) setStatus("Couldn’t read this inbox. Choose the account again."); });
    return () => { live = false; };
  }, [account, onChange]);
  return <section className="cust-section" aria-label="Mail suggestions">
    {accounts?.length ? <BasedPicker label="Include inbox" testID="sales-inbox" value={account}
      options={[{ id: "", label: "None" }, ...accounts]} onChange={id => {
        if (id === account) return;
        onChange([]);
        setStatus(id ? "Checking inbox…" : "");
        setAccount(id);
      }} /> : <BasedButton label="Review inbox senders" busy={busy} onClick={() => void choose()} />}
    {status ? <p className="t-desc" role="status">{status}</p> : null}
  </section>;
}
