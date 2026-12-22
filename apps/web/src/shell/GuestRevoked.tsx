// BSD-235 Teil 3: Gast-Link widerrufen oder abgelaufen (/share/v1/me → 401/403/404). Statt eines leeren Gast-
// Arbeitsbereichs ein klarer Hinweis; „Open Based“ startet den eigenen Arbeitsbereich (ohne ?guest=).
// `removed`: der Zugang selbst gilt noch, nennt aber keine Seite mehr (einer eingeladenen Person wurde der Zugriff
// genommen, oder die geteilte Seite ist endgültig gelöscht) – dann ist „link no longer works“ der falsche Satz.
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { EmptyState } from "@astryxdesign/core/EmptyState";

export function GuestRevoked({ onOpenBased, removed = false }: { onOpenBased: () => void; removed?: boolean }) {
  return (
    <Center minHeight="100dvh" padding={6}>
      <EmptyState
        headingLevel={1}
        title={removed ? "This page is no longer shared with you" : "This link no longer works"}
        description={removed ? "The owner removed your access, or deleted the page. Ask them to share it again." : "The owner turned off this link, or it was removed. Ask them for a new one."}
        actions={<Button variant="secondary" label="Open Based" onClick={onOpenBased} />}
      />
    </Center>
  );
}
