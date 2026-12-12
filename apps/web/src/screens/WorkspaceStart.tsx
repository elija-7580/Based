// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { parsePairingLink } from "../desktop/localServer.js";
import { deviceNode, syncConfig } from "../shell/storage.js";
import { assertEmptyDevice, inspectWorkspace, redeemPairing } from "../shell/join.js";
import "./welcome.css";

export function WorkspaceStart({ begin }: { begin: () => void }) {
  const [join, setJoin] = useState(false);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connect = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await assertEmptyDevice();
      const target = token.startsWith("bdp_")
        ? await redeemPairing({ url, token }, setCode, AbortSignal.timeout(120000))
        : await inspectWorkspace({ url, token });
      await assertEmptyDevice();
      if (deviceNode.get() || await syncConfig.load()) {
        setError("Another tab started Based. Reload before connecting.");
        return;
      }
      if (!globalThis.indexedDB) throw new Error("Device storage is unavailable.");
      await syncConfig.save(target).catch(() => { throw new Error("Could not save your device token. Check device storage."); });
      begin();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
    } finally { setBusy(false); setCode(""); }
  };
  return <main className="content welcome" data-testid="workspace-start">
    <div className="column">
      <header className="welcome-head">
        <h1 className="t-title">{join ? "Open your workspace" : "Where do you want to start?"}</h1>
        <p className="t-desc welcome-lead">{join ? "Paste a pairing link or enter the server address and token. Check the address before connecting." : "Work offline without an account, or open the workspace you already use on another device."}</p>
      </header>
      {join ? <form className="welcome-tour" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <BasedField label="Server address or pairing link" autoFocus autoComplete="off" disabled={busy} value={url} onChange={(v) => {
          const pair = parsePairingLink(v);
          setUrl(pair?.url ?? v);
          setToken(pair?.token ?? "");
          setError("");
        }} />
        <BasedField label="Device token" type="password" autoComplete="off" disabled={busy} value={token} onChange={setToken} />
        {code ? <p role="status">Enter <strong>{code}</strong> on the device that created the link. Keep this window open.</p> : null}
        {error ? <p role="alert" className="t-desc">{error}</p> : null}
        <footer className="tour-actions">
          <BasedButton label="Back" type="button" variant="ghost" disabled={busy} onClick={() => { setJoin(false); setToken(""); setUrl(""); setError(""); }} />
          <BasedButton label="Connect" type="submit" variant="primary" busy={busy} disabled={!url.trim() || !token.trim()} />
        </footer>
      </form> : <div className="welcome-choices">
        <BasedButton label="Start on this device" variant="primary" onClick={begin} />
        <BasedButton label="Open an existing workspace" onClick={() => setJoin(true)} />
      </div>}
      <p className="t-desc">You can set up mail, calendars and AI later in Settings → Connections.</p>
    </div>
  </main>;
}
