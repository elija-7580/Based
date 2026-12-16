// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { parsePairingLink } from "../shell/pairing.js";
import { deviceNode, syncConfig } from "../shell/storage.js";
import { assertEmptyDevice, inspectWorkspace } from "../shell/join.js";
import { LogoIntro } from "../components/LogoIntro.js";
import { PairingCode, ScanPairing, useInvitation, usePairing } from "./Pairing.js";
import "./welcome.css";

export function WorkspaceStart({ begin }: { begin: () => void }) {
  const [join, setJoin] = useState(false);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pairing = usePairing();
  const ticket = token.startsWith("bdp_");
  useInvitation((incoming) => {
    if (busy) return;
    setJoin(true);
    setError("error" in incoming ? incoming.error : "");
    setUrl("config" in incoming ? incoming.config.url : "");
    setToken("config" in incoming ? incoming.config.token : "");
  });
  const changeAddress = (input: string) => {
    const pair = parsePairingLink(input);
    const badLink = !pair && /^(based:\/\/|#pair\?)|#pair\?/i.test(input.trim());
    setUrl(pair?.url ?? (badLink ? "" : input));
    setToken(pair?.token ?? "");
    setError(badLink ? "Invalid or insecure link. Create a new link on the other device." : "");
  };
  const connect = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await assertEmptyDevice();
      if (!globalThis.indexedDB) throw new Error("Device storage is unavailable.");
      let target = { url, token };
      if (ticket) {
        target = await pairing.redeem(target);
        // Keep the issued token in this screen if the network drops or storage fails. A retry must not redeem twice.
        setToken(target.token);
      }
      target = await inspectWorkspace(target);
      await assertEmptyDevice();
      if (deviceNode.get() || await syncConfig.load()) {
        setError("Another tab started Based. Reload before connecting.");
        return;
      }
      await syncConfig.save(target).catch(() => { throw new Error("Could not save the device. Check available storage and try Connect again."); });
      begin();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
    } finally { setBusy(false); }
  };
  return <main className="content welcome workspace-start" data-testid="workspace-start">
    <div className="column">
      <header className="welcome-head">
        <LogoIntro />
        <h1 className="t-title">{join ? "Open your workspace" : "Where do you want to start?"}</h1>
        <p className="t-desc welcome-lead">{join
          ? ticket ? "Check the server address. Connect only if you created this invitation on your other device."
            : "Open Sync & server on your other device and choose Pair a device. Paste the link here or enter your server and device token."
          : "Start with an empty workspace stored on this device, or pair with your existing Based server to sync across devices."}</p>
      </header>
      {join ? <form className="welcome-tour" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <BasedField label="Server address or pairing link" autoFocus={!ticket} autoComplete="off" disabled={busy} value={url} onChange={changeAddress} />
        {!ticket ? <>
          <ScanPairing disabled={busy} onLink={changeAddress} />
          <BasedField label="Device token" type="password" autoComplete="off" disabled={busy} value={token} onChange={setToken} />
        </> : null}
        {pairing.code ? <PairingCode {...pairing} /> : null}
        {error ? <p role="alert" className="t-desc">{error}</p> : null}
        {!pairing.code ? <footer className="tour-actions">
          <BasedButton label="Back" type="button" variant="ghost" disabled={busy} onClick={() => { setJoin(false); changeAddress(""); }} />
          <BasedButton label="Connect" type="submit" variant="primary" busy={busy} disabled={!url.trim() || !token.trim()} />
        </footer> : null}
      </form> : <div className="welcome-choices">
        <BasedButton label="Start on this device" variant="primary" onClick={begin} />
        <BasedButton label="Open an existing workspace" onClick={() => setJoin(true)} />
      </div>}
      <p className="t-desc">{join ? "A device token gives this device access to the workspace. You can revoke it later from the main device." : "You can connect mail, calendars and models later in Connections."}</p>
    </div>
  </main>;
}
