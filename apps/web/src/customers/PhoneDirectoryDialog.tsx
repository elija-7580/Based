// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte auf dem Handy. Seit 14.12.2026 zuerst der Abgleich in beide Richtungen (Elijá: „ich brauche einen Sync
// zwischen meiner Kontakte-App am Handy usw. und dem auf Based“): der Server gleicht die Personen mit dem Adressbuch
// des iCloud-Kontos unter Connections ab (apps/server/src/contacts-sync.ts). Am Handy ist nichts einzurichten; die
// Kontakte-App bringt die Karten selbst auf iPhone, Mac und Watch.
//
// Darunter, eingeklappt, das Telefonregister vom 13.12.: ein eigenes, nur lesbares Adressbuch über Tailscale
// (apps/server/src/carddav.ts) – für alle ohne iCloud-Kontakte. Beides zugleich zeigt jede Person doppelt.
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedConfirm, BasedDialog, BasedField } from "@based/ui/astryx";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useState } from "react";
import { connectIntent } from "../connections/intent.js";
import { serverAccess } from "../mail/store.js";
import { copyText } from "../shell/copyText.js";
import { rememberQR } from "../shell/qrText.js";

interface PhoneSetup { server: string; path: string; username: string; password: string; profile: string; people: number }

interface SyncReport { added: number; updated: number; archived: number; addedOnPhone: number; updatedOnPhone: number; deletedOnPhone: number; linked: number; held?: { inBased: number; onPhone: number; approval?: string } }
interface SyncAccount { provider?: string; id: string; name: string; user: string; enabled: boolean; book?: string; linked: number; lastRunMs?: number; error?: string; report?: SyncReport }

function qrDataURL(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return rememberQR("data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })), text);
}

const ago = (ms: number, now = Date.now()) => {
  const min = Math.round((now - ms) / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : min < 24 * 60 ? `${Math.round(min / 60)} h ago` : new Date(ms).toLocaleDateString();
};

/** „214 people in step · synced 2 min ago“ */
export function syncLine(a: SyncAccount, now = Date.now()): string {
  if (!a.enabled) return a.linked ? `Off · ${a.linked} people were in step` : "Off";
  const parts = [a.linked === 1 ? "1 person in step" : `${a.linked} people in step`];
  if (a.lastRunMs) parts.push(`synced ${ago(a.lastRunMs, now)}`);
  return parts.join(" · ");
}

/**
 * Ein weiteres Adressbuch bekommt auch die Leute aus dem ersten (und umgekehrt), und das lässt sich nicht zurücknehmen:
 * dann wird wie unter Connections gefragt. Das erste und einzige Adressbuch bleibt ein Klick.
 */
export const mixesAccounts = (a: Pick<SyncAccount, "id">, all: readonly Pick<SyncAccount, "id" | "enabled" | "linked">[]): boolean =>
  all.some((x) => x.id !== a.id && (x.enabled || x.linked > 0));

/** `old`: Der Server kennt die Frage nicht (404). Alles andere ist ein Ausfall, bei dem Wiederholen hilft. */
type Answer<T> = { value: T } | { failed: "old" | "down" };
async function call<T>(path: string, init: RequestInit = {}): Promise<Answer<T>> {
  try {
    const s = await serverAccess();
    if (!s) return { failed: "down" };
    const r = await fetch(`${s.url.replace(/\/+$/, "")}${path}`, { ...init, headers: { Authorization: `Bearer ${s.token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) } });
    return r.ok ? { value: await r.json() as T } : { failed: r.status === 404 ? "old" : "down" };
  } catch { return { failed: "down" }; }
}
const UNREACHABLE = "The server could not be reached. Try again.";

export const PhoneDirectoryDialog = guarded("PhoneDirectoryDialog", PhoneDirectoryDialogContent);
function PhoneDirectoryDialogContent({ onClose, onConnections }: { onClose: () => void; onConnections: () => void }) {
  const [deletions, setDeletions] = useState<SyncAccount>();
  const [joining, setJoining] = useState<SyncAccount>();
  const [accounts, setAccounts] = useState<SyncAccount[]>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [readOnly, setReadOnly] = useState(false);
  const [setup, setSetup] = useState<PhoneSetup>();
  const [setupProblem, setSetupProblem] = useState<string>();
  /** Die Konten ließen sich nicht laden: „Try again“ holt sie noch einmal. */
  const [unloaded, setUnloaded] = useState(false);
  const [copied, setCopied] = useState<string>();

  const load = useCallback(async () => {
    const s = await serverAccess();
    if (!s) { setProblem("Connect Based to your server first (Settings → Sync). Your contacts are kept in step from there."); return; }
    const r = await call<{ accounts: SyncAccount[] }>("/contacts/v1/sync");
    setUnloaded("failed" in r);
    if ("failed" in r) { setProblem(r.failed === "old" ? "Your server doesn't sync contacts yet. Update it, then try again." : UNREACHABLE); setAccounts([]); return; }
    setProblem(undefined);
    setAccounts(r.value.accounts);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const loadSetup = useCallback(async () => {
    setSetupProblem(undefined);
    const s = await call<PhoneSetup>("/contacts/v1/phone");
    if ("value" in s) setSetup(s.value);
    else setSetupProblem(s.failed === "old" ? "Your server doesn't offer the address book yet. Update it, then try again." : UNREACHABLE);
  }, []);
  useEffect(() => { if (readOnly) void loadSetup(); }, [readOnly, loadSetup]);

  const act = async (a: SyncAccount, path: string, body: object) => {
    setBusy(a.id);
    setProblem(undefined);
    const next = await call<SyncAccount>(path, { method: path.endsWith("/run") ? "POST" : "PUT", body: JSON.stringify(body) });
    setBusy(undefined);
    if ("value" in next) setAccounts((list) => list?.map((x) => (x.id === a.id ? next.value : x)));
    else setProblem(UNREACHABLE);
  };
  const turnOn = (a: SyncAccount) => act(a, `/contacts/v1/sync/${encodeURIComponent(a.id)}`, { enabled: true });
  const copy = (label: string, text: string) => void copyText(text).then((ok) => setCopied(ok ? label : undefined));
  const connect = (id: string) => { connectIntent.set(id); onConnections(); };

  return (
    <BasedDialog open onClose={onClose} title="Sync contacts" width={520} testID="phone-dialog"
      subtitle="Keep the people in Based in step with your address book, both ways. With iCloud they also appear in the Contacts app on your iPhone and Mac."
      actions={<BasedButton label="Done" variant={accounts?.some((a) => a.enabled) || !accounts?.length ? "primary" : "secondary"} onClick={onClose} />}>
      {problem ? <p className="t-desc" role="alert">{problem}</p> : null}
      {unloaded ? <BasedButton label="Try again" onClick={() => void load()} /> : null}

      {accounts && !unloaded ? (
        <section className="phone-sync" data-testid={accounts.length ? "phone-sync-add" : "phone-sync-empty"}>
          {accounts.length ? null : <p className="t-desc">Choose where your contacts are. You sign in once, then Based keeps both sides in step.</p>}
          <span className="phone-sync-actions">
            <BasedButton label="iCloud…" onClick={() => connect("contacts:icloud")} />
            <BasedButton label="Google…" onClick={() => connect("contacts:google")} />
            <BasedButton label="Outlook…" onClick={() => connect("contacts:microsoft")} />
            <BasedButton label="Other…" ariaLabel="Other contact providers…" onClick={() => connect("part:contacts")} />
          </span>
          <p className="t-desc">Turning on sync copies people in both directions. People with an email address or phone number can be uploaded to each enabled account.</p>
        </section>
      ) : null}

      {accounts?.map((a) => (
        <section key={a.id} className="phone-sync" data-testid="phone-sync-account">
          <span className="phone-sync-head">
            <span className="phone-sync-name">
              {a.provider ? <span className="t-desc">{a.user} · {a.book}</span> : null}
              <span className="t-label">{a.name}</span>
              <span className="t-meta" data-testid="phone-sync-status">{syncLine(a)}</span>
            </span>
            {a.enabled ? (
              <span className="phone-sync-actions">
                <BasedButton label={busy === a.id ? "Syncing…" : "Sync now"} variant="ghost" disabled={busy !== undefined} onClick={() => void act(a, `/contacts/v1/sync/${encodeURIComponent(a.id)}/run`, {})} />
                <BasedButton label="Turn off" variant="ghost" disabled={busy !== undefined} onClick={() => void act(a, `/contacts/v1/sync/${encodeURIComponent(a.id)}`, { enabled: false })} />
              </span>
            ) : (
              <BasedButton label={busy === a.id ? "Syncing…" : "Turn on"} variant="primary" disabled={busy !== undefined /* ob gefragt werden muss, steht erst mit der Antwort fest (E8-001) */} onClick={() => (mixesAccounts(a, accounts) ? setJoining(a) : void turnOn(a))} />
            )}
          </span>
          {a.enabled && a.report && !a.error ? <p className="t-desc" data-testid="phone-sync-report">{reportLine(a.report)}</p> : null}
          {a.error ? <p className="t-desc" role="alert" data-testid="phone-sync-error">{a.error}</p> : null}
          {a.report?.held ? <BasedButton label="Apply deletions" variant="danger" disabled={busy !== undefined} onClick={() => setDeletions(a)} /> : null}
        </section>
      ))}
      {accounts?.length ? (
        <p className="t-desc">New contacts in your address book appear in People; people you add here with a phone number or email appear there. Edits go both ways; when both sides change the same field, the address book wins. Photos, addresses and extra numbers stay in the address book.</p>
      ) : null}

      {!readOnly ? (
        <BasedButton label="Without iCloud: read-only address book…" variant="ghost" onClick={() => setReadOnly(true)} />
      ) : null}
      {readOnly && setupProblem ? (
        <section className="phone-sync" data-testid="phone-readonly-failed">
          <p className="t-desc" role="alert">{setupProblem}</p>
          <BasedButton label="Try again" onClick={() => void loadSetup()} />
        </section>
      ) : null}
      {readOnly && setup ? (
        <section className="phone-sync" data-testid="phone-readonly">
          <p className="t-desc">For a phone without iCloud contacts: your server as a read-only address book, through Tailscale. Don't use it together with the sync above, or every person shows up twice.</p>
          <img className="phone-qr" src={qrDataURL(setup.profile)} alt="QR code for the contacts profile" width={160} height={160} data-testid="phone-qr" />
          <ol className="t-desc phone-steps">
            <li>On your iPhone, open Tailscale and make sure it is on.</li>
            <li>Scan the code with the camera and open the link in Safari. Allow the download.</li>
            <li>Open Settings, tap “Profile Downloaded” and install “Based contacts”.</li>
          </ol>
          <p className="t-meta" data-testid="phone-count">{setup.people === 1 ? "1 person with a phone number or email" : `${setup.people} people with a phone number or email`}</p>
          <BasedButton label={copied === "link" ? "Link copied" : "Copy link"} onClick={() => copy("link", setup.profile)} />
          <p className="t-desc">Or add it by hand: Settings → Apps → Contacts → Contacts Accounts → Add Account → Other → Add CardDAV Account.</p>
          <BasedField label="Server" value={`${setup.server.replace(/^https?:\/\//, "")}${setup.path}`} readOnly />
          <BasedField label="User name" value={setup.username} readOnly />
          <BasedField label="Password" value={setup.password} readOnly hint="Opens only this address book, nothing else on your server." />
        </section>
      ) : null}
      <BasedConfirm open={!!joining} onClose={() => setJoining(undefined)} title={`Sync ${joining?.name ?? "this address book"} too?`} actionLabel="Turn on" danger={false}
        description="People from your other address book can be uploaded to this one, and the other way round. Turning sync off later does not take them back."
        onConfirm={async () => { if (joining) await turnOn(joining); setJoining(undefined); }} />
      <BasedConfirm open={!!deletions} onClose={() => setDeletions(undefined)}
        title="Apply contact deletions?" actionLabel="Apply deletions"
        description={`Remove ${deletions?.report?.held?.inBased ?? 0} in Based and ${deletions?.report?.held?.onPhone ?? 0} from ${deletions?.name ?? "this address book"}. Review your contacts before continuing.`}
        onConfirm={async () => {
          if (deletions) await act(deletions, `/contacts/v1/sync/${encodeURIComponent(deletions.id)}/run`, { allowDeletes: true, approvedDeletions: deletions.report?.held?.approval });
          setDeletions(undefined);
        }} />
    </BasedDialog>
  );
}

/** Was der letzte Lauf getan hat, in einem Satz. */
export function reportLine(r: SyncReport): string {
  const parts: string[] = [];
  const n = (k: number, one: string, many: string) => (k === 1 ? one : many.replace("#", String(k)));
  if (r.added) parts.push(n(r.added, "1 contact came from your address book", "# contacts came from your address book"));
  if (r.addedOnPhone) parts.push(n(r.addedOnPhone, "1 person went to your address book", "# people went to your address book"));
  if (r.updated + r.updatedOnPhone) parts.push(n(r.updated + r.updatedOnPhone, "1 edit carried over", "# edits carried over"));
  if (r.archived) parts.push(n(r.archived, "1 person archived (deleted in your address book)", "# people archived (deleted in your address book)"));
  if (r.deletedOnPhone) parts.push(n(r.deletedOnPhone, "1 contact removed from your address book", "# contacts removed from your address book"));
  const waiting = [r.held?.inBased ? `${r.held.inBased} in Based` : "", r.held?.onPhone ? `${r.held.onPhone} in your address book` : ""].filter(Boolean).join(" and ");
  const done = parts.length ? `Last change: ${parts.join(", ")}.` : "";
  if (r.held) return [done, waiting ? `Deletions waiting for your OK: ${waiting}.` : "Deletions are waiting for your OK."].filter(Boolean).join(" ");
  return done || "Everything is in step.";
}
