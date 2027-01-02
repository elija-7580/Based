// Kleine Bausteine der Einstellungs-Abschnitte (Astryx): Gruppe = Liste mit Haarlinien, Zeile = Beschriftung links,
// Bedienung rechts, Wegzeile = führt auf eine andere Seite.
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { StatusCircle } from "@based/ui";
import type { ReactNode } from "react";
import { Icon, type IconName } from "../../icons.js";
import "./settings.css";

/** Stände der Synchronisierung, die jemand sehen muss; alle anderen bleiben still. */
export const SYNC_PROBLEM: ReadonlySet<string> = new Set(["error", "offline", "memory"]);

/** Gruppen einer Seite, die ohne Überschriften auskommen (Overview), mit dem Abstand der Abschnitte. */
export const Groups = ({ children }: { children: ReactNode }) => <VStack gap={6}>{children}</VStack>;

/** Zeilen untereinander, dazwischen je eine Haarlinie. Seit 25.12.2026 ohne Kasten (Gestaltung v13: volle Fläche). */
export function Group({ children }: { children: ReactNode }) {
  return <VStack gap={0} className="settings-group">{children}</VStack>;
}

export interface SettingsLink { id: string; label: string; hint?: ReactNode; icon?: IconName; /** Ein eigenes Zeichen statt `icon` (Logo eines Anbieters). */ sign?: ReactNode; value?: ReactNode; onOpen: () => void }

/** Wegzeilen: führen auf eine andere Seite der Einstellungen. Rechts der Stand (falls es einen gibt) und ein Pfeil. */
export function LinkRows({ label, links }: { label: string; links: readonly SettingsLink[] }) {
  return (
    <List aria-label={label} className="settings-links">
      {links.map((l) => (
        <ListItem key={l.id} data-testid={"settings-open-" + l.id} onClick={l.onOpen}
          {...(l.sign || l.icon ? { startContent: <span className="settings-nav-icon" aria-hidden>{l.sign ?? <Icon name={l.icon!} size={16} />}</span> } : {})}
          label={<Text type="label" weight="semibold">{l.label}</Text>}
          description={l.hint}
          endContent={<HStack gap={2} vAlign="center">
            {l.value !== undefined ? <Text type="body" color="secondary">{l.value}</Text> : null}
            <span className="settings-nav-icon" aria-hidden><Icon name="right" size={16} /></span>
          </HStack>} />
      ))}
    </List>
  );
}

/** Eine Einstellung: links Name und Hinweis, rechts die Bedienung. `labelID` verbindet die Bedienung mit dem Namen. */
export function Row({ label, icon, hint, labelID, children }: { label: string; /** Zeichen vor dem Namen (Logo eines Anbieters). */ icon?: ReactNode; hint?: ReactNode; labelID?: string; children?: ReactNode }) {
  return (
    <HStack gap={4} hAlign="between" vAlign="center" wrap="wrap" className="settings-row">
      <StackItem size="fill">
        <VStack gap={0}>
          <Text type="label" weight="semibold" display="block" {...(labelID ? { id: labelID } : {})}>{icon ? <span className="model-name">{icon}{label}</span> : label}</Text>
          {hint ? <Text type="supporting" color="secondary" display="block">{hint}</Text> : null}
        </VStack>
      </StackItem>
      {children}
    </HStack>
  );
}

/** Nur-Lese-Wert in einer Zeile (Daten in Mono). */
export function Value({ children, mono = false, testID }: { children: ReactNode; mono?: boolean; testID?: string }) {
  return <Text type={mono ? "code" : "body"} color="secondary" {...(mono ? { "data-selectable": "" } : {})} {...(testID ? { "data-testid": testID } : {})}>{children}</Text>;
}

/** Ein Befehl mitten im Satz: Mono in der Größe des Satzes, markierbar, ohne Backticks (#608). */
export function Command({ children }: { children: string }) {
  return <Text type="code" color="secondary" className="settings-command" data-selectable="" data-testid="command">{children}</Text>;
}

/** Untereinander (Listen in einer Gruppe), optional mit Test-ID. */
export function Lines({ children, gap = 2, testID }: { children: ReactNode; gap?: 0 | 1 | 2 | 3 | 4; testID?: string }) {
  return <VStack gap={gap} {...(testID ? { "data-testid": testID } : {})}>{children}</VStack>;
}

/** Rechts in einer Zeile, wenn etwas nicht stimmt: der rote Kreis und ein kurzes Wort. */
export function Problem({ children }: { children: ReactNode }) {
  return <span role="alert"><HStack gap={2} vAlign="center"><StatusCircle state="failed" /><Text type="body">{children}</Text></HStack></span>;
}

/** Kleine Zusatzzeile unter einer Zeile (z. B. aufgeklappte Schritte); `mono` für Zeiten und Namen. */
export function Note({ children, mono = false, testID }: { children: ReactNode; mono?: boolean; testID?: string }) {
  return <Text type={mono ? "code" : "supporting"} color="secondary" display="block" {...(mono ? { "data-selectable": "" } : {})} {...(testID ? { "data-testid": testID } : {})}>{children}</Text>;
}

/** BSD-581: Text zum Abschreiben (Befehl, JSON) – Mono, Zeilen und Einrückung bleiben, bricht in der Breite um, markierbar. */
export function Snippet({ children, testID }: { children: ReactNode; testID?: string }) {
  return <Text type="code" display="block" className="settings-snippet" data-selectable="" {...(testID ? { "data-testid": testID } : {})}>{children}</Text>;
}
