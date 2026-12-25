// BSD-235 Teil 3: Gast-Link widerrufen oder abgelaufen (/share/v1/me → 401/403/404). Statt eines leeren Gast-
// Arbeitsbereichs ein klarer Hinweis; „Open Based“ startet den eigenen Arbeitsbereich (ohne ?guest=).
// `removed`: der Zugang selbst gilt noch, nennt aber keine Seite mehr (einer eingeladenen Person wurde der Zugriff
// genommen, oder die geteilte Seite ist endgültig gelöscht) – dann ist „link no longer works“ der falsche Satz.
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { MemberAccount } from "../screens/settings/MemberAccount.js";
import type { SyncConfig } from "../worker/protocol.js";

/**
 * `member` (24.12.2026): ein Mitglied des Servers (eigenes Konto), dem noch keine Seite freigegeben ist. Das ist kein
 * Fehler: ein Satz, wer angemeldet ist, neu laden und das Konto-Menü.
 */
export function GuestRevoked({ onOpenBased, removed = false, signedOut = false, member }: { onOpenBased: () => void; removed?: boolean; signedOut?: boolean; member?: { login: string; server: SyncConfig; onSignedOut: () => void } | undefined }) {
  if (member) return (
    <Center minHeight="100dvh" padding={6}>
      <EmptyState
        headingLevel={1}
        title="Nothing is shared with you yet"
        description={`You are signed in as ${member.login}. Ask the person who manages this workspace to share a page with you, then reload.`}
        actions={<>
          <Button variant="secondary" label="Reload" onClick={() => location.reload()} />
          <MemberAccount server={member.server} onSignedOut={member.onSignedOut} />
        </>}
      />
    </Center>
  );
  return (
    <Center minHeight="100dvh" padding={6}>
      <EmptyState
        headingLevel={1}
        title={signedOut ? "Your access on this device ended" : removed ? "This page is no longer shared with you" : "This link no longer works"}
        description={signedOut ? "Sign in again, or ask the person who shared with you." : removed ? "The owner removed your access, or deleted the page. Ask them to share it again." : "The owner turned off this link, or it was removed. Ask them for a new one."}
        actions={<Button variant="secondary" label="Open Based" onClick={onOpenBased} />}
      />
    </Center>
  );
}
